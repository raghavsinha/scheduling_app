import { DatabaseClient, TransactionClient } from '../../database/database-client.type';
import { lockMembers, lockScheduleOfDay, requireMembership } from '../shared';
import { mapAssignment, assignmentInclude } from './assignment.mapper';
import { time, validateTimeRange, getEditableScheduleDay, validateAdminActor, validateWorkType, validateShiftType } from './assignment-validation.utils';

export interface CreateAssignmentInput {
  storeId: string; scheduleDayId: string; actorUserId: string;
  userId?: string | null; workTypeId: string; shiftTypeId?: string | null;
  startTime: string; endTime: string;
  /** Chosen by the client (the builder's edit queue), so later edits and undo can name the slot before it's saved. */
  id?: string;
}
export async function createAssignment(db: DatabaseClient, input: CreateAssignmentInput) {
  return db.$transaction((tx) => createAssignmentInTx(tx, input));
}

/** The body of createAssignment, for callers that already hold a transaction (the batch). */
export async function createAssignmentInTx(db: TransactionClient, input: CreateAssignmentInput) {
  // Hold the schedule (blocks publish) and the employee (serializes overlap checks) until commit.
  await lockScheduleOfDay(db, input.storeId, input.scheduleDayId);
  await lockMembers(db, input.storeId, [input.userId]);
  await getEditableScheduleDay(db, input.storeId, input.scheduleDayId);
  await validateAdminActor(db, input.storeId, input.actorUserId);
  await validateWorkType(db, input.storeId, input.workTypeId);
  await validateShiftType(db, input.storeId, input.shiftTypeId);
  const start = time(input.startTime), end = time(input.endTime);
  validateTimeRange(start, end);
  // Only membership is enforced: qualification, overlaps and availability are reported by validation.
  if (input.userId) await requireMembership(db, input.storeId, input.userId);
  const created = await db.shiftAssignment.create({
    data: { id: input.id, storeId: input.storeId, scheduleDayId: input.scheduleDayId,
      userId: input.userId ?? null, workTypeId: input.workTypeId,
      shiftTypeId: input.shiftTypeId ?? null, startTime: start, endTime: end,
      assignedBy: input.actorUserId }, include: assignmentInclude,
  });
  return mapAssignment(created);
}
