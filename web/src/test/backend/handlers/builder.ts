/**
 * The builder's routes: assignments, eligibility, validation, the draft note, publishing, revisions
 * and adding a week. Mirrors src/handlers/assignments, schedule-builder and schedules: admins may
 * save rule-breaking assignments (only membership and the store's own unarchived types are
 * enforced); validation reports the rules instead.
 */
import { HttpError, reply, route, type Context } from '../http';
import type { Schedule, State } from '../seed';
import { buildWeek, schedule } from './schedules';

type Day = Schedule['weeks'][number]['days'][number];
type Assignment = Day['assignments'][number];
const bad = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const overlap = (a: Assignment, b: Pick<Assignment, 'startTime' | 'endTime'>) => mins(a.startTime) < mins(b.endTime) && mins(a.endTime) > mins(b.startTime);

function locate(ctx: Context, assignmentId: string) {
  for (const s of ctx.state.schedules.filter((x) => x.storeId === ctx.params.storeId))
    for (const w of s.weeks) for (const d of w.days) {
      const a = d.assignments.find((x) => x.id === assignmentId);
      if (a) return { s, d, a };
    }
  throw new HttpError(404, 'NOT_FOUND', 'Assignment not found.');
}
function locateDay(ctx: Context, dayId: string) {
  for (const s of ctx.state.schedules.filter((x) => x.storeId === ctx.params.storeId))
    for (const w of s.weeks) { const d = w.days.find((x) => x.id === dayId); if (d) return { s, d }; }
  throw new HttpError(404, 'NOT_FOUND', 'Schedule day not found.');
}
function touch(ctx: Context, s: Schedule) {
  if (s.status === 'ARCHIVED') throw bad('Archived schedules are read-only.');
  s.hasUnpublishedChanges = true;
  s.updatedAt = ctx.now();
}
function check(ctx: Context, a: { userId?: string | null; workTypeId: string; shiftTypeId?: string | null; startTime: string; endTime: string }) {
  const { state, params } = ctx;
  const workType = state.workTypes.find((w) => w.id === a.workTypeId && w.storeId === params.storeId && !w.archived);
  if (!workType) throw bad('Work type does not belong to this store or is archived.');
  const shiftType = a.shiftTypeId ? state.shiftTypes.find((t) => t.id === a.shiftTypeId && t.storeId === params.storeId && !t.archived) : null;
  if (a.shiftTypeId && !shiftType) throw bad('Shift type does not belong to this store or is archived.');
  if (mins(a.startTime) >= mins(a.endTime)) throw bad('Assignment end must be after start (overnight assignments are not supported).');
  if (a.userId && !state.memberships.some((m) => m.storeId === params.storeId && m.userId === a.userId && !m.archivedAt)) throw bad('Active store membership is required.');
  const { workTypeIds: _ids, ...plain } = shiftType ?? { workTypeIds: [] };
  return { workType, shiftType: shiftType ? plain as Assignment['shiftType'] : null };
}

/** Mirrors availabilitySignals: no answer is unknown, not unavailable. */
export function signals(state: State, storeId: string, userId: string, date: string, dayOfWeek: string, a: Assignment) {
  const period = state.availabilityPeriods.find((p) => p.storeId === storeId && p.startDate <= date && p.endDate >= date);
  const sub = period && state.submissions.find((x) => x.availabilityPeriodId === period.id && x.userId === userId);
  if (!period || !sub) return { available: true, preferred: true, sub: undefined };
  const available = !sub.unavailableDates.includes(date) && (period.entryMode === 'SHIFT'
    || sub.days.some((d) => d.date === date && d.ranges.some((r) => mins(r.startTime) <= mins(a.startTime) && mins(r.endTime) >= mins(a.endTime))));
  const preferred = !a.shiftType || sub.preferredShifts.length === 0 || sub.preferredShifts.some((p) => p.dayOfWeek === dayOfWeek && p.shiftTypeId === a.shiftType!.id);
  return { available, preferred, sub };
}

