import { DatabaseClient } from '../../database/database-client.type';
import { Schedule } from '../../domain/schedule.model';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { lockMembers, lockSchedule } from '../shared';
import { mapSchedule, scheduleInclude } from '../schedules/schedule.mapper';
import { createAssignmentInTx, CreateAssignmentInput } from './create-assignment.handler';
import { updateAssignmentInTx, UpdateAssignmentInput } from './update-assignment.handler';
import { deleteAssignmentInTx } from './delete-assignment.handler';

type Strip<T> = Omit<T, 'storeId' | 'actorUserId'>;
export interface BatchAssignmentsInput {
  storeId: string; scheduleId: string; actorUserId: string;
  deletes?: Array<{ assignmentId: string; expectedUpdatedAt?: string }>;
  updates?: Array<Strip<UpdateAssignmentInput>>;
  creates?: Array<Strip<CreateAssignmentInput>>;
}

/**
 * Applies many assignment changes in one transaction: all of them or none (the Review tab's Apply).
 * Order: deletes, then updates, then creates, so moving someone frees their old slot first.
 * Each change gets the same checks as the single-change endpoints.
 */
export async function batchAssignments(db: DatabaseClient, input: BatchAssignmentsInput): Promise<Schedule> {
  const deletes = input.deletes ?? [], updates = input.updates ?? [], creates = input.creates ?? [];
  if (!deletes.length && !updates.length && !creates.length) throw new ValidationError('The batch has no changes.');
  return db.$transaction(async (tx) => {
    await lockSchedule(tx, input.storeId, input.scheduleId, 'share');
    const schedule = await tx.schedule.findFirst({ where: { id: input.scheduleId, storeId: input.storeId }, select: { id: true } });
    if (!schedule) throw new NotFoundError('Schedule not found.');
    const ownIds = [...deletes, ...updates].map((x) => x.assignmentId);
    const own = await tx.shiftAssignment.findMany({ where: { id: { in: ownIds }, storeId: input.storeId, scheduleDay: { scheduleWeek: { scheduleId: schedule.id } } }, select: { id: true } });
    const days = await tx.scheduleDay.findMany({ where: { id: { in: creates.map((c) => c.scheduleDayId) }, scheduleWeek: { scheduleId: schedule.id } }, select: { id: true } });
    if (own.length !== new Set(ownIds).size || days.length !== new Set(creates.map((c) => c.scheduleDayId)).size) {
      throw new ValidationError('Every change must belong to this schedule.');
    }
    // Lock order as everywhere: schedule, cover requests, then employees in one sorted pass.
    await tx.$queryRaw`SELECT id FROM cover_requests WHERE shift_assignment_id = ANY(${ownIds}::uuid[])
      AND status IN ('OPEN', 'PENDING_USER', 'PENDING_ADMIN', 'DECLINED') ORDER BY id FOR NO KEY UPDATE`;
    await lockMembers(tx, input.storeId, [...updates.map((u) => u.userId), ...creates.map((c) => c.userId)]);
    const common = { storeId: input.storeId, actorUserId: input.actorUserId };
    for (const d of deletes) await deleteAssignmentInTx(tx, { ...common, ...d });
    for (const u of updates) await updateAssignmentInTx(tx, { ...common, ...u });
    for (const c of creates) await createAssignmentInTx(tx, { ...common, ...c });
    return mapSchedule(await tx.schedule.findUniqueOrThrow({ where: { id: schedule.id }, include: scheduleInclude }));
  });
}
