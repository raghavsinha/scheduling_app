import { HttpError, reply, route, type Context } from '../http';
import { DAYS, type AvailabilityPeriod, type State, type Submission } from '../seed';

const bad = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const activeMembers = (state: State, storeId: string) => state.memberships.filter((m) => m.storeId === storeId && !m.archivedAt).map((m) => m.userId);

function period(ctx: Context) {
  const p = ctx.state.availabilityPeriods.find((x) => x.id === ctx.params.availabilityPeriodId && x.storeId === ctx.params.storeId);
  if (!p) throw new HttpError(404, 'NOT_FOUND', 'Availability period not found.');
  return p;
}

/** Mirrors availability-period.utils.ts: real dates, start on or before end. */
function checkDates(startDate: string, endDate: string) {
  for (const d of [startDate, endDate]) {
    if (!DATE.test(d)) throw bad('Use YYYY-MM-DD for availability period dates.');
    if (Number.isNaN(Date.parse(`${d}T00:00:00Z`)) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) throw bad('Invalid calendar date.');
  }
  if (startDate > endDate) throw bad('Start date must be on or before end date.');
}
const overlaps = (ctx: Context, startDate: string, endDate: string, except?: string) =>
  ctx.state.availabilityPeriods.some((p) => p.storeId === ctx.params.storeId && p.id !== except && p.startDate <= endDate && startDate <= p.endDate);

/** Mirrors notifications/alerts.ts availabilityAlert: everyone (or the reminded) except the admin who acted. */
function alert(ctx: Context, p: AvailabilityPeriod, reminderFor?: string[]) {
  const range = `${p.startDate} to ${p.endDate}`;
  const recipients = (reminderFor ?? activeMembers(ctx.state, p.storeId)).filter((id) => id !== ctx.actor.id);
  for (const recipientUserId of recipients) {
    ctx.state.notifications.push({
      id: ctx.newId(), storeId: p.storeId, recipientUserId, state: 'UNREAD', createdAt: ctx.now(), readAt: null,
      type: reminderFor ? 'AVAILABILITY_REMINDER' : 'AVAILABILITY_REQUESTED',
      title: reminderFor ? `Reminder: send your availability for ${range}` : `Availability requested: ${range}`,
      body: reminderFor ? `You haven't sent your availability for ${range} yet. Please send it in the app so you can be scheduled.`
        : `Please tell us when you can work from ${range}. Send your availability in the app.`,
      data: { availabilityPeriodId: p.id },
    });
  }
  return recipients;
}

/** Employees may only touch their own submission (assertSelfOrAdmin). */
function selfOrAdmin(ctx: Context) {
  if (ctx.membership?.userType !== 'ADMIN' && ctx.params.userId !== ctx.actor.id) throw new HttpError(403, 'FORBIDDEN', 'You can only manage your own availability.');
}

