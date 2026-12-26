/**
 * End-to-end test of every API route over real HTTP. Needs the seed and a running server:
 *   npm run dev                       (in another terminal; or set API_URL)
 *   npx tsx src/dev/test-api.ts
 *
 * Each route is called at least once with a real request. The server checks every success
 * response against its response schema, so a passing run also means every response shape
 * matched the contract. At the end the script compares its calls against the app's route
 * table and fails if any route was never exercised.
 *
 * Works far in the future, creates its own records, and deletes all of them afterwards.
 */
import 'dotenv/config';
import { prisma } from '../database/prisma.client';
import { DEV_USER_HEADER } from '../api/auth';
import { buildApp } from '../api/app';

const API = process.env.API_URL ?? 'http://127.0.0.1:3000';
const RUN = Date.now().toString(36);
const called: Array<{ method: string; path: string }> = [];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Sends one request, checks the status, records the call for the coverage report. */
async function req(label: string, expected: number, method: string, path: string, userId: string | null, body?: unknown): Promise<any> {
  const headers: Record<string, string> = {};
  if (userId) headers[DEV_USER_HEADER] = userId;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const parsed = text ? JSON.parse(text) : null;
  called.push({ method, path: path.split('?')[0] });
  assert(res.status === expected, `${label}: expected ${expected}, got ${res.status} ${text}`);
  console.log(`  ${expected} ${label}`);
  return parsed;
}

function monday(yearsAhead: number, plusDays = 0): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + yearsAhead);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7) + plusDays);
  return d.toISOString().slice(0, 10);
}

/** All routes the app registers, as METHOD + URL pattern. */
async function routeTable(): Promise<Array<{ method: string; url: string }>> {
  const app = buildApp({ db: prisma, resolveActor: async () => null });
  const routes = [{ method: 'GET', url: '/health' }]; // registered before this hook can see it
  app.addHook('onRoute', (r) => {
    for (const method of [r.method].flat()) if (method !== 'HEAD') routes.push({ method, url: r.url });
  });
  await app.ready();
  await app.close();
  return routes;
}

const created = {
  tempStoreId: undefined as string | undefined,
  tempUserId: undefined as string | undefined,
  workTypeId: undefined as string | undefined,
  shiftTypeId: undefined as string | undefined,
  templateId: undefined as string | undefined,
  periodId: undefined as string | undefined,
  scheduleIds: [] as string[],
};

