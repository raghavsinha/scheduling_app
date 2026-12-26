import { ScheduleStatus } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { Schedule } from '../../domain/schedule.model';
import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { date, lockSchedule } from '../shared';
import { mapSchedule, scheduleInclude } from './schedule.mapper';
import { createScheduleWeekInternal, validateWeekSource } from './schedule-generation.utils';
import { ensureReleased } from './revision.utils';

/** Works on drafts and published schedules (the new week is released at the next publish), not archived ones. */
export async function addScheduleWeek(
  db: DatabaseClient,
  input: {
    storeId: string;
    scheduleId: string;
    weekStartDate: string;
    weeklyTemplateId?: string | null;
    copyFromWeekId?: string | null;
  },
): Promise<Schedule> {
  const monday = date(input.weekStartDate);
  if (monday.getUTCDay() !== 1) {
    throw new ValidationError('Schedule weeks must start on Monday.');
  }
  await validateWeekSource(db, input.storeId, input);

  return db.$transaction(async (tx) => {
    // Share lock: a concurrent publish waits for this week to be complete (or absent).
    await lockSchedule(tx, input.storeId, input.scheduleId, 'share');
    const schedule = await tx.schedule.findFirst({
      where: { id: input.scheduleId, storeId: input.storeId },
    });
    if (!schedule) throw new NotFoundError('Schedule not found.');
    if (schedule.status === ScheduleStatus.ARCHIVED) {
      throw new ValidationError('Archived schedules are read-only.');
    }
    const existing = await tx.scheduleWeek.findFirst({
      where: { scheduleId: input.scheduleId, weekStartDate: monday },
    });
    if (existing) throw new ConflictError('This week already exists in the schedule.');
    await ensureReleased(tx, schedule.id);
    await createScheduleWeekInternal(tx, {
      storeId: input.storeId,
      scheduleId: input.scheduleId,
      weekStartDate: monday,
      weeklyTemplateId: input.weeklyTemplateId ?? null,
      copyFromWeekId: input.copyFromWeekId ?? null,
    });
    return mapSchedule(await tx.schedule.findUniqueOrThrow({
      where: { id: input.scheduleId },
      include: scheduleInclude,
    }));
  });
}
