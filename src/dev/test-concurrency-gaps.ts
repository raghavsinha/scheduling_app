/**
 * Development smoke test for the concurrency guards (needs Postgres + the Sample Tea Shop seed):
 *   1. Simultaneous creates for one assignment  -> exactly one unresolved request.
 *   2. One employee accepting two OPEN covers for overlapping shifts at once -> exactly one succeeds.
 *   3. Two admins assigning one employee to overlapping draft slots at once -> both are saved (admins may
 *      break rules; validation reports the overlap) and neither write is lost.
 *
 *   npx tsx src/dev/test-concurrency-gaps.ts
 *
 * Creates its own far-future schedules and temporary qualifications, and deletes only those.
 */
import 'dotenv/config';
import { CoverRequestStatus, CoverRequestType, DayType, ScheduleStatus, UserType } from '@prisma/client';
import { prisma } from '../database/prisma.client';
import { createCoverRequest } from '../handlers/cover-requests/create-cover-request.handler';
import { acceptCoverRequest } from '../handlers/cover-requests/accept-cover-request.handler';
import { createAssignment } from '../handlers/assignments/create-assignment.handler';

const ROUNDS = 5;
const at = (h: number) => new Date(Date.UTC(1970, 0, 1, h));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function futureMonday(yearsAhead: number): Date {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + yearsAhead);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return d;
}

function tally(results: PromiseSettledResult<unknown>[]) {
  const ok = results.filter(r => r.status === 'fulfilled').length;
  const errors = results.flatMap(r => (r.status === 'rejected' ? [(r.reason as Error).name] : []));
  return { ok, errors };
}

