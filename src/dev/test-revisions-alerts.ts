/**
 * Integration test for what the HTTP script can't reach with far-future dates:
 *  - cover requests expire at the end of the shift's day in the store's time zone;
 *  - a schedule published before revisions existed keeps showing what was published once edited;
 *  - new notifications are queued for email exactly once.
 * Needs the seed. Creates its own records in the past and removes them afterwards.
 */
import 'dotenv/config';
import { DayType, ScheduleStatus } from '@prisma/client';
import { prisma as db } from '../database/prisma.client';
import { expireCoverRequests } from '../handlers/cover-requests/cover-request.utils';
import { getSchedule } from '../handlers/schedules/get-schedule.handler';
import { updateAssignment } from '../handlers/assignments/update-assignment.handler';
import { flushEmails } from '../notifications/outbox';
import { EmailJob } from '../notifications/queue';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const t = (s: string) => new Date(`1970-01-01T${s}:00.000Z`);
const created: { scheduleIds: string[]; storeId?: string; originalZone?: string; since: Date } = { scheduleIds: [], since: new Date() };

async function pastSchedule(storeId: string, adminId: string, userId: string, workTypeId: string, daysAgo: number) {
  const day = new Date(); day.setUTCHours(0, 0, 0, 0); day.setUTCDate(day.getUTCDate() - daysAgo);
  const monday = new Date(day); monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const schedule = await db.schedule.create({ data: { storeId, status: ScheduleStatus.PUBLISHED, createdBy: adminId, publishedBy: adminId, publishedAt: new Date(),
    weeks: { create: { storeId, weekStartDate: monday, days: { create: { storeId, date: day, dayOfWeek: Object.values(DayType)[(day.getUTCDay() + 6) % 7] } } } } },
    include: { weeks: { include: { days: true } } } });
  created.scheduleIds.push(schedule.id);
  const shift = await db.shiftAssignment.create({ data: { storeId, scheduleDayId: schedule.weeks[0].days[0].id, userId, workTypeId, startTime: t('10:00'), endTime: t('14:00') } });
  return { schedule, shift };
}

