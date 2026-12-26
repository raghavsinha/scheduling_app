import { ScheduleStatus } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { NotFoundError } from '../../common/errors/not-found.error';
import { Schedule, ScheduleRevisionInfo } from '../../domain/schedule.model';
import { mapSchedule, releasedSchedule, revisionInfo, scheduleInclude } from './schedule.mapper';

/**
 * view 'admin': the working copy. view 'released': what non-admins see, the latest revision;
 * schedules never published are not found.
 */
export async function getSchedule(
  db: DatabaseClient,
  input: { storeId: string; scheduleId: string; view?: 'admin' | 'released' },
): Promise<Schedule> {
  const record = await db.schedule.findFirst({
    where: { id: input.scheduleId, storeId: input.storeId },
    include: scheduleInclude,
  });
  if (!record) throw new NotFoundError('Schedule not found.');
  if (input.view === 'released') {
    if (record.status !== ScheduleStatus.PUBLISHED) throw new NotFoundError('Schedule not found.');
    return releasedSchedule(record, record.revisions[0]);
  }
  return mapSchedule(record);
}

export async function listScheduleRevisions(
  db: DatabaseClient,
  input: { storeId: string; scheduleId: string },
): Promise<ScheduleRevisionInfo[]> {
  const schedule = await db.schedule.findFirst({ where: { id: input.scheduleId, storeId: input.storeId }, select: { id: true } });
  if (!schedule) throw new NotFoundError('Schedule not found.');
  const revisions = await db.scheduleRevision.findMany({ where: { scheduleId: schedule.id }, orderBy: { number: 'desc' },
    select: { number: true, note: true, publishedBy: true, publishedAt: true } });
  return revisions.map(revisionInfo);
}

/** One past revision exactly as it was released (admins). */
export async function getScheduleRevision(
  db: DatabaseClient,
  input: { storeId: string; scheduleId: string; number: number },
): Promise<Schedule> {
  const record = await db.schedule.findFirst({ where: { id: input.scheduleId, storeId: input.storeId }, include: scheduleInclude });
  const revision = record && await db.scheduleRevision.findUnique({ where: { scheduleId_number: { scheduleId: record.id, number: input.number } } });
  if (!record || !revision) throw new NotFoundError('Revision not found.');
  return releasedSchedule(record, revision);
}
