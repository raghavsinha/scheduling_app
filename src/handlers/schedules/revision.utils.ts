import { Prisma, ScheduleStatus } from '@prisma/client';
import { DatabaseExecutor, TransactionClient } from '../../database/database-client.type';
import { ScheduleBody } from '../../domain/schedule.model';
import { mapScheduleBody, scheduleInclude } from './schedule.mapper';

/** Stores the working copy as the next revision. The caller holds the schedule's update lock. */
export async function createRevision(tx: TransactionClient, input: { scheduleId: string; publishedBy: string; note: string | null }) {
  const record = await tx.schedule.findUniqueOrThrow({ where: { id: input.scheduleId }, include: scheduleInclude });
  const publishedAt = new Date();
  const body: ScheduleBody = { ...mapScheduleBody(record), status: ScheduleStatus.PUBLISHED, publishedBy: input.publishedBy, publishedAt: publishedAt.toISOString() };
  const revision = await tx.scheduleRevision.create({ data: {
    storeId: record.storeId, scheduleId: record.id, number: (record.revisions[0]?.number ?? 0) + 1,
    note: input.note, publishedBy: input.publishedBy, publishedAt, snapshot: body as unknown as Prisma.InputJsonValue,
  } });
  return { revision, body };
}

/**
 * Schedules published before revisions existed have no snapshot. Before their first edit,
 * snapshot them as revision 1, so employees keep seeing what was published.
 */
export async function ensureReleased(tx: TransactionClient, scheduleId: string): Promise<void> {
  const schedule = await tx.schedule.findUniqueOrThrow({ where: { id: scheduleId }, select: { status: true, publishedBy: true, createdBy: true, _count: { select: { revisions: true } } } });
  if (schedule.status !== ScheduleStatus.PUBLISHED || schedule._count.revisions > 0) return;
  await tx.$queryRaw`SELECT id FROM schedules WHERE id = ${scheduleId}::uuid FOR UPDATE`;
  if (await tx.scheduleRevision.count({ where: { scheduleId } })) return; // a concurrent edit got there first
  await createRevision(tx, { scheduleId, publishedBy: schedule.publishedBy ?? schedule.createdBy, note: 'Published before revisions were tracked.' });
}

/**
 * A cover handover is a released change: it applies to the working copy and to the latest
 * snapshot at once, so the people involved see it without waiting for the next publish.
 */
export async function releaseHandover(tx: TransactionClient, scheduleId: string, newOwners: Map<string, string>): Promise<void> {
  const latest = await tx.scheduleRevision.findFirst({ where: { scheduleId }, orderBy: { number: 'desc' } });
  if (!latest) return; // legacy schedule: the working copy is the release
  const body = latest.snapshot as unknown as ScheduleBody;
  for (const a of body.weeks.flatMap((w) => w.days).flatMap((d) => d.assignments)) {
    const owner = newOwners.get(a.id);
    if (owner) a.userId = owner;
  }
  await tx.scheduleRevision.update({ where: { id: latest.id }, data: { snapshot: body as unknown as Prisma.InputJsonValue } });
}

/** The released version of one assignment, or null if employees can't see it yet. */
export async function releasedAssignment(tx: DatabaseExecutor, scheduleId: string, assignmentId: string) {
  const latest = await tx.scheduleRevision.findFirst({ where: { scheduleId }, orderBy: { number: 'desc' } });
  if (!latest) return undefined; // legacy schedule: no snapshot, nothing to compare
  const body = latest.snapshot as unknown as ScheduleBody;
  for (const day of body.weeks.flatMap((w) => w.days)) {
    const a = day.assignments.find((x) => x.id === assignmentId);
    if (a) return { ...a, date: day.date };
  }
  return null;
}
