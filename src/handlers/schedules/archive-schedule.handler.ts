import { ScheduleStatus } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { Schedule } from '../../domain/schedule.model';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { date, lockSchedule } from '../shared';
import { mapSchedule, scheduleInclude } from './schedule.mapper';

/** Archived schedules are read-only and hidden from the default list and from employees. Only on an admin's request. */
export async function setScheduleArchived(
  db: DatabaseClient,
  input: { storeId: string; scheduleId: string; archived: boolean },
): Promise<Schedule> {
  return db.$transaction(async (tx) => {
    await lockSchedule(tx, input.storeId, input.scheduleId, 'update');
    const schedule = await tx.schedule.findFirst({ where: { id: input.scheduleId, storeId: input.storeId } });
    if (!schedule) throw new NotFoundError('Schedule not found.');
    if (input.archived === (schedule.status === ScheduleStatus.ARCHIVED)) {
      throw new ValidationError(input.archived ? 'Schedule is already archived.' : 'Schedule is not archived.');
    }
    // Unarchiving restores whichever state it had: published if it was ever published.
    const status = input.archived ? ScheduleStatus.ARCHIVED : schedule.publishedAt ? ScheduleStatus.PUBLISHED : ScheduleStatus.DRAFT;
    return mapSchedule(await tx.schedule.update({ where: { id: schedule.id }, data: { status }, include: scheduleInclude }));
  });
}

/** The settings page's quick archive: every schedule whose last day is before `before`. */
export async function archiveSchedulesBefore(
  db: DatabaseClient,
  input: { storeId: string; before: string },
): Promise<{ archived: number }> {
  const before = date(input.before);
  const lastMonday = new Date(before);
  lastMonday.setUTCDate(lastMonday.getUTCDate() - 6); // a week starting on or after this ends on or after `before`
  const result = await db.schedule.updateMany({
    // Published only: a draft that was never released stays visible until someone deals with it.
    where: { storeId: input.storeId, status: ScheduleStatus.PUBLISHED, weeks: { some: {}, none: { weekStartDate: { gte: lastMonday } } } },
    data: { status: ScheduleStatus.ARCHIVED },
  });
  return { archived: result.count };
}

/** Autosaved note for the next revision. */
export async function updateScheduleDraftNote(
  db: DatabaseClient,
  input: { storeId: string; scheduleId: string; draftNote: string | null },
): Promise<Schedule> {
  const schedule = await db.schedule.findFirst({ where: { id: input.scheduleId, storeId: input.storeId } });
  if (!schedule) throw new NotFoundError('Schedule not found.');
  if (schedule.status === ScheduleStatus.ARCHIVED) throw new ValidationError('Archived schedules are read-only.');
  return mapSchedule(await db.schedule.update({ where: { id: schedule.id }, data: { draftNote: input.draftNote?.trim() || null }, include: scheduleInclude }));
}
