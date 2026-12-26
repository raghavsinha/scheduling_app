import { ScheduleStatus } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { Schedule } from '../../domain/schedule.model';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { lockSchedule } from '../shared';
import { closeCoverRequestsForShifts } from '../cover-requests/cover-request.utils';
import { mapSchedule, scheduleInclude } from './schedule.mapper';
import { ensureReleased } from './revision.utils';

/**
 * Works on drafts and published schedules, not archived ones. Unresolved cover requests for the
 * week's shifts are closed (and the requesters told); past requests keep their history.
 */
export async function removeScheduleWeek(
  db: DatabaseClient,
  input: { storeId: string; scheduleId: string; scheduleWeekId: string; actorUserId: string },
): Promise<Schedule> {
  return db.$transaction(async (tx) => {
    await lockSchedule(tx, input.storeId, input.scheduleId, 'share');
    const schedule = await tx.schedule.findFirst({
      where: { id: input.scheduleId, storeId: input.storeId },
    });
    if (!schedule) throw new NotFoundError('Schedule not found.');
    if (schedule.status === ScheduleStatus.ARCHIVED) {
      throw new ValidationError('Archived schedules are read-only.');
    }
    const week = await tx.scheduleWeek.findFirst({
      where: { id: input.scheduleWeekId, scheduleId: input.scheduleId, storeId: input.storeId },
    });
    if (!week) throw new NotFoundError('Schedule week not found.');
    if (await tx.scheduleWeek.count({ where: { scheduleId: input.scheduleId } }) <= 1) {
      throw new ValidationError('Cannot remove the final week of a schedule.');
    }
    await ensureReleased(tx, schedule.id);

    const days = await tx.scheduleDay.findMany({
      where: { scheduleWeekId: week.id }, select: { id: true },
    });
    const dayIds = days.map((d) => d.id);
    const assignmentIds = (await tx.shiftAssignment.findMany({
      where: { scheduleDayId: { in: dayIds } }, select: { id: true },
    })).map((a) => a.id);
    await closeCoverRequestsForShifts(tx, { storeId: input.storeId, assignmentIds, actorUserId: input.actorUserId });
    await tx.shiftAssignment.deleteMany({ where: { scheduleDayId: { in: dayIds } } });
    await tx.scheduleDay.deleteMany({ where: { scheduleWeekId: week.id } });
    await tx.scheduleWeek.delete({ where: { id: week.id } });
    return mapSchedule(await tx.schedule.findUniqueOrThrow({
      where: { id: input.scheduleId }, include: scheduleInclude,
    }));
  });
}
