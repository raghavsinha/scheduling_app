import { CoverRequest, CoverRequestType } from '@prisma/client';
import { TransactionClient } from '../../database/database-client.type';
import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { lockCoverRequest, lockSchedulesOfDays } from '../shared';
import { releaseHandover } from '../schedules/revision.utils';
import { assertRequesterOwnsAssignment, getPublishedAssignment, getSameDayAssignments, validateNoResultingOverlap, validateQualification } from './cover-request.utils';

/**
 * Locks what a handover touches, in the app-wide order: the schedules of its shifts (so a publish
 * can't snapshot half of it), then the request. Returns the request as read under the lock.
 */
export async function lockForHandover(tx: TransactionClient, storeId: string, coverRequestId: string): Promise<CoverRequest> {
  const pre = await tx.coverRequest.findFirst({ where: { id: coverRequestId, storeId } });
  if (!pre) throw new NotFoundError('Cover request not found.');
  const ids = [pre.shiftAssignmentId, pre.swapAssignmentId].filter((x): x is string => Boolean(x));
  const days = await tx.shiftAssignment.findMany({ where: { id: { in: ids } }, select: { scheduleDayId: true } });
  await lockSchedulesOfDays(tx, storeId, days.map((d) => d.scheduleDayId));
  await lockCoverRequest(tx, coverRequestId);
  return (await tx.coverRequest.findFirst({ where: { id: coverRequestId, storeId } }))!;
}

/** Checks that `covererId` can take the request's shift (and, for a swap, give theirs). Caller locks the two members first. */
export async function validateHandover(tx: TransactionClient, request: CoverRequest, covererId: string) {
  if (!request.shiftAssignmentId) throw new ConflictError('The shift for this request was removed.');
  const source = await getPublishedAssignment(tx, request.storeId, request.shiftAssignmentId);
  assertRequesterOwnsAssignment(source.userId, request.requestingUserId);
  await validateQualification(tx, request.storeId, covererId, source.workTypeId);
  if (request.requestType === CoverRequestType.COVER) {
    const sameDay = await getSameDayAssignments(tx, { storeId: request.storeId, userId: covererId, date: source.scheduleDay.date });
    if (sameDay.length) throw new ValidationError('You already work that day; request a SWAP instead.');
    await validateNoResultingOverlap(tx, { storeId: request.storeId, userId: covererId, date: source.scheduleDay.date, startTime: source.startTime, endTime: source.endTime });
    return { source, target: null };
  }
  if (!request.swapAssignmentId) throw new ValidationError('A swap must name the target shift.');
  const target = await getPublishedAssignment(tx, request.storeId, request.swapAssignmentId);
  if (target.userId !== covererId) throw new ConflictError('Target shift ownership has changed.');
  await validateQualification(tx, request.storeId, request.requestingUserId, target.workTypeId);
  const excludeIds = [source.id, target.id];
  await validateNoResultingOverlap(tx, { storeId: request.storeId, userId: covererId, date: source.scheduleDay.date, startTime: source.startTime, endTime: source.endTime, excludeIds });
  await validateNoResultingOverlap(tx, { storeId: request.storeId, userId: request.requestingUserId, date: target.scheduleDay.date, startTime: target.startTime, endTime: target.endTime, excludeIds });
  return { source, target };
}

type Checked = Awaited<ReturnType<typeof validateHandover>>;

/** Moves the shift(s) in the working copy and in the released snapshot at once. */
export async function applyHandover(tx: TransactionClient, request: CoverRequest, covererId: string, { source, target }: Checked) {
  await tx.shiftAssignment.update({ where: { id: source.id }, data: { userId: covererId } });
  if (target) await tx.shiftAssignment.update({ where: { id: target.id }, data: { userId: request.requestingUserId } });
  const sourceSchedule = source.scheduleDay.scheduleWeek.scheduleId;
  const targetSchedule = target?.scheduleDay.scheduleWeek.scheduleId;
  const owners = new Map([[source.id, covererId], ...(target ? [[target.id, request.requestingUserId] as [string, string]] : [])]);
  await releaseHandover(tx, sourceSchedule, owners);
  if (targetSchedule && targetSchedule !== sourceSchedule) await releaseHandover(tx, targetSchedule, owners);
}