async function main(): Promise<void> {
  const since = new Date(); // notifications this run creates are deleted in cleanup
  const store = await prisma.store.findFirst({ where: { name: 'Sample Tea Shop' } });
  assert(store, 'Sample Tea Shop is missing. Run npm run db:seed first.');
  const members = await prisma.storeUser.findMany({ where: { storeId: store.id, archivedAt: null }, orderBy: { userId: 'asc' } });
  const admin = members.find(m => m.userType === UserType.ADMIN);
  const employees = members.filter(m => m.userType === UserType.EMPLOYEE);
  assert(admin && employees.length >= 3, 'Need one admin and three employees.');
  const workType = await prisma.workType.findFirst({ where: { storeId: store.id, archived: false } });
  assert(workType, 'Need a work type.');
  const [requesterA, requesterB, coverer] = employees;

  const scheduleIds: string[] = [];
  const tempQuals: Array<{ storeId: string; userId: string; workTypeId: string }> = [];
  try {
    for (const e of [requesterA, requesterB, coverer]) {
      const q = { storeId: store.id, userId: e.userId, workTypeId: workType.id };
      const exists = await prisma.storeUserWorkType.findUnique({ where: { storeId_userId_workTypeId: q } });
      if (!exists) { await prisma.storeUserWorkType.create({ data: q }); tempQuals.push(q); }
    }

    // One schedule, one day per round. Each day: A has 10-14, B has 12-16 (overlapping).
    const makeSchedule = async (monday: Date) => {
      const s = await prisma.schedule.create({ data: { storeId: store.id, createdBy: admin.userId } });
      scheduleIds.push(s.id);
      const week = await prisma.scheduleWeek.create({ data: { storeId: store.id, scheduleId: s.id, weekStartDate: monday } });
      const days = [];
      for (let i = 0; i < ROUNDS; i++) {
        const date = new Date(monday); date.setUTCDate(monday.getUTCDate() + i);
        days.push(await prisma.scheduleDay.create({ data: { storeId: store.id, scheduleWeekId: week.id, date, dayOfWeek: Object.values(DayType)[i] } }));
      }
      return { schedule: s, days };
    };

    const pub = await makeSchedule(futureMonday(13));
    const slots: Array<{ a: { id: string }; b: { id: string } }> = [];
    for (const day of pub.days) {
      const mk = (userId: string, s: number, e: number) => prisma.shiftAssignment.create({ data: {
        storeId: store.id, scheduleDayId: day.id, userId, workTypeId: workType.id, startTime: at(s), endTime: at(e), assignedBy: admin.userId } });
      slots.push({ a: await mk(requesterA.userId, 10, 14), b: await mk(requesterB.userId, 12, 16) });
    }
    await prisma.schedule.update({ where: { id: pub.schedule.id }, data: { status: ScheduleStatus.PUBLISHED, publishedBy: admin.userId, publishedAt: new Date() } });

    // 1. Duplicate creates.
    for (let r = 0; r < ROUNDS; r++) {
      const results = await Promise.allSettled([0, 1, 2].map(() => createCoverRequest(prisma, {
        storeId: store.id, shiftAssignmentId: slots[r].a.id, requestingUserId: requesterA.userId, requestType: CoverRequestType.COVER })));
      const { ok, errors } = tally(results);
      const active = await prisma.coverRequest.count({ where: { shiftAssignmentId: slots[r].a.id, status: CoverRequestStatus.OPEN } });
      assert(ok === 1 && active === 1 && errors.every(e => e === 'ConflictError'), `create round ${r + 1}: ok=${ok} active=${active} errors=${errors}`);
    }
    console.log(`PASS 1: ${ROUNDS} rounds of 3 simultaneous creates -> one request each, others ConflictError.`);

    // 2. Same coverer accepts two overlapping OPEN covers at once.
    for (let r = 0; r < ROUNDS; r++) {
      const reqA = await prisma.coverRequest.findFirstOrThrow({ where: { shiftAssignmentId: slots[r].a.id, status: CoverRequestStatus.OPEN } });
      const reqB = await createCoverRequest(prisma, { storeId: store.id, shiftAssignmentId: slots[r].b.id, requestingUserId: requesterB.userId, requestType: CoverRequestType.COVER });
      const results = await Promise.allSettled([reqA.id, reqB.id].map(id =>
        acceptCoverRequest(prisma, { storeId: store.id, coverRequestId: id, actorUserId: coverer.userId })));
      const { ok, errors } = tally(results);
      const owned = await prisma.shiftAssignment.count({ where: { id: { in: [slots[r].a.id, slots[r].b.id] }, userId: coverer.userId } });
      assert(ok === 1 && owned === 1, `accept round ${r + 1}: ok=${ok} coverer now owns ${owned} overlapping shifts; errors=${errors}`);
    }
    console.log(`PASS 2: ${ROUNDS} rounds of overlapping accepts by one employee -> exactly one accepted.`);

    // 3. Two admins assign the same employee to overlapping draft slots at once.
    const draft = await makeSchedule(futureMonday(14));
    for (let r = 0; r < ROUNDS; r++) {
      const results = await Promise.allSettled([[10, 14], [12, 16]].map(([s, e]) => createAssignment(prisma, {
        storeId: store.id, scheduleDayId: draft.days[r].id, actorUserId: admin.userId, userId: coverer.userId,
        workTypeId: workType.id, startTime: `${s}:00`, endTime: `${e}:00` })));
      const { ok, errors } = tally(results);
      const rows = await prisma.shiftAssignment.count({ where: { scheduleDayId: draft.days[r].id, userId: coverer.userId } });
      assert(ok === 2 && rows === 2, `assign round ${r + 1}: ok=${ok} rows=${rows} errors=${errors}`);
    }
    console.log(`PASS 3: ${ROUNDS} rounds of overlapping admin assignments -> both saved, none lost.`);
  } finally {
    await prisma.notification.deleteMany({ where: { createdAt: { gte: since } } });
    for (const scheduleId of scheduleIds) {
      const days = await prisma.scheduleDay.findMany({ where: { scheduleWeek: { scheduleId } }, select: { id: true } });
      const dayIds = days.map(d => d.id);
      const reqs = await prisma.coverRequest.findMany({ where: { assignment: { scheduleDayId: { in: dayIds } } }, select: { id: true } });
      await prisma.coverRequestEvent.deleteMany({ where: { coverRequestId: { in: reqs.map(r => r.id) } } });
      await prisma.coverRequest.deleteMany({ where: { id: { in: reqs.map(r => r.id) } } });
      await prisma.shiftAssignment.deleteMany({ where: { scheduleDayId: { in: dayIds } } });
      await prisma.scheduleDay.deleteMany({ where: { id: { in: dayIds } } });
      await prisma.scheduleWeek.deleteMany({ where: { scheduleId } });
      await prisma.schedule.delete({ where: { id: scheduleId } });
    }
    for (const q of tempQuals) await prisma.storeUserWorkType.delete({ where: { storeId_userId_workTypeId: q } });
    console.log('Cleaned up test schedules and temporary qualifications.');
  }
}

main()
  .catch(error => { console.error('FAIL:', error.message ?? error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