async function main() {
  const seed = Object.fromEntries((await prisma.user.findMany({
    where: { email: { in: ['alice', 'bob', 'carol', 'david'].map(n => `${n}@example.com`) } } })).map(u => [u.email.split('@')[0], u.id]));
  const { alice, bob, carol, david } = seed;
  assert(alice && bob && carol && david, 'Seed users missing. Run npm run db:seed.');

  console.log('Auth');
  await req('health is public', 200, 'GET', '/health', null);
  await req('no identity is rejected', 401, 'GET', '/stores', null);
  const me = await req('me: user and memberships', 200, 'GET', '/me', bob);
  assert(me.user.id === bob && me.memberships.some((m: any) => m.store.name === 'Sample Tea Shop' && m.userType === 'EMPLOYEE'),
    'Bob should see himself as an employee of Sample Tea Shop.');

  console.log('Stores');
  const temp = await req('carol creates a store and owns it', 201, 'POST', '/stores', carol, { name: `API test ${RUN}` });
  created.tempStoreId = temp.id;
  assert(temp.ownerUserId === carol, 'Creator should be owner.');
  const mine = await req('list my stores', 200, 'GET', '/stores', carol);
  assert(mine.some((x: any) => x.id === temp.id), 'New store should be listed.');
  await req('get a store', 200, 'GET', `/stores/${temp.id}`, carol);
  await req('non-member is refused', 403, 'GET', `/stores/${temp.id}`, bob);
  await req('owner renames', 200, 'PATCH', `/stores/${temp.id}`, carol, { name: `API test ${RUN} renamed` });
  await req('owner deletes the empty store', 204, 'DELETE', `/stores/${temp.id}`, carol);
  created.tempStoreId = undefined;

  const store = (await req('bob lists stores', 200, 'GET', '/stores', bob)).find((x: any) => x.name === 'Sample Tea Shop');
  assert(store, 'Sample Tea Shop missing.');
  const S = `/stores/${store.id}`;

  console.log('Members');
  const roster = await req('member lists the roster', 200, 'GET', `${S}/members`, bob);
  assert(roster.length >= 4, 'Roster should include the seed users.');
  await req('get one member', 200, 'GET', `${S}/members/${carol}`, bob);
  const invite = { email: `API-${RUN}@Example.test`, name: 'API Temp', userType: 'EMPLOYEE' };
  await req('employee cannot add members', 403, 'POST', `${S}/members`, bob, invite);
  const added = await req('admin invites a new person by email', 201, 'POST', `${S}/members`, alice, invite);
  const tempUser = { id: added.userId as string };
  created.tempUserId = tempUser.id;
  assert(added.user.email === `api-${RUN}@example.test`, 'Invited email should be stored lowercase.');
  await req('inviting them again conflicts', 409, 'POST', `${S}/members`, alice, invite);
  const existing = await req('adding an existing user by email reuses their row', 409, 'POST', `${S}/members`, alice,
    { email: 'BOB@example.com', userType: 'EMPLOYEE' });
  assert(existing.error === 'CONFLICT', 'Bob is already a member.');
  await req('admin promotes them', 200, 'PATCH', `${S}/members/${tempUser.id}`, alice, { userType: 'ADMIN' });

  console.log('Work types');
  const workTypes = await req('list work types', 200, 'GET', `${S}/work-types`, bob);
  const teamaker = workTypes.find((w: any) => w.name === 'Teamaker');
  assert(teamaker, 'Teamaker missing.');
  const wt = await req('admin creates a work type', 201, 'POST', `${S}/work-types`, alice, { name: `Runner ${RUN}` });
  created.workTypeId = wt.id;
  await req('get the work type', 200, 'GET', `${S}/work-types/${wt.id}`, bob);
  await req('update its display order', 200, 'PATCH', `${S}/work-types/${wt.id}`, alice, { displayOrder: 5 });
  await req('set member qualifications', 200, 'PUT', `${S}/members/${tempUser.id}/work-types`, alice, { workTypeIds: [teamaker.id, wt.id] });
  await req('archive the work type', 204, 'DELETE', `${S}/work-types/${wt.id}`, alice);
  const withArchived = await req('list including archived', 200, 'GET', `${S}/work-types?includeArchived=true`, alice);
  assert(withArchived.find((w: any) => w.id === wt.id)?.archived === true, 'Archived work type should be listed as archived.');
  await req('admin removes (archives) the member', 204, 'DELETE', `${S}/members/${tempUser.id}`, alice);
  const archivedRoster = await req('roster including archived', 200, 'GET', `${S}/members?includeArchived=true`, alice);
  assert(archivedRoster.find((m: any) => m.userId === tempUser.id)?.archivedAt, 'Removed member should be archived.');

  console.log('Shift types');
  await req('list shift types', 200, 'GET', `${S}/shift-types`, bob);
  const allDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']
    .map(dayOfWeek => ({ dayOfWeek, startTime: '09:00', endTime: '13:00' }));
  const st = await req('admin creates a shift type', 201, 'POST', `${S}/shift-types`, alice, { name: `Early ${RUN}`, dayTimes: allDays });
  created.shiftTypeId = st.id;
  await req('get the shift type', 200, 'GET', `${S}/shift-types/${st.id}`, bob);
  await req('update its description', 200, 'PATCH', `${S}/shift-types/${st.id}`, alice, { description: 'API test' });

  console.log('Weekly templates');
  const tpl = await req('admin creates a template', 201, 'POST', `${S}/weekly-templates`, alice, { name: `Template ${RUN}`,
    requirements: [{ dayOfWeek: 'MONDAY', shiftTypeId: st.id, workTypeId: teamaker.id, requiredCount: 1 }] });
  created.templateId = tpl.id;
  await req('employee cannot read templates', 403, 'GET', `${S}/weekly-templates`, bob);
  await req('admin lists templates', 200, 'GET', `${S}/weekly-templates`, alice);
  await req('get the template', 200, 'GET', `${S}/weekly-templates/${tpl.id}`, alice);
  await req('replace its requirements', 200, 'PATCH', `${S}/weekly-templates/${tpl.id}`, alice, { requirements: [
    { dayOfWeek: 'MONDAY', shiftTypeId: st.id, workTypeId: teamaker.id, requiredCount: 1 },
    { dayOfWeek: 'TUESDAY', shiftTypeId: st.id, workTypeId: teamaker.id, requiredCount: 1 }] });

  console.log('Availability');
  const W = monday(16);
  const period = await req('admin creates a period', 201, 'POST', `${S}/availability-periods`, alice,
    { startDate: W, endDate: monday(16, 6), entryMode: 'TIME' });
  created.periodId = period.id;
  const P = `${S}/availability-periods/${period.id}`;
  await req('list periods', 200, 'GET', `${S}/availability-periods`, bob);
  await req('get the period', 200, 'GET', P, bob);
  await req('update the period', 200, 'PATCH', P, alice, { isOpen: true });
  await req('close it', 200, 'POST', `${P}/close`, alice);
  await req('submitting to a closed period fails', 400, 'PUT', `${P}/submissions/${bob}`, bob, { days: [] });
  await req('reopen it', 200, 'POST', `${P}/open`, alice);
  await req('bob submits availability', 200, 'PUT', `${P}/submissions/${bob}`, bob,
    { preferredNumShifts: 3, days: [{ date: W, ranges: [{ startTime: '08:00', endTime: '17:00' }] }] });
  await req('david submits availability', 200, 'PUT', `${P}/submissions/${david}`, david, { days: [] });
  const bobsView = await req('employee lists submissions (own only)', 200, 'GET', `${P}/submissions`, bob);
  assert(bobsView.length === 1 && bobsView[0].userId === bob, 'Employee should only see their own submission.');
  const adminView = await req('admin lists all submissions', 200, 'GET', `${P}/submissions`, alice);
  assert(adminView.length === 2, 'Admin should see both submissions.');
  await req('get own submission', 200, 'GET', `${P}/submissions/${bob}`, bob);
  await req("cannot read someone else's submission", 403, 'GET', `${P}/submissions/${bob}`, carol);
  await req('david deletes his submission', 204, 'DELETE', `${P}/submissions/${david}`, david);

  console.log('Schedules and assignments');
  const draft = await req('admin creates a schedule from the template', 201, 'POST', `${S}/schedules`, alice,
    { weeks: [{ weekStartDate: W, weeklyTemplateId: tpl.id }] });
  created.scheduleIds.push(draft.id);
  const SC = `${S}/schedules/${draft.id}`;
  const [mon, tue, wed] = draft.weeks[0].days;
  const monSlot = mon.assignments[0], tueSlot = tue.assignments[0];
  assert(monSlot && tueSlot && monSlot.userId === null, 'Template should generate empty Monday and Tuesday slots.');
  const twoWeeks = await req('add a week', 201, 'POST', `${SC}/weeks`, alice, { weekStartDate: monday(16, 7) });
  await req('remove that week', 200, 'DELETE', `${SC}/weeks/${twoWeeks.weeks[1].id}`, alice);
  const empList = await req('employee lists schedules (no drafts)', 200, 'GET', `${S}/schedules`, bob);
  assert(!empList.some((x: any) => x.id === draft.id), 'Draft should be hidden from employees.');
  await req('admin lists schedules', 200, 'GET', `${S}/schedules`, alice);
  await req('employee cannot open the draft', 404, 'GET', SC, bob);
  await req('builder view', 200, 'GET', `${SC}/builder`, alice);
  const unfilled = await req('validation flags empty slots', 200, 'GET', `${SC}/validation`, alice);
  assert(unfilled.valid === false, 'Empty slots should make the schedule invalid.');
  const eligibility = await req('eligibility for the Monday slot', 200, 'GET', `${S}/assignments/${monSlot.id}/eligibility`, alice);
  assert(eligibility.find((e: any) => e.userId === bob)?.eligible, 'Bob should be eligible.');
  await req('assign bob to Monday', 200, 'PATCH', `${S}/assignments/${monSlot.id}`, alice, { userId: bob });
  await req('assign david to Tuesday', 200, 'PATCH', `${S}/assignments/${tueSlot.id}`, alice, { userId: david });
  const wedShift = await req('add a Wednesday shift for bob', 201, 'POST', `${S}/schedule-days/${wed.id}/assignments`, alice,
    { userId: bob, workTypeId: teamaker.id, startTime: '09:00', endTime: '13:00' });
  await req('overlapping shift is rejected', 400, 'POST', `${S}/schedule-days/${wed.id}/assignments`, alice,
    { userId: bob, workTypeId: teamaker.id, startTime: '12:00', endTime: '16:00' });
  const extra = await req('add an extra slot', 201, 'POST', `${S}/schedule-days/${wed.id}/assignments`, alice,
    { workTypeId: teamaker.id, startTime: '14:00', endTime: '18:00' });
  await req('get the extra slot', 200, 'GET', `${S}/assignments/${extra.id}`, bob);
  await req('delete the extra slot', 204, 'DELETE', `${S}/assignments/${extra.id}`, alice);
  const valid = await req('validation passes once filled', 200, 'GET', `${SC}/validation`, alice);
  assert(valid.valid === true, `Schedule should be valid: ${JSON.stringify(valid.errors)}`);
  await req('employee cannot publish', 403, 'POST', `${SC}/publish`, bob);
  await req('admin publishes', 200, 'POST', `${SC}/publish`, alice);
  await req('employee now sees it', 200, 'GET', SC, bob);
  await req('published schedules cannot be edited', 400, 'PATCH', `${S}/assignments/${wedShift.id}`, alice, { startTime: '10:00' });
  const throwaway = await req('create a second schedule', 201, 'POST', `${S}/schedules`, alice, { weeks: [{ weekStartDate: monday(16, 14) }] });
  created.scheduleIds.push(throwaway.id);
  await req('delete the draft', 204, 'DELETE', `${S}/schedules/${throwaway.id}`, alice);
  created.scheduleIds.pop();

  console.log('Cover requests');
  const C = `${S}/cover-requests`;
  const preflight = await req('preflight a directed cover', 200, 'POST', `${C}/validate`, bob,
    { shiftAssignmentId: wedShift.id, requestType: 'COVER', coveringUserId: david });
  assert(preflight.allowed, `Directed cover should be allowed: ${preflight.reasons}`);
  const directed = await req('bob asks david to cover Wednesday', 201, 'POST', C, bob,
    { shiftAssignmentId: wedShift.id, requestType: 'COVER', coveringUserId: david });
  await req('duplicate request is rejected', 409, 'POST', C, bob, { shiftAssignmentId: wedShift.id, requestType: 'COVER' });
  await req('david declines', 200, 'POST', `${C}/${directed.id}/decline`, david);
  await req('bob redirects to alice', 200, 'POST', `${C}/${directed.id}/redirect`, bob, { coveringUserId: alice, requestType: 'COVER' });
  await req('bob opens it to everyone', 200, 'POST', `${C}/${directed.id}/open`, bob);
  const available = await req('david sees available covers', 200, 'GET', `${C}?mode=AVAILABLE`, david);
  assert(available.some((r: any) => r.id === directed.id), 'Open request should be available to David.');
  await req('anyone may view an open request', 200, 'GET', `${C}/${directed.id}`, carol);
  const cancelled = await req('bob cancels', 200, 'POST', `${C}/${directed.id}/cancel`, bob);
  assert(cancelled.status === 'CANCELLED', 'Request should be CANCELLED.');
  const open = await req('bob asks again, open to all', 201, 'POST', C, bob, { shiftAssignmentId: wedShift.id, requestType: 'COVER' });
  await req('alice accepts', 200, 'POST', `${C}/${open.id}/accept`, alice);
  assert((await req('read the Wednesday shift', 200, 'GET', `${S}/assignments/${wedShift.id}`, bob)).userId === alice, 'Wednesday should now be Alice’s.');
  await req('second accept is rejected', 409, 'POST', `${C}/${open.id}/accept`, david);
  const swap = await req('bob proposes swapping Monday for david’s Tuesday', 201, 'POST', C, bob,
    { shiftAssignmentId: monSlot.id, requestType: 'SWAP', coveringUserId: david, swapAssignmentId: tueSlot.id });
  await req('david accepts the swap', 200, 'POST', `${C}/${swap.id}/accept`, david);
  const [monAfter, tueAfter] = await Promise.all([prisma.shiftAssignment.findUniqueOrThrow({ where: { id: monSlot.id } }),
    prisma.shiftAssignment.findUniqueOrThrow({ where: { id: tueSlot.id } })]);
  assert(monAfter.userId === david && tueAfter.userId === bob, 'Swap should exchange the two shifts.');
  const mineList = await req('bob lists his requests', 200, 'GET', `${C}?mode=MY_REQUESTS`, bob);
  assert(mineList.length >= 3, 'Bob should see his three requests.');
  await req('admin list is admin-only', 400, 'GET', `${C}?mode=ADMIN`, bob);
  await req('admin lists all requests', 200, 'GET', `${C}?mode=ADMIN`, alice);

  console.log('Archiving and deleting configuration');
  await req('archive the template', 204, 'DELETE', `${S}/weekly-templates/${tpl.id}`, alice);
  await req('archive the shift type', 204, 'DELETE', `${S}/shift-types/${st.id}`, alice);
  await req('period with submissions cannot be deleted', 409, 'DELETE', P, alice);
  await req('bob deletes his submission', 204, 'DELETE', `${P}/submissions/${bob}`, bob);
  await req('now the period can be deleted', 204, 'DELETE', P, alice);
  created.periodId = undefined;

  // Coverage: every registered route must have been called at least once.
  const routes = await routeTable();
  const toRegex = (url: string) => new RegExp(`^${url.replace(/:[^/]+/g, '[^/]+')}$`);
  const missed = routes.filter(r => !called.some(c => c.method === r.method && toRegex(r.url).test(c.path)));
  assert(missed.length === 0, `Routes never exercised:\n  ${missed.map(r => `${r.method} ${r.url}`).join('\n  ')}`);
  console.log(`\nAll ${routes.length} routes exercised over HTTP, ${called.length} requests, every response matched its schema.`);
}