type CreateBody = { id?: string; userId?: string | null; workTypeId: string; shiftTypeId?: string | null; startTime: string; endTime: string };
type UpdateBody = { userId?: string | null; workTypeId?: string; shiftTypeId?: string | null; startTime?: string; endTime?: string; expectedUpdatedAt?: string };
const stale = (expected: string | undefined, a: Assignment) => {
  if (expected && expected !== a.updatedAt) throw new HttpError(409, 'CONFLICT', 'This shift was changed by someone else. Reload to see the latest version.');
};
function createSlot(ctx: Context, scheduleDayId: string, body: CreateBody) {
  const { s, d } = locateDay(ctx, scheduleDayId);
  touch(ctx, s);
  if (body.id && ctx.state.schedules.some((x) => x.weeks.some((w) => w.days.some((dd) => dd.assignments.some((a) => a.id === body.id))))) throw new HttpError(409, 'CONFLICT', 'A shift with this id already exists.');
  const row: Assignment = { id: body.id ?? ctx.newId(), userId: body.userId ?? null, ...check(ctx, body), startTime: body.startTime, endTime: body.endTime,
    assignedBy: ctx.actor.id, createdAt: ctx.now(), updatedAt: ctx.now() };
  d.assignments.push(row);
  return row;
}
function updateSlot(ctx: Context, assignmentId: string, body: UpdateBody) {
  const { s, a } = locate(ctx, assignmentId);
  touch(ctx, s);
  stale(body.expectedUpdatedAt, a);
  const next = { userId: body.userId === undefined ? a.userId : body.userId, workTypeId: body.workTypeId ?? a.workType.id,
    shiftTypeId: body.shiftTypeId === undefined ? a.shiftType?.id ?? null : body.shiftTypeId,
    startTime: body.startTime ?? a.startTime, endTime: body.endTime ?? a.endTime };
  Object.assign(a, { userId: next.userId, ...check(ctx, next), startTime: next.startTime, endTime: next.endTime, assignedBy: ctx.actor.id, updatedAt: ctx.now() });
  return a;
}
function deleteSlot(ctx: Context, assignmentId: string, expectedUpdatedAt?: string) {
  const { s, d, a } = locate(ctx, assignmentId);
  touch(ctx, s);
  stale(expectedUpdatedAt, a);
  d.assignments = d.assignments.filter((x) => x !== a);
}