async function main() {
  const store = await db.store.findFirstOrThrow({ where: { name: 'Sample Tea Shop' } });
  created.storeId = store.id; created.originalZone = store.timeZone;
  const admin = await db.storeUser.findFirstOrThrow({ where: { storeId: store.id, userType: 'ADMIN', archivedAt: null } });
  const q = await db.storeUserWorkType.findFirstOrThrow({ where: { storeId: store.id, membership: { userType: 'EMPLOYEE', archivedAt: null } } });

  console.log('Expiry');
  await db.store.update({ where: { id: store.id }, data: { timeZone: 'Pacific/Kiritimati' } }); // UTC+14: "today" is ahead
  const yesterday = await pastSchedule(store.id, admin.userId, q.userId, q.workTypeId, 1);
  const today = await pastSchedule(store.id, admin.userId, q.userId, q.workTypeId, -1); // tomorrow in UTC, today or later in Kiritimati
  const open = await db.coverRequest.create({ data: { storeId: store.id, shiftAssignmentId: yesterday.shift.id, requestingUserId: q.userId } });
  const live = await db.coverRequest.create({ data: { storeId: store.id, shiftAssignmentId: today.shift.id, requestingUserId: q.userId } });
  await expireCoverRequests(db, store.id);
  const [a, b] = await Promise.all([db.coverRequest.findUniqueOrThrow({ where: { id: open.id } }), db.coverRequest.findUniqueOrThrow({ where: { id: live.id } })]);
  assert(a.status === 'EXPIRED' && a.resolvedAt, 'A request for a past day should expire.');
  assert(b.status === 'OPEN', 'A request for a day not yet over should stay open.');
  console.log('  PASS past day expired, current day kept');

  console.log('Schedules published before revisions');
  const legacy = today;
  const before = await getSchedule(db, { storeId: store.id, scheduleId: legacy.schedule.id, view: 'released' });
  assert(before.revision === null && before.weeks[0].days[0].assignments[0].startTime === '10:00', 'Legacy release is the working copy.');
  await db.coverRequest.update({ where: { id: live.id }, data: { status: 'CANCELLED' } }); // keep the edit from closing it
  await updateAssignment(db, { storeId: store.id, assignmentId: legacy.shift.id, actorUserId: admin.userId, startTime: '11:00' });
  const after = await getSchedule(db, { storeId: store.id, scheduleId: legacy.schedule.id, view: 'released' });
  assert(after.revision?.number === 1 && after.weeks[0].days[0].assignments[0].startTime === '10:00', 'The first edit snapshots what was published as revision 1.');
  const adminView = await getSchedule(db, { storeId: store.id, scheduleId: legacy.schedule.id });
  assert(adminView.hasUnpublishedChanges && adminView.weeks[0].days[0].assignments[0].startTime === '11:00', 'Admins see the edit as unpublished.');
  console.log('  PASS revision 1 created before the first edit');

  console.log('Email outbox');
  await db.notification.create({ data: { storeId: store.id, recipientUserId: q.userId, type: 'MESSAGE', title: 'Outbox test', body: 'Hello' } });
  const sent: EmailJob[] = [];
  const queue = { enqueue: async (jobs: EmailJob[]) => { sent.push(...jobs); } };
  await flushEmails(db, queue);
  assert(sent.some((j) => j.subject.startsWith('Outbox test')), 'The new notification should be queued.');
  const queuedOnce = sent.length;
  await flushEmails(db, queue);
  assert(sent.length === queuedOnce, 'Nothing is queued twice.');
  await db.notification.create({ data: { storeId: store.id, recipientUserId: q.userId, type: 'MESSAGE', title: 'Outbox retry', body: 'Hello' } });
  let failed = false;
  try { await flushEmails(db, { enqueue: async () => { throw new Error('queue down'); } }); } catch { failed = true; }
  const retry = await db.notification.findFirstOrThrow({ where: { title: 'Outbox retry', storeId: store.id } });
  assert(failed && retry.emailStatus === 'PENDING', 'A queue failure leaves the row PENDING for the next try.');
  console.log('  PASS queued once; failures stay pending');
}

async function cleanup() {
  for (const scheduleId of created.scheduleIds) {
    const dayIds = (await db.scheduleDay.findMany({ where: { scheduleWeek: { scheduleId } }, select: { id: true } })).map((d) => d.id);
    const ids = (await db.coverRequest.findMany({ where: { assignment: { scheduleDayId: { in: dayIds } } }, select: { id: true } })).map((r) => r.id);
    await db.coverRequestEvent.deleteMany({ where: { coverRequestId: { in: ids } } });
    await db.coverRequest.deleteMany({ where: { id: { in: ids } } });
    await db.shiftAssignment.deleteMany({ where: { scheduleDayId: { in: dayIds } } });
    await db.scheduleDay.deleteMany({ where: { id: { in: dayIds } } });
    await db.scheduleWeek.deleteMany({ where: { scheduleId } });
    await db.scheduleRevision.deleteMany({ where: { scheduleId } });
    await db.schedule.delete({ where: { id: scheduleId } });
  }
  if (created.storeId) {
    await db.notification.deleteMany({ where: { storeId: created.storeId, createdAt: { gte: created.since } } });
    await db.store.update({ where: { id: created.storeId }, data: { timeZone: created.originalZone } });
  }
  console.log('Cleaned up.');
}

main()
  .catch((error) => { console.error('\nFAIL:', error instanceof Error ? error.message : error); process.exitCode = 1; })
  .finally(async () => {
    try { await cleanup(); } catch (error) { console.error('Cleanup failed:', error); process.exitCode = 1; }
    await db.$disconnect();
  });