async function cleanup() {
  for (const scheduleId of created.scheduleIds) {
    const dayIds = (await prisma.scheduleDay.findMany({ where: { scheduleWeek: { scheduleId } }, select: { id: true } })).map(d => d.id);
    const requestIds = (await prisma.coverRequest.findMany({ where: { assignment: { scheduleDayId: { in: dayIds } } }, select: { id: true } })).map(r => r.id);
    await prisma.coverRequestEvent.deleteMany({ where: { coverRequestId: { in: requestIds } } });
    await prisma.coverRequest.deleteMany({ where: { id: { in: requestIds } } });
    await prisma.shiftAssignment.deleteMany({ where: { scheduleDayId: { in: dayIds } } });
    await prisma.scheduleDay.deleteMany({ where: { id: { in: dayIds } } });
    await prisma.scheduleWeek.deleteMany({ where: { scheduleId } });
    await prisma.schedule.delete({ where: { id: scheduleId } });
  }
  if (created.periodId) {
    const subs = (await prisma.userAvailability.findMany({ where: { availabilityPeriodId: created.periodId }, select: { id: true } })).map(x => x.id);
    await prisma.dayAvailability.deleteMany({ where: { userAvailabilityId: { in: subs } } });
    await prisma.availabilityShiftPreference.deleteMany({ where: { userAvailabilityId: { in: subs } } });
    await prisma.userAvailability.deleteMany({ where: { id: { in: subs } } });
    await prisma.availabilityPeriod.delete({ where: { id: created.periodId } });
  }
  if (created.templateId) {
    await prisma.weekShiftRequirement.deleteMany({ where: { weeklyTemplateId: created.templateId } });
    await prisma.weeklyTemplate.delete({ where: { id: created.templateId } });
  }
  if (created.shiftTypeId) {
    await prisma.shiftTypeDayTime.deleteMany({ where: { shiftTypeId: created.shiftTypeId } });
    await prisma.shiftType.delete({ where: { id: created.shiftTypeId } });
  }
  if (created.tempUserId) {
    await prisma.storeUserWorkType.deleteMany({ where: { userId: created.tempUserId } });
    await prisma.storeUser.deleteMany({ where: { userId: created.tempUserId } });
    await prisma.user.delete({ where: { id: created.tempUserId } });
  }
  if (created.workTypeId) await prisma.workType.delete({ where: { id: created.workTypeId } });
  if (created.tempStoreId) {
    await prisma.storeUser.deleteMany({ where: { storeId: created.tempStoreId } });
    await prisma.store.delete({ where: { id: created.tempStoreId } });
  }
  console.log('Cleaned up all test records.');
}

main()
  .catch(error => { console.error('\nFAIL:', error.message ?? error); process.exitCode = 1; })
  .finally(async () => {
    try { await cleanup(); } catch (error) { console.error('Cleanup failed:', error); process.exitCode = 1; }
    await prisma.$disconnect();
  });
