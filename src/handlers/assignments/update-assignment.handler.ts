import { DatabaseClient, TransactionClient } from '../../database/database-client.type';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ConflictError } from '../../common/errors/conflict.error';
import { lockMembers, lockScheduleOfDay } from '../shared';
import { closeCoverRequestsForShifts } from '../cover-requests/cover-request.utils';
import { assignmentInclude, mapAssignment } from './assignment.mapper';
import { assertUnchangedSince, time, validateTimeRange, getEditableScheduleDay, validateAdminActor, validateWorkType, validateShiftType, validateEmployeeForWorkType, validateNoOverlap } from './assignment-validation.utils';
export interface UpdateAssignmentInput {
  storeId: string; assignmentId: string; actorUserId: string;
  userId?: string | null; workTypeId?: string; shiftTypeId?: string | null;
  startTime?: string; endTime?: string;
  /** The updatedAt the client last saw; a mismatch is a 409 instead of a silent overwrite. */
  expectedUpdatedAt?: string;
}
export async function updateAssignment(db: DatabaseClient, input: UpdateAssignmentInput) {
  return db.$transaction((tx) => updateAssignmentInTx(tx, input));
}

/**
 * The body of updateAssignment, for callers that already hold a transaction (the batch).
 * If the shift actually changes, its unresolved cover request is closed and the requester told.
 */
export async function updateAssignmentInTx(db: TransactionClient, input: UpdateAssignmentInput) {
  const found = await db.shiftAssignment.findFirst({where:{id:input.assignmentId,storeId:input.storeId}});
  if(!found) throw new NotFoundError('Assignment not found.');
  // Lock order: schedule (blocks publish), then cover requests, then employees.
  await lockScheduleOfDay(db,input.storeId,found.scheduleDayId);
  const day = await getEditableScheduleDay(db,input.storeId,found.scheduleDayId);
  await validateAdminActor(db,input.storeId,input.actorUserId);
  // Re-read under the schedule lock: a cover handover may have committed meanwhile.
  const prior = await db.shiftAssignment.findUniqueOrThrow({where:{id:found.id}});
  assertUnchangedSince(prior.updatedAt,input.expectedUpdatedAt);
  const userId = input.userId === undefined ? prior.userId : input.userId;
  const workTypeId = input.workTypeId ?? prior.workTypeId;
  const shiftTypeId = input.shiftTypeId === undefined ? prior.shiftTypeId : input.shiftTypeId;
  const start = input.startTime === undefined ? prior.startTime : time(input.startTime);
  const end = input.endTime === undefined ? prior.endTime : time(input.endTime);
  validateTimeRange(start,end);
  const changed = userId!==prior.userId||workTypeId!==prior.workTypeId||shiftTypeId!==prior.shiftTypeId||
    start.getTime()!==prior.startTime.getTime()||end.getTime()!==prior.endTime.getTime();
  if(changed) await closeCoverRequestsForShifts(db,{storeId:input.storeId,assignmentIds:[prior.id],actorUserId:input.actorUserId});
  await lockMembers(db,input.storeId,[userId]);
  await validateWorkType(db,input.storeId,workTypeId);
  await validateShiftType(db,input.storeId,shiftTypeId,workTypeId);
  if(userId){
    await validateEmployeeForWorkType(db,input.storeId,userId,workTypeId);
    await validateNoOverlap(db,{storeId:input.storeId,scheduleId:day.scheduleWeek.scheduleId,
      scheduleDate:day.date,userId,startTime:start,endTime:end,excludeAssignmentId:prior.id});
  }
  // Conditional on the version just read: of two concurrent edits, the second gets a 409.
  const written = await db.shiftAssignment.updateMany({where:{id:prior.id,updatedAt:prior.updatedAt},data:{userId,workTypeId,shiftTypeId,startTime:start,endTime:end,assignedBy:input.actorUserId}});
  if(written.count!==1) throw new ConflictError('This shift was changed by someone else. Reload to see the latest version.');
  return mapAssignment(await db.shiftAssignment.findUniqueOrThrow({where:{id:prior.id},include:assignmentInclude}));
}
