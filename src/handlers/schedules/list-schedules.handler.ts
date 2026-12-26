import { ScheduleStatus } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { Schedule } from '../../domain/schedule.model';
import { mapSchedule, releasedSchedule, scheduleInclude } from './schedule.mapper';

/**
 * Newest dates first (by first week). Archived schedules are left out unless asked for by status.
 * view 'released' (non-admins) lists only published schedules, as released.
 */
export async function listSchedules(
  db: DatabaseClient,
  input: { storeId: string; status?: ScheduleStatus; view?: 'admin' | 'released' },
): Promise<Schedule[]> {
  const released = input.view === 'released';
  const status = released ? ScheduleStatus.PUBLISHED : input.status ?? { not: ScheduleStatus.ARCHIVED };
  if (released && input.status && input.status !== ScheduleStatus.PUBLISHED) return [];
  const records = await db.schedule.findMany({
    where: { storeId: input.storeId, status },
    include: scheduleInclude,
  });
  const first = (r: typeof records[number]) => r.weeks[0]?.weekStartDate.getTime() ?? 0;
  records.sort((a, b) => first(b) - first(a) || b.createdAt.getTime() - a.createdAt.getTime());
  return records.map((r) => (released ? releasedSchedule(r, r.revisions[0]) : mapSchedule(r)));
}
