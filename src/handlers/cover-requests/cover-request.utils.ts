import { CoverRequestStatus, ScheduleStatus, UserType } from '@prisma/client';
import { DatabaseExecutor, TransactionClient } from '../../database/database-client.type';
import { localDate, localTime, lockCoverRequest } from '../shared';
import { releasedAssignment } from '../schedules/revision.utils';
import { coverAlert, describeAssignment } from '../../notifications/alerts';
import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { SameDayAssignmentSummary } from './cover-request.types';
export type CoverDb=DatabaseExecutor;
// Must match the WHERE clause of the partial unique index cover_requests_one_active_per_assignment.
export const ACTIVE_REQUEST_STATUSES:CoverRequestStatus[]=[CoverRequestStatus.OPEN,CoverRequestStatus.PENDING_USER,CoverRequestStatus.PENDING_ADMIN,CoverRequestStatus.DECLINED];
export async function validateActiveStoreUser(db:CoverDb,storeId:string,userId:string) {
  const member=await db.storeUser.findUnique({where:{storeId_userId:{storeId,userId}}});
  if(!member||member.archivedAt) throw new ValidationError('User is not an active member of this store.');
  return member;
}
export async function validateAdmin(db:CoverDb,storeId:string,userId:string){
  const member=await validateActiveStoreUser(db,storeId,userId);
  if(member.userType!==UserType.ADMIN) throw new ValidationError('Only an active store administrator can access this view.');
}
export async function getPublishedAssignment(db:CoverDb,storeId:string,id:string){
  const a=await db.shiftAssignment.findFirst({where:{id,storeId},include:{scheduleDay:{include:{scheduleWeek:{include:{schedule:true}}}}}});
  if(!a) throw new NotFoundError('Assignment not found.');
  if(a.scheduleDay.scheduleWeek.schedule.status!==ScheduleStatus.PUBLISHED) throw new ValidationError('Cover requests require a published schedule.');
  // Employees act on the released revision: the shift must be released, and unchanged since.
  const released=await releasedAssignment(db,a.scheduleDay.scheduleWeek.scheduleId,a.id);
  if(released===null) throw new ValidationError('This shift has not been released to employees yet.');
  if(released&&(released.userId!==a.userId||released.date!==localDate(a.scheduleDay.date)||released.startTime!==localTime(a.startTime)||released.endTime!==localTime(a.endTime)))
    throw new ValidationError('This shift has changes that are not released yet.');
  return a;
}
export async function validateQualification(db:CoverDb,storeId:string,userId:string,workTypeId:string){
  await validateActiveStoreUser(db,storeId,userId);
  const q=await db.storeUserWorkType.findFirst({where:{storeId,userId,workTypeId}});
  if(!q) throw new ValidationError('Employee is not qualified for this work type.');
}
export async function getSameDayAssignments(db:CoverDb,args:{storeId:string;userId:string;date:Date;excludeIds?:string[]}){
  return db.shiftAssignment.findMany({where:{storeId:args.storeId,userId:args.userId,
    ...(args.excludeIds?.length?{id:{notIn:args.excludeIds}}:{}),
    scheduleDay:{date:args.date,scheduleWeek:{schedule:{status:ScheduleStatus.PUBLISHED}}}},
    include:{scheduleDay:true}});
}
export function sameDaySummary(rows:Awaited<ReturnType<typeof getSameDayAssignments>>):SameDayAssignmentSummary[]{
  return rows.map(a=>({id:a.id,date:a.scheduleDay.date.toISOString().slice(0,10),startTime:a.startTime.toISOString(),endTime:a.endTime.toISOString(),workTypeId:a.workTypeId,shiftTypeId:a.shiftTypeId}));
}
export async function validateNoResultingOverlap(db:CoverDb,args:{storeId:string;userId:string;date:Date;startTime:Date;endTime:Date;excludeIds?:string[]}){
  const rows=await getSameDayAssignments(db,args);
  if(rows.some(a=>a.startTime<args.endTime&&a.endTime>args.startTime)) throw new ValidationError('Employee would have overlapping published shifts.');
}
export async function validateNoExistingActiveRequest(db:CoverDb,shiftAssignmentId:string,excludeRequestId?:string){
  const existing=await db.coverRequest.findFirst({where:{shiftAssignmentId,status:{in:ACTIVE_REQUEST_STATUSES},...(excludeRequestId?{NOT:{id:excludeRequestId}}:{})}});
  if(existing) throw new ConflictError('There is already an unresolved cover request for this assignment.');
}
export async function createCoverEvent(db:CoverDb,args:{storeId:string;coverRequestId:string;actorUserId:string;eventType:string}){
  await db.coverRequestEvent.create({data:args});
}
export function assertRequesterOwnsAssignment(userId:string|null,requestingUserId:string){
  if(userId!==requestingUserId) throw new ValidationError('Requester must own the source assignment.');
}

/**
 * Closes the unresolved cover requests for these shifts because an admin is changing or removing them.
 * Call it before the change (the alert describes the shift as it was). Only requests whose own shift
 * changes are closed; a swap's target shift changing is caught when the swap is accepted.
 * Lock order: the caller already holds the schedule lock; requests are locked here, before any member.
 */
export async function closeCoverRequestsForShifts(tx: TransactionClient, input: { storeId: string; assignmentIds: string[]; actorUserId: string }): Promise<number> {
  if (!input.assignmentIds.length) return 0;
  const active = await tx.coverRequest.findMany({ where: { storeId: input.storeId, shiftAssignmentId: { in: input.assignmentIds }, status: { in: ACTIVE_REQUEST_STATUSES } }, orderBy: { id: 'asc' } });
  let closed = 0;
  for (const request of active) {
    await lockCoverRequest(tx, request.id);
    const shift = await describeAssignment(tx, request.shiftAssignmentId);
    const result = await tx.coverRequest.updateMany({ where: { id: request.id, status: { in: ACTIVE_REQUEST_STATUSES } }, data: { status: CoverRequestStatus.CANCELLED, resolvedAt: new Date() } });
    if (result.count !== 1) continue; // resolved meanwhile
    await createCoverEvent(tx, { storeId: input.storeId, coverRequestId: request.id, actorUserId: input.actorUserId, eventType: 'CLOSED_BY_ADMIN_EDIT' });
    await coverAlert(tx, { kind: 'CLOSED', request, actorUserId: input.actorUserId, shift });
    closed += 1;
  }
  return closed;
}

/**
 * Unresolved requests expire at the end of the shift's day in the store's time zone.
 * Run lazily before cover requests are read or changed, so no scheduled job has to wake the database.
 */
export async function expireCoverRequests(db: CoverDb, storeId: string): Promise<number> {
  return db.$executeRaw`UPDATE cover_requests cr SET status = 'EXPIRED', resolved_at = now()
    FROM shift_assignments a
    JOIN schedule_days d ON d.id = a.schedule_day_id
    JOIN stores s ON s.id = a.store_id
    WHERE cr.store_id = ${storeId}::uuid AND cr.shift_assignment_id = a.id
      AND cr.status IN ('OPEN', 'PENDING_USER', 'PENDING_ADMIN', 'DECLINED')
      AND d.date < (now() AT TIME ZONE s.time_zone)::date`;
}
