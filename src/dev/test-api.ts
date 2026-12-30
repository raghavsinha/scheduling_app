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
  storeId: undefined as string | undefined,
  since: new Date(),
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
  try {
    const renamed = await req('bob changes his own name', 200, 'PATCH', '/me', bob, { name: '  Robert Martinez ' });
    assert(renamed.user.name === 'Robert Martinez', 'Name trimmed and saved.');
    const seen = await req('the roster shows the new name', 200, 'GET', `/stores/${(me.memberships[0] as any).store.id}/members/${bob}`, alice);
    assert(seen.user.name === 'Robert Martinez', 'One user row, so every store sees it.');
    await req('a blank name is refused', 400, 'PATCH', '/me', bob, { name: '   ' });
  } finally {
    await prisma.user.update({ where: { id: bob }, data: { name: 'Bob Martinez' } });
  }

  console.log('Stores');
  const temp = await req('carol creates a store and owns it', 201, 'POST', '/stores', carol, { name: `API test ${RUN}` });
  created.tempStoreId = temp.id;
  assert(temp.ownerUserId === carol, 'Creator should be owner.');
  const mine = await req('list my stores', 200, 'GET', '/stores', carol);
  assert(mine.some((x: any) => x.id === temp.id), 'New store should be listed.');
  await req('get a store', 200, 'GET', `/stores/${temp.id}`, carol);
  await req('non-member is refused', 403, 'GET', `/stores/${temp.id}`, bob);
  await req('owner renames', 200, 'PATCH', `/stores/${temp.id}`, carol, { name: `API test ${RUN} renamed` });
  const settings = await req('admin sets time zone and cover approval', 200, 'PATCH', `/stores/${temp.id}`, carol, { timeZone: 'America/Chicago', coverApprovalRequired: true });
  assert(settings.timeZone === 'America/Chicago' && settings.coverApprovalRequired === true, 'Store settings should be saved.');
  await req('unknown time zone is rejected', 400, 'PATCH', `/stores/${temp.id}`, carol, { timeZone: 'Mars/Olympus' });
  await req('owner deletes the empty store', 204, 'DELETE', `/stores/${temp.id}`, carol);
  created.tempStoreId = undefined;

  const store = (await req('bob lists stores', 200, 'GET', '/stores', bob)).find((x: any) => x.name === 'Sample Tea Shop');
  assert(store, 'Sample Tea Shop missing.');
  const S = `/stores/${store.id}`;
  created.storeId = store.id;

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
  assert(added.signedUp === false, 'An invited person has not signed up yet.');
  await req('employee cannot resend an invite', 403, 'POST', `${S}/members/${tempUser.id}/invite`, bob);
  await req('resending right after inviting is refused', 409, 'POST', `${S}/members/${tempUser.id}/invite`, alice);
  await prisma.notification.updateMany({ where: { recipientUserId: tempUser.id }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
  await req('admin resends the invite later', 204, 'POST', `${S}/members/${tempUser.id}/invite`, alice);
  assert(await prisma.notification.count({ where: { recipientUserId: tempUser.id, type: 'MEMBER_ADDED' } }) === 2, 'A second invite.');
  const existing = await req('adding an existing user by email reuses their row', 409, 'POST', `${S}/members`, alice,
    { email: 'BOB@example.com', userType: 'EMPLOYEE' });
  assert(existing.error === 'CONFLICT', 'Bob is already a member.');
  await req('admin promotes them', 200, 'PATCH', `${S}/members/${tempUser.id}`, alice, { userType: 'ADMIN' });
  const invited = await req('the new member got a colour', 200, 'GET', `${S}/members/${tempUser.id}`, alice);
  assert(/^#[0-9a-f]{6}$/.test(invited.color), 'Members start with a palette colour.');
  const coloured = await req('admin sets their colour', 200, 'PATCH', `${S}/members/${tempUser.id}`, alice, { color: '#1F6FEB' });
  assert(coloured.color === '#1f6feb' && coloured.userType === 'ADMIN', 'Colour stored in lower case; role untouched.');
  await req('a colour must be a hex code', 400, 'PATCH', `${S}/members/${tempUser.id}`, alice, { color: 'blue' });
  await req("employees can't set colours", 403, 'PATCH', `${S}/members/${tempUser.id}`, bob, { color: '#000000' });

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
  await req('employee cannot restore a member', 403, 'POST', `${S}/members/${tempUser.id}/restore`, bob);
  const restored = await req('admin restores them', 200, 'POST', `${S}/members/${tempUser.id}/restore`, alice);
  assert(restored.archivedAt === null && restored.userType === 'ADMIN' && restored.workTypes.length === 2, 'Restored with old role and qualifications.');
  await req('restoring an active member conflicts', 409, 'POST', `${S}/members/${tempUser.id}/restore`, alice);
  await req('removed again', 204, 'DELETE', `${S}/members/${tempUser.id}`, alice);
  const back = await req('inviting a removed email brings back the same person', 201, 'POST', `${S}/members`, alice, { ...invite, userType: 'EMPLOYEE' });
  assert(back.userId === tempUser.id && back.archivedAt === null && back.userType === 'EMPLOYEE', 'Same membership, new role.');
  assert(await prisma.notification.count({ where: { recipientUserId: tempUser.id, title: { startsWith: 'Welcome back' } } }) === 2, 'Told both times.');

  console.log('Shift types');
  await req('list shift types', 200, 'GET', `${S}/shift-types`, bob);
  const allDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']
    .map(dayOfWeek => ({ dayOfWeek, startTime: '09:00', endTime: '13:00' }));
  await req('a shift type needs at least one work type', 400, 'POST', `${S}/shift-types`, alice, { name: `Nobody ${RUN}`, dayTimes: allDays, workTypeIds: [] });
  const st = await req('admin creates a shift type', 201, 'POST', `${S}/shift-types`, alice, { name: `Early ${RUN}`, dayTimes: allDays, workTypeIds: [teamaker.id] });
  assert(st.workTypeIds.length === 1 && st.workTypeIds[0] === teamaker.id, 'Shift type should list Teamaker as its only work type.');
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
  await req('restore the work type for the next checks', 200, 'PATCH', `${S}/work-types/${wt.id}`, alice, { archived: false });
  const notAllowed = await req('a template slot needs a work type the shift allows', 400, 'PATCH', `${S}/weekly-templates/${tpl.id}`, alice, { requirements: [
    { dayOfWeek: 'MONDAY', shiftTypeId: st.id, workTypeId: wt.id, requiredCount: 1 }] });
  assert(/isn't allowed on/.test(notAllowed.message), `Expected the allowed-work-type message, got: ${notAllowed.message}`);
  await req('narrowing a shift type cannot strand template slots', 409, 'PATCH', `${S}/shift-types/${st.id}`, alice, { workTypeIds: [wt.id] });
  await req('archive the work type again', 204, 'DELETE', `${S}/work-types/${wt.id}`, alice);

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
  await req('a day off cannot also have times', 400, 'PUT', `${P}/submissions/${bob}`, bob,
    { days: [{ date: W, ranges: [{ startTime: '08:00', endTime: '17:00' }] }], unavailableDates: [W] });
  const bobs = await req('bob submits availability with a day off', 200, 'PUT', `${P}/submissions/${bob}`, bob,
    { preferredMinShifts: 2, preferredMaxShifts: 3, days: [{ date: W, ranges: [{ startTime: '08:00', endTime: '17:00' }] }], unavailableDates: [monday(16, 2)] });
  assert(bobs.unavailableDates.join() === monday(16, 2), 'The day off should be saved.');
  await req('david submits availability', 200, 'PUT', `${P}/submissions/${david}`, david, { days: [] });
  const bobsView = await req('employee lists submissions (own only)', 200, 'GET', `${P}/submissions`, bob);
  assert(bobsView.length === 1 && bobsView[0].userId === bob, 'Employee should only see their own submission.');
  const adminView = await req('admin lists all submissions', 200, 'GET', `${P}/submissions`, alice);
  assert(adminView.length === 2, 'Admin should see both submissions.');
  await req('get own submission', 200, 'GET', `${P}/submissions/${bob}`, bob);
  await req("cannot read someone else's submission", 403, 'GET', `${P}/submissions/${bob}`, carol);
  await req('david deletes his submission', 204, 'DELETE', `${P}/submissions/${david}`, david);
  const reminded = await req('admin reminds people who have not answered', 200, 'POST', `${P}/reminders`, alice);
  assert(reminded.userIds.includes(david) && !reminded.userIds.includes(bob), 'Only people without a submission are reminded.');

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
  assert(eligibility.find((e: any) => e.userId === bob)?.score >= 1, 'Bob is under the most shifts he asked for (3): at least one star.');
  assert(eligibility.find((e: any) => e.userId === bob)?.preferredMinShifts === 2 && eligibility.find((e: any) => e.userId === bob)?.preferredMaxShifts === 3, 'The builder panel shows the 2–3 shifts Bob asked for.');
  await req('assign bob to Monday', 200, 'PATCH', `${S}/assignments/${monSlot.id}`, alice, { userId: bob });
  await req('assign david to Tuesday', 200, 'PATCH', `${S}/assignments/${tueSlot.id}`, alice, { userId: david });
  const wedShift = await req('add a Wednesday shift for bob', 201, 'POST', `${S}/schedule-days/${wed.id}/assignments`, alice,
    { userId: bob, workTypeId: teamaker.id, startTime: '09:00', endTime: '13:00' });
  // Admins may break rules: an overlapping shift is saved, and validation reports it.
  const clash = await req('overlapping shift is saved', 201, 'POST', `${S}/schedule-days/${wed.id}/assignments`, alice,
    { userId: bob, workTypeId: teamaker.id, startTime: '12:00', endTime: '16:00' });
  const flagged = await req('validation reports the overlap', 200, 'GET', `${SC}/validation`, alice);
  assert(flagged.errors.some((e: any) => e.code === 'OVERLAPPING_ASSIGNMENTS' && e.assignmentId === clash.id), 'The overlap should be reported.');
  await req('remove the overlapping shift', 204, 'DELETE', `${S}/assignments/${clash.id}`, alice);
  const extra = await req('add an extra slot', 201, 'POST', `${S}/schedule-days/${wed.id}/assignments`, alice,
    { workTypeId: teamaker.id, startTime: '14:00', endTime: '18:00' });
  await req('get the extra slot', 200, 'GET', `${S}/assignments/${extra.id}`, bob);
  await req('delete the extra slot', 204, 'DELETE', `${S}/assignments/${extra.id}`, alice);
  const valid = await req('validation passes once filled', 200, 'GET', `${SC}/validation`, alice);
  assert(valid.valid === true, `Schedule should be valid: ${JSON.stringify(valid.errors)}`);
  await req('employee cannot publish', 403, 'POST', `${SC}/publish`, bob);
  await req('admin publishes', 200, 'POST', `${SC}/publish`, alice);
  await req('employee now sees it', 200, 'GET', SC, bob);
  const moved = await req('published schedules stay editable', 200, 'PATCH', `${S}/assignments/${wedShift.id}`, alice, { startTime: '10:00' });
  const wedTime = (x: any) => x.weeks[0].days[2].assignments.find((a: any) => a.id === wedShift.id)?.startTime;
  assert(wedTime(await req('employee still sees revision 1', 200, 'GET', SC, bob)) === '09:00', 'Employees keep seeing the released revision.');
  const working = await req('admin sees the working copy', 200, 'GET', SC, alice);
  assert(wedTime(working) === '10:00' && working.hasUnpublishedChanges && working.revision.number === 1, 'Admin should see unpublished changes on revision 1.');
  await req('stale edit is rejected', 409, 'PATCH', `${S}/assignments/${wedShift.id}`, alice, { startTime: '09:00', expectedUpdatedAt: wedShift.updatedAt });
  await req('autosave the revision note', 200, 'PATCH', SC, alice, { draftNote: 'Wednesday starts at 10' });
  const rev2 = await req('publish revision 2 with the draft note', 200, 'POST', `${SC}/publish`, alice, {});
  assert(rev2.revision.number === 2 && rev2.revision.note === 'Wednesday starts at 10' && !rev2.hasUnpublishedChanges, 'Revision 2 should carry the note.');
  assert(wedTime(await req('employee sees revision 2', 200, 'GET', SC, bob)) === '10:00', 'Employees see the new revision.');
  const revisions = await req('list revisions', 200, 'GET', `${SC}/revisions`, alice);
  assert(revisions.map((x: any) => x.number).join() === '2,1', 'Two revisions, newest first.');
  assert(wedTime(await req('read revision 1', 200, 'GET', `${SC}/revisions/1`, alice)) === '09:00', 'Revision 1 is kept as released.');
  const myShifts = await req('bob lists his upcoming shifts', 200, 'GET', `${S}/my-shifts?from=${W}`, bob);
  assert(myShifts.some((x: any) => x.assignmentId === wedShift.id && x.startTime === '10:00'), 'My shifts come from the released revision.');
  await req('batch with a bad change saves nothing', 400, 'POST', `${SC}/assignments/batch`, alice, {
    creates: [{ scheduleDayId: wed.id, workTypeId: teamaker.id, startTime: '19:00', endTime: '20:00' }],
    updates: [{ assignmentId: monSlot.id, startTime: '12:00', endTime: '11:00' }] });
  const batched = await req('batch creates a slot', 200, 'POST', `${SC}/assignments/batch`, alice, {
    creates: [{ scheduleDayId: wed.id, workTypeId: teamaker.id, startTime: '19:00', endTime: '20:00' }] });
  const late = batched.weeks[0].days[2].assignments.find((a: any) => a.startTime === '19:00');
  assert(late && batched.weeks[0].days[2].assignments.filter((a: any) => a.startTime === '19:00').length === 1, 'Only the good batch should have saved.');
  await req('batch deletes it again', 200, 'POST', `${SC}/assignments/batch`, alice, { deletes: [{ assignmentId: late.id, expectedUpdatedAt: late.updatedAt }] });
  await req('publish revision 3 (no changes pending)', 200, 'POST', `${SC}/publish`, alice);
  const throwaway = await req('create a second schedule by copying the first week', 201, 'POST', `${S}/schedules`, alice,
    { weeks: [{ weekStartDate: monday(16, 14), copyFromWeekId: draft.weeks[0].id }] });
  created.scheduleIds.push(throwaway.id);
  assert(throwaway.weeks[0].days[2].assignments.some((a: any) => a.userId === bob && a.startTime === '10:00'), 'The copy keeps people, hours and roles.');
  await req('archive it', 200, 'POST', `${S}/schedules/${throwaway.id}/archive`, alice);
  assert(!(await req('default list hides archived', 200, 'GET', `${S}/schedules`, alice)).some((x: any) => x.id === throwaway.id), 'Archived schedules are hidden by default.');
  await req('archived schedules are read-only', 400, 'POST', `${S}/schedules/${throwaway.id}/publish`, alice);
  await req('unarchive it', 200, 'POST', `${S}/schedules/${throwaway.id}/unarchive`, alice);
  assert((await req('bulk archive before a date long past', 200, 'POST', `${S}/schedules/archive`, alice, { before: '2000-01-01' })).archived === 0, 'Nothing ends before 2000.');
  await req('delete the draft', 204, 'DELETE', `${S}/schedules/${throwaway.id}`, alice);
  created.scheduleIds.pop();

  console.log('Cover requests');
  const C = `${S}/cover-requests`;
  const candidates = await req('bob sees who can take his Wednesday', 200, 'GET', `${C}/candidates?shiftAssignmentId=${wedShift.id}`, bob);
  assert(candidates.some((c: any) => c.userId === david) && !candidates.some((c: any) => c.userId === bob), 'David (free) should be listed, never Bob himself.');
  await req("only the shift's owner can see who can take it", 400, 'GET', `${C}/candidates?shiftAssignmentId=${wedShift.id}`, david);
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

  console.log('Cover approval');
  await req('admin requires approval for covers', 200, 'PATCH', S, alice, { coverApprovalRequired: true });
  const ask = await req('david asks anyone to cover Monday', 201, 'POST', C, david, { shiftAssignmentId: monSlot.id, requestType: 'COVER' });
  assert((await req('bob accepts: waits for an admin', 200, 'POST', `${C}/${ask.id}/accept`, bob)).status === 'PENDING_ADMIN', 'Accept should wait for approval.');
  await req('employees cannot approve', 403, 'POST', `${C}/${ask.id}/approve`, bob);
  assert((await req('admin rejects: counts as declined', 200, 'POST', `${C}/${ask.id}/reject`, alice)).status === 'DECLINED', 'Reject should decline.');
  await req('david reopens it', 200, 'POST', `${C}/${ask.id}/open`, david);
  await req('bob accepts again', 200, 'POST', `${C}/${ask.id}/accept`, bob);
  assert((await req('admin approves', 200, 'POST', `${C}/${ask.id}/approve`, alice)).status === 'ACCEPTED', 'Approve should accept.');
  assert(myShiftsHas(await req('the shift is bob\'s in his released shifts', 200, 'GET', `${S}/my-shifts?from=${W}`, bob), monSlot.id), 'Handover is released at once.');
  await req('admin turns approval off', 200, 'PATCH', S, alice, { coverApprovalRequired: false });

  console.log('Admin edit closes a cover request');
  const toClose = await req('bob asks anyone to cover Monday', 201, 'POST', C, bob, { shiftAssignmentId: monSlot.id, requestType: 'COVER' });
  await req('admin changes bob\'s Monday hours', 200, 'PATCH', `${S}/assignments/${monSlot.id}`, alice, { endTime: '12:00' });
  assert((await req('the request was closed', 200, 'GET', `${C}/${toClose.id}`, bob)).status === 'CANCELLED', 'Changing the shift should close its request.');

  console.log('Notifications and messages');
  const N = `${S}/notifications`;
  const inbox = await req('bob lists notifications', 200, 'GET', N, bob);
  assert(inbox.some((n: any) => n.type === 'COVER_REQUEST_CLOSED' && n.body.includes('closed as a store admin has updated the affected schedule')), 'Bob should be told his request was closed.');
  assert(inbox.some((n: any) => n.type === 'SCHEDULE_PUBLISHED'), 'Bob should be told about the publish.');
  const unread = await req('unread count', 200, 'GET', `${N}/unread-count`, bob);
  assert(unread.count > 0, 'Bob should have unread notifications.');
  assert((await req('mark one read', 200, 'POST', `${N}/${inbox[0].id}/read`, bob)).state === 'READ', 'Should be READ.');
  await req('cannot read someone else\'s notification', 404, 'POST', `${N}/${inbox[0].id}/read`, david);
  await req('mark all read', 200, 'POST', `${N}/read-all`, bob);
  await req('dismiss one', 204, 'DELETE', `${N}/${inbox[0].id}`, bob);
  assert(!(await req('dismissed ones are gone', 200, 'GET', N, bob)).some((n: any) => n.id === inbox[0].id), 'Dismissed notification should be hidden.');
  await req('employees cannot send messages', 403, 'POST', `${S}/messages`, bob, { subject: 'Hi', body: 'x', audience: 'ALL' });
  const message = await req('admin messages bob', 201, 'POST', `${S}/messages`, alice, { subject: `Hello ${RUN}`, body: 'Please check the fridge.', audience: 'USERS', userIds: [bob] });
  assert(message.recipients === 1, 'One recipient.');
  const byRole = await req('admin messages everyone qualified as a Teamaker', 201, 'POST', `${S}/messages`, alice, { subject: `Teamakers ${RUN}`, body: 'New recipe.', audience: 'WORK_TYPES', workTypeIds: [teamaker.id] });
  assert(byRole.recipients > 0 && byRole.audienceIds[0] === teamaker.id, 'Teamakers should get it, and the message should name the work type.');
  await req('a message to no work types is refused', 400, 'POST', `${S}/messages`, alice, { subject: 'x', body: 'x', audience: 'WORK_TYPES', workTypeIds: [] });
  assert((await req('admin lists sent messages', 200, 'GET', `${S}/messages`, alice)).some((m: any) => m.id === message.id), 'Message should be listed.');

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

const myShiftsHas = (shifts: any[], assignmentId: string) => shifts.some((x) => x.assignmentId === assignmentId);

async function cleanup() {
  if (created.storeId) {
    await prisma.store.update({ where: { id: created.storeId }, data: { coverApprovalRequired: false } });
    await prisma.notification.deleteMany({ where: { storeId: created.storeId, createdAt: { gte: created.since } } });
    await prisma.message.deleteMany({ where: { storeId: created.storeId, createdAt: { gte: created.since } } });
  }
  for (const scheduleId of created.scheduleIds) {
    const dayIds = (await prisma.scheduleDay.findMany({ where: { scheduleWeek: { scheduleId } }, select: { id: true } })).map(d => d.id);
    const requestIds = (await prisma.coverRequest.findMany({ where: { assignment: { scheduleDayId: { in: dayIds } } }, select: { id: true } })).map(r => r.id);
    await prisma.coverRequestEvent.deleteMany({ where: { coverRequestId: { in: requestIds } } });
    await prisma.coverRequest.deleteMany({ where: { id: { in: requestIds } } });
    await prisma.shiftAssignment.deleteMany({ where: { scheduleDayId: { in: dayIds } } });
    await prisma.scheduleDay.deleteMany({ where: { id: { in: dayIds } } });
    await prisma.scheduleWeek.deleteMany({ where: { scheduleId } });
    await prisma.scheduleRevision.deleteMany({ where: { scheduleId } });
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
    await prisma.shiftTypeWorkType.deleteMany({ where: { shiftTypeId: created.shiftTypeId } });
    await prisma.shiftType.delete({ where: { id: created.shiftTypeId } });
  }
  if (created.tempUserId) {
    await prisma.notification.deleteMany({ where: { recipientUserId: created.tempUserId } });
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