/** Mirrors submit-user-availability.handler.ts and user-availability.utils.ts. */
function validateSubmission(ctx: Context, p: AvailabilityPeriod, body: { preferredMinShifts?: number | null; preferredMaxShifts?: number | null; days?: Submission['days']; preferredShifts?: Submission['preferredShifts']; unavailableDates?: string[] }) {
  if (!activeMembers(ctx.state, p.storeId).includes(ctx.params.userId)) throw bad('User is not an active store member.');
  if (!p.isOpen) throw bad('Availability period is closed.');
  const min = body.preferredMinShifts ?? null, max = body.preferredMaxShifts ?? null;
  for (const n of [min, max]) if (n !== null && (!Number.isInteger(n) || n < 0 || n > 31)) throw bad('Preferred numbers of shifts must be whole numbers from 0 to 31.');
  if (min !== null && max !== null && min > max) throw bad("The fewest shifts can't be more than the most shifts.");
  if (p.entryMode === 'TIME' && body.preferredShifts?.length) throw bad('This period accepts time ranges rather than shift preferences.');
  if (p.entryMode === 'SHIFT' && body.days?.some((d) => d.ranges.length)) throw bad('This period accepts shift preferences rather than time ranges.');
  for (const d of body.days ?? []) {
    if (d.date < p.startDate || d.date > p.endDate) throw bad('Availability date is outside period.');
    const ranges = [...d.ranges].sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (const [i, r] of ranges.entries()) {
      if (!TIME.test(r.startTime) || !TIME.test(r.endTime)) throw bad('Time must use HH:mm (24-hour clock).');
      if (r.startTime >= r.endTime) throw bad('Availability range must start before it ends.');
      if (i > 0 && r.startTime < ranges[i - 1].endTime) throw bad('Availability ranges cannot overlap on the same date.');
    }
  }
  const off = new Set<string>();
  for (const d of body.unavailableDates ?? []) {
    if (d < p.startDate || d > p.endDate) throw bad('Unavailable date is outside period.');
    if (off.has(d)) throw bad('Duplicate unavailable date.');
    off.add(d);
  }
  if ((body.days ?? []).some((d) => d.ranges.length && off.has(d.date))) throw bad("A date can't be both unavailable and have available times.");
  const seen = new Set<string>();
  for (const s of body.preferredShifts ?? []) {
    const key = `${s.dayOfWeek}|${s.shiftTypeId}`;
    if (seen.has(key)) throw bad('Duplicate shift preference.');
    seen.add(key);
    const type = ctx.state.shiftTypes.find((t) => t.id === s.shiftTypeId && t.storeId === p.storeId && !t.archived);
    if (!type) throw bad('Shift preference references an invalid or archived shift type.');
    if (!type.dayTimes.some((d) => d.dayOfWeek === s.dayOfWeek)) throw bad('Shift type is not configured on one or more chosen days.');
  }
  // Only shifts the person can staff: qualified for one of the shift's allowed (unarchived) work types.
  const mine = ctx.state.qualifications.filter((q) => q.storeId === p.storeId && q.userId === ctx.params.userId).map((q) => q.workTypeId);
  const staffable = (shiftTypeId: string) => ctx.state.shiftTypes.find((t) => t.id === shiftTypeId)!.workTypeIds
    .some((w) => mine.includes(w) && !ctx.state.workTypes.find((x) => x.id === w)?.archived);
  if ((body.preferredShifts ?? []).some((s) => !staffable(s.shiftTypeId))) throw bad("One or more chosen shifts need a work type this person isn't qualified for.");
}