export const builderHandlers = [
  route('post', '/stores/{storeId}/schedule-days/{scheduleDayId}/assignments', (ctx) => reply(201, createSlot(ctx, ctx.params.scheduleDayId, ctx.body)), { adminOnly: true }),
  route('patch', '/stores/{storeId}/assignments/{assignmentId}', (ctx) => updateSlot(ctx, ctx.params.assignmentId, ctx.body), { adminOnly: true }),
  route('delete', '/stores/{storeId}/assignments/{assignmentId}', (ctx) => {
    deleteSlot(ctx, ctx.params.assignmentId, ctx.query.get('expectedUpdatedAt') ?? undefined);
    return undefined;
  }, { adminOnly: true }),

  /** Mirrors batch-assignments: deletes, then updates, then creates; all or nothing. */
  route('post', '/stores/{storeId}/schedules/{scheduleId}/assignments/batch', (ctx) => {
    const s = schedule(ctx);
    const { deletes = [], updates = [], creates = [] } = ctx.body;
    if (!deletes.length && !updates.length && !creates.length) throw bad('The batch has no changes.');
    const ids = new Set(s.weeks.flatMap((w) => w.days.flatMap((d) => d.assignments.map((a) => a.id))));
    const days = new Set(s.weeks.flatMap((w) => w.days.map((d) => d.id)));
    if ([...deletes, ...updates].some((x) => !ids.has(x.assignmentId)) || creates.some((c) => !days.has(c.scheduleDayId))) throw bad('Every change must belong to this schedule.');
    const backup = structuredClone({ weeks: s.weeks, updatedAt: s.updatedAt, hasUnpublishedChanges: s.hasUnpublishedChanges });
    try {
      for (const x of deletes) deleteSlot(ctx, x.assignmentId, x.expectedUpdatedAt);
      for (const { assignmentId, ...x } of updates) updateSlot(ctx, assignmentId, x);
      for (const { scheduleDayId, ...x } of creates) createSlot(ctx, scheduleDayId, x);
    } catch (e) {
      Object.assign(s, backup);
      throw e;
    }
    return s;
  }, { adminOnly: true }),

  /** Mirrors get-assignment-eligibility (without the past-schedules star). */
  route('get', '/stores/{storeId}/assignments/{assignmentId}/eligibility', (ctx) => {
    const { state, params } = ctx;
    const { s, d, a } = locate(ctx, params.assignmentId);
    const week = s.weeks.find((w) => w.days.includes(d))!;
    return state.memberships.filter((m) => m.storeId === params.storeId && !m.archivedAt).map((m) => {
      const user = state.users.find((u) => u.id === m.userId)!;
      const qualified = state.qualifications.some((q) => q.storeId === params.storeId && q.userId === m.userId && q.workTypeId === a.workType.id);
      const overlapping = d.assignments.some((o) => o !== a && o.userId === m.userId && overlap(o, a));
      const { available, preferred, sub } = signals(state, params.storeId, m.userId, d.date, d.dayOfWeek, a);
      const reasons: Array<'NOT_QUALIFIED' | 'OVERLAPPING_ASSIGNMENT' | 'OUTSIDE_AVAILABILITY'> = [];
      if (!qualified) reasons.push('NOT_QUALIFIED');
      if (overlapping) reasons.push('OVERLAPPING_ASSIGNMENT');
      if (!available) reasons.push('OUTSIDE_AVAILABILITY');
      const eligible = qualified && !overlapping;
      const cap = sub?.preferredMaxShifts ?? sub?.preferredMinShifts ?? null; // under the most they asked for, or the fewest if that's all they set
      const thisWeek = week.days.flatMap((x) => x.assignments).filter((x) => x !== a && x.userId === m.userId).length;
      const score = !eligible || !available ? 0
        : Number(Boolean(sub && preferred && sub.preferredShifts.length > 0)) + Number(cap != null && thisWeek < cap);
      return { userId: m.userId, name: user.name, email: user.email, phoneNumber: user.phoneNumber, qualified, available, preferred, overlapping, eligible, score, preferredMinShifts: sub?.preferredMinShifts ?? null, preferredMaxShifts: sub?.preferredMaxShifts ?? null, reasons };
    });
  }, { adminOnly: true }),

  /** Mirrors validate-schedule: errors and warnings, never a gate. */
  route('get', '/stores/{storeId}/schedules/{scheduleId}/validation', (ctx) => {
    const { state, params } = ctx;
    const s = schedule(ctx);
    type Issue = { code: 'UNFILLED_ASSIGNMENT' | 'WORK_TYPE_NOT_ALLOWED' | 'EMPLOYEE_NOT_ACTIVE' | 'EMPLOYEE_NOT_QUALIFIED' | 'OVERLAPPING_ASSIGNMENTS' | 'OUTSIDE_AVAILABILITY' | 'EMPLOYEE_NOT_PREFERRED'; level: 'ERROR' | 'WARNING'; message: string; assignmentId: string; userId: string | null };
    const errors: Issue[] = [], warnings: Issue[] = [];
    const issue = (level: Issue['level'], code: Issue['code'], message: string, a: Assignment) => (level === 'ERROR' ? errors : warnings).push({ level, code, message, assignmentId: a.id, userId: a.userId });
    for (const w of s.weeks) for (const d of w.days) for (const a of d.assignments) {
      const shift = a.shiftType && state.shiftTypes.find((t) => t.id === a.shiftType!.id);
      if (shift && !shift.workTypeIds.includes(a.workType.id)) issue('ERROR', 'WORK_TYPE_NOT_ALLOWED', "This shift type doesn't allow this work type.", a);
      if (!a.userId) { issue('ERROR', 'UNFILLED_ASSIGNMENT', 'Assignment has no employee.', a); continue; }
      if (!state.memberships.some((m) => m.storeId === params.storeId && m.userId === a.userId && !m.archivedAt)) issue('ERROR', 'EMPLOYEE_NOT_ACTIVE', 'Assigned employee is not an active store member.', a);
      if (!state.qualifications.some((q) => q.storeId === params.storeId && q.userId === a.userId && q.workTypeId === a.workType.id)) issue('ERROR', 'EMPLOYEE_NOT_QUALIFIED', 'Assigned employee is not qualified for this work type.', a);
      if (d.assignments.some((o) => o !== a && o.userId === a.userId && overlap(o, a))) issue('ERROR', 'OVERLAPPING_ASSIGNMENTS', 'Employee has overlapping shifts in this schedule.', a);
      const sig = signals(state, params.storeId, a.userId, d.date, d.dayOfWeek, a);
      if (sig.sub && !sig.available) issue('WARNING', 'OUTSIDE_AVAILABILITY', 'Assignment is outside submitted employee availability.', a);
      if (sig.sub && !sig.preferred) issue('WARNING', 'EMPLOYEE_NOT_PREFERRED', 'Assignment is not a preferred shift.', a);
    }
    return { valid: errors.length === 0, errors, warnings };
  }, { adminOnly: true }),

  route('patch', '/stores/{storeId}/schedules/{scheduleId}', (ctx) => {
    const s = schedule(ctx);
    s.draftNote = ctx.body.draftNote;
    return s;
  }, { adminOnly: true }),

  route('post', '/stores/{storeId}/schedules/{scheduleId}/publish', (ctx) => {
    const s = schedule(ctx);
    if (s.status === 'ARCHIVED') throw bad('Archived schedules cannot be published.');
    const revision = { number: (s.revision?.number ?? 0) + 1, note: ctx.body?.note === undefined ? s.draftNote : ctx.body.note, publishedBy: ctx.actor.id, publishedAt: ctx.now() };
    ctx.state.revisions.push({ scheduleId: s.id, ...revision });
    ctx.state.released[s.id] = structuredClone(s.weeks);
    Object.assign(s, { status: 'PUBLISHED', revision, publishedBy: ctx.actor.id, publishedAt: revision.publishedAt, draftNote: null, hasUnpublishedChanges: false });
    // Mirrors schedulePublishedAlert: everyone but the publisher hears about it (bodies simplified).
    const title = `Schedule published: revision ${revision.number}${s.weeks[0] ? ` (week of ${s.weeks[0].weekStartDate})` : ''}`;
    for (const m of ctx.state.memberships.filter((x) => x.storeId === s.storeId && !x.archivedAt && x.userId !== ctx.actor.id)) {
      ctx.state.notifications.push({ id: ctx.newId(), storeId: s.storeId, recipientUserId: m.userId, state: 'UNREAD', createdAt: ctx.now(), readAt: null,
        type: 'SCHEDULE_PUBLISHED', title, body: `Revision ${revision.number} of the schedule is out.`, data: { scheduleId: s.id, revision: revision.number } });
    }
    return s;
  }, { adminOnly: true }),

  route('get', '/stores/{storeId}/schedules/{scheduleId}/revisions', (ctx) => {
    const s = schedule(ctx);
    return ctx.state.revisions.filter((r) => r.scheduleId === s.id).sort((a, b) => b.number - a.number).map(({ scheduleId: _s, ...r }) => r);
  }, { adminOnly: true }),

  route('post', '/stores/{storeId}/schedules/{scheduleId}/weeks', (ctx) => {
    const s = schedule(ctx);
    touch(ctx, s);
    if (new Date(`${ctx.body.weekStartDate}T00:00:00Z`).getUTCDay() !== 1) throw bad('Every schedule week must start on Monday.');
    if (s.weeks.some((w) => w.weekStartDate === ctx.body.weekStartDate)) throw bad('Schedule weeks cannot repeat.');
    s.weeks.push(buildWeek(ctx, ctx.state, ctx.params.storeId, ctx.body.weekStartDate, ctx.body));
    s.weeks.sort((a, b) => a.weekStartDate.localeCompare(b.weekStartDate));
    return reply(201, s);
  }, { adminOnly: true }),
];
