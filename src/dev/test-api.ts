/**
 * End-to-end smoke test of the HTTP API over real HTTP. Needs the seed and a running server:
 *   npm run dev                       (in another terminal; or set API_URL)
 *   npx tsx src/dev/test-api.ts
 *
 * Walks the core flow as the seeded users: admin builds and publishes a schedule,
 * Bob asks for cover, David takes it. Checks auth, permissions and status codes on the way.
 * Deletes everything it created.
 */
import 'dotenv/config';
import { prisma } from '../database/prisma.client';
import { DEV_USER_HEADER } from '../api/auth';

const API = process.env.API_URL ?? 'http://127.0.0.1:3000';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function call(method: string, path: string, userId: string | null, body?: unknown) {
  const headers: Record<string, string> = {};
  if (userId) headers[DEV_USER_HEADER] = userId;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function expectStatus(label: string, expected: number, result: Promise<{ status: number; body: any }>) {
  const r = await result;
  assert(r.status === expected, `${label}: expected ${expected}, got ${r.status} ${JSON.stringify(r.body)}`);
  console.log(`PASS ${expected} ${label}`);
  return r.body;
}

function futureMonday(): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + 15);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}

async function main() {
  const users = Object.fromEntries((await prisma.user.findMany({
    where: { username: { in: ['alice.admin', 'bob', 'carol', 'david'] } } })).map(u => [u.username, u.id]));
  const alice = users['alice.admin'], bob = users.bob, david = users.david;
  assert(alice && bob && david, 'Seed users missing. Run npm run db:seed.');

  let scheduleId: string | undefined;
  try {
    await expectStatus('health is public', 200, call('GET', '/health', null));
    await expectStatus('no identity is rejected', 401, call('GET', '/stores', null));

    const stores = await expectStatus('list my stores', 200, call('GET', '/stores', bob));
    const store = stores.find((s: any) => s.name === 'Sample Tea Shop');
    assert(store, 'Bob should see Sample Tea Shop.');
    const S = `/stores/${store.id}`;

    await expectStatus('employee cannot create work types', 403, call('POST', `${S}/work-types`, bob, { name: 'Nope' }));
    await expectStatus('bad body shape', 400, call('POST', `${S}/work-types`, alice, { name: 7 }));
    const workTypes = await expectStatus('list work types', 200, call('GET', `${S}/work-types`, bob));
    const teamaker = workTypes.find((w: any) => w.name === 'Teamaker');
    assert(teamaker, 'Teamaker work type missing.');

    const draft = await expectStatus('admin creates schedule', 201,
      call('POST', `${S}/schedules`, alice, { weeks: [{ weekStartDate: futureMonday() }] }));
    scheduleId = draft.id;
    const monday = draft.weeks[0].days[0];

    const list = await expectStatus('employee lists schedules', 200, call('GET', `${S}/schedules`, bob));
    assert(!list.some((s: any) => s.id === scheduleId), 'Employee should not see the draft.');
    await expectStatus('employee cannot open a draft', 404, call('GET', `${S}/schedules/${scheduleId}`, bob));

    const shift = await expectStatus('admin assigns Bob', 201, call('POST', `${S}/schedule-days/${monday.id}/assignments`, alice,
      { userId: bob, workTypeId: teamaker.id, startTime: '10:00', endTime: '14:00' }));
    await expectStatus('overlap rejected', 400, call('POST', `${S}/schedule-days/${monday.id}/assignments`, alice,
      { userId: bob, workTypeId: teamaker.id, startTime: '12:00', endTime: '16:00' }));
    const validation = await expectStatus('validate schedule', 200, call('GET', `${S}/schedules/${scheduleId}/validation`, alice));
    assert(validation.valid === true, `Schedule should be valid: ${JSON.stringify(validation.errors)}`);
    await expectStatus('publish', 200, call('POST', `${S}/schedules/${scheduleId}/publish`, alice));
    await expectStatus('employee now sees it', 200, call('GET', `${S}/schedules/${scheduleId}`, bob));

    const preflight = await expectStatus('cover preflight', 200,
      call('POST', `${S}/cover-requests/validate`, bob, { shiftAssignmentId: shift.id, requestType: 'COVER' }));
    assert(preflight.allowed, 'Open cover should be allowed.');
    const request = await expectStatus('Bob asks for cover', 201,
      call('POST', `${S}/cover-requests`, bob, { shiftAssignmentId: shift.id, requestType: 'COVER' }));
    await expectStatus('duplicate request rejected', 409,
      call('POST', `${S}/cover-requests`, bob, { shiftAssignmentId: shift.id, requestType: 'COVER' }));
    const available = await expectStatus('David sees available covers', 200, call('GET', `${S}/cover-requests?mode=AVAILABLE`, david));
    assert(available.some((r: any) => r.id === request.id), 'Request should be listed as available to David.');

    const accepted = await expectStatus('David accepts', 200, call('POST', `${S}/cover-requests/${request.id}/accept`, david));
    assert(accepted.status === 'ACCEPTED', 'Request should be ACCEPTED.');
    const after = await expectStatus('read the shift', 200, call('GET', `${S}/assignments/${shift.id}`, bob));
    assert(after.userId === david, 'The shift should now belong to David.');
    await expectStatus('second accept rejected', 409, call('POST', `${S}/cover-requests/${request.id}/accept`, bob));

    console.log('\nAPI smoke test passed.');
  } finally {
    if (scheduleId) {
      const dayIds = (await prisma.scheduleDay.findMany({ where: { scheduleWeek: { scheduleId } }, select: { id: true } })).map(d => d.id);
      const requestIds = (await prisma.coverRequest.findMany({ where: { assignment: { scheduleDayId: { in: dayIds } } }, select: { id: true } })).map(r => r.id);
      await prisma.coverRequestEvent.deleteMany({ where: { coverRequestId: { in: requestIds } } });
      await prisma.coverRequest.deleteMany({ where: { id: { in: requestIds } } });
      await prisma.shiftAssignment.deleteMany({ where: { scheduleDayId: { in: dayIds } } });
      await prisma.scheduleDay.deleteMany({ where: { id: { in: dayIds } } });
      await prisma.scheduleWeek.deleteMany({ where: { scheduleId } });
      await prisma.schedule.delete({ where: { id: scheduleId } });
      console.log('Cleaned up test schedule.');
    }
  }
}

main()
  .catch(error => { console.error('FAIL:', error.message ?? error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