/** Mirrors /availability-periods and their submissions (src/handlers/availability-periods, user-availability). */
export const availabilityHandlers = [
  route('get', '/stores/{storeId}/availability-periods', ({ state, params, query }) => state.availabilityPeriods
    .filter((p) => p.storeId === params.storeId && (query.get('onlyOpen') !== 'true' || p.isOpen))
    .sort((a, b) => b.startDate.localeCompare(a.startDate))),
  route('get', '/stores/{storeId}/availability-periods/{availabilityPeriodId}', period),

  route('post', '/stores/{storeId}/availability-periods', (ctx) => {
    checkDates(ctx.body.startDate, ctx.body.endDate);
    if (overlaps(ctx, ctx.body.startDate, ctx.body.endDate)) throw new HttpError(409, 'CONFLICT', 'Availability period overlaps an existing period for this store.');
    const p = { id: ctx.newId(), storeId: ctx.params.storeId, startDate: ctx.body.startDate, endDate: ctx.body.endDate, entryMode: ctx.body.entryMode, isOpen: ctx.body.isOpen ?? true };
    ctx.state.availabilityPeriods.push(p);
    if (p.isOpen) alert(ctx, p);
    return reply(201, p);
  }, { adminOnly: true }),

  route('patch', '/stores/{storeId}/availability-periods/{availabilityPeriodId}', (ctx) => {
    const p = period(ctx);
    const startDate = ctx.body.startDate ?? p.startDate, endDate = ctx.body.endDate ?? p.endDate;
    const reshaping = startDate !== p.startDate || endDate !== p.endDate || (ctx.body.entryMode !== undefined && ctx.body.entryMode !== p.entryMode);
    if (reshaping) {
      checkDates(startDate, endDate);
      if (ctx.state.submissions.some((s) => s.availabilityPeriodId === p.id)) throw bad('Cannot alter dates or entry mode after submissions; open or close the period instead.');
      if (overlaps(ctx, startDate, endDate, p.id)) throw new HttpError(409, 'CONFLICT', 'Availability period overlaps an existing period for this store.');
    }
    const wasOpen = p.isOpen;
    Object.assign(p, { startDate, endDate, ...(ctx.body.entryMode ? { entryMode: ctx.body.entryMode } : {}), ...(ctx.body.isOpen !== undefined ? { isOpen: ctx.body.isOpen } : {}) });
    if (!wasOpen && p.isOpen) alert(ctx, p);
    return p;
  }, { adminOnly: true }),

  route('post', '/stores/{storeId}/availability-periods/{availabilityPeriodId}/open', (ctx) => {
    const p = period(ctx);
    if (!p.isOpen) { p.isOpen = true; alert(ctx, p); }
    return p;
  }, { adminOnly: true }),
  route('post', '/stores/{storeId}/availability-periods/{availabilityPeriodId}/close', (ctx) => { const p = period(ctx); p.isOpen = false; return p; }, { adminOnly: true }),

  route('post', '/stores/{storeId}/availability-periods/{availabilityPeriodId}/reminders', (ctx) => {
    const p = period(ctx);
    if (!p.isOpen) throw bad('Open the period before sending reminders.');
    const answered = new Set(ctx.state.submissions.filter((s) => s.availabilityPeriodId === p.id).map((s) => s.userId));
    const chosen = ctx.body?.userIds;
    const missing = activeMembers(ctx.state, p.storeId).filter((id) => !answered.has(id) && (!chosen || chosen.includes(id)));
    return { userIds: alert(ctx, p, missing) };
  }, { adminOnly: true }),

  route('delete', '/stores/{storeId}/availability-periods/{availabilityPeriodId}', (ctx) => {
    const p = period(ctx);
    if (ctx.state.submissions.some((s) => s.availabilityPeriodId === p.id)) throw new HttpError(409, 'CONFLICT', 'Cannot delete an availability period with employee submissions.');
    ctx.state.availabilityPeriods = ctx.state.availabilityPeriods.filter((x) => x !== p);
    return undefined;
  }, { adminOnly: true }),

  // Employees only ever see their own submission in the list.
  route('get', '/stores/{storeId}/availability-periods/{availabilityPeriodId}/submissions', (ctx) => {
    const p = period(ctx);
    return ctx.state.submissions.filter((s) => s.availabilityPeriodId === p.id && (ctx.membership?.userType === 'ADMIN' || s.userId === ctx.actor.id));
  }),
  route('get', '/stores/{storeId}/availability-periods/{availabilityPeriodId}/submissions/{userId}', (ctx) => {
    selfOrAdmin(ctx);
    const s = ctx.state.submissions.find((x) => x.availabilityPeriodId === period(ctx).id && x.userId === ctx.params.userId);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'User availability submission not found.');
    return s;
  }),
  route('put', '/stores/{storeId}/availability-periods/{availabilityPeriodId}/submissions/{userId}', (ctx) => {
    selfOrAdmin(ctx);
    const p = period(ctx);
    validateSubmission(ctx, p, ctx.body);
    const existing = ctx.state.submissions.find((s) => s.availabilityPeriodId === p.id && s.userId === ctx.params.userId);
    const row: Submission = {
      id: existing?.id ?? ctx.newId(), storeId: p.storeId, availabilityPeriodId: p.id, userId: ctx.params.userId,
      preferredMinShifts: ctx.body.preferredMinShifts ?? null, preferredMaxShifts: ctx.body.preferredMaxShifts ?? null,
      days: (ctx.body.days ?? []).filter((d) => d.ranges.length).sort((a, b) => a.date.localeCompare(b.date))
        .map((d) => ({ date: d.date, ranges: [...d.ranges].sort((a, b) => a.startTime.localeCompare(b.startTime)) })),
      unavailableDates: [...(ctx.body.unavailableDates ?? [])].sort(),
      preferredShifts: [...(ctx.body.preferredShifts ?? [])].sort((a, b) => DAYS.indexOf(a.dayOfWeek) - DAYS.indexOf(b.dayOfWeek) || a.shiftTypeId.localeCompare(b.shiftTypeId)),
      createdAt: existing?.createdAt ?? ctx.now(), updatedAt: ctx.now(),
    };
    ctx.state.submissions = ctx.state.submissions.filter((s) => s !== existing).concat(row);
    return row;
  }),
  route('delete', '/stores/{storeId}/availability-periods/{availabilityPeriodId}/submissions/{userId}', (ctx) => {
    selfOrAdmin(ctx);
    const p = period(ctx);
    if (!p.isOpen) throw bad('Availability period is closed.');
    const before = ctx.state.submissions.length;
    ctx.state.submissions = ctx.state.submissions.filter((s) => !(s.availabilityPeriodId === p.id && s.userId === ctx.params.userId));
    if (ctx.state.submissions.length === before) throw new HttpError(404, 'NOT_FOUND', 'User availability submission not found.');
    return undefined;
  }),
];

