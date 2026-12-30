/**
 * Cover requests: preflight, create, list and every action. Mirrors src/handlers/cover-requests.
 * shortcut: no notifications and no expiry at the end of the shift's day; add them if a flow needs them.
 */
import { HttpError, reply, route, type Context } from '../http';
import type { CoverRequest, State } from '../seed';
import { signals } from './builder';

const bad = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const ACTIVE = ['OPEN', 'PENDING_USER', 'PENDING_ADMIN', 'DECLINED'];
type Draft = { shiftAssignmentId: string; requestType: 'COVER' | 'SWAP'; coveringUserId?: string; swapAssignmentId?: string };

/** getPublishedAssignment: a shift on a published schedule, released and unchanged since. */
function published(state: State, storeId: string, id: string) {
  for (const s of state.schedules.filter((x) => x.storeId === storeId)) {
    for (const day of s.weeks.flatMap((w) => w.days)) {
      const a = day.assignments.find((x) => x.id === id);
      if (!a) continue;
      if (s.status !== 'PUBLISHED') throw bad('Cover requests require a published schedule.');
      const rDay = state.released[s.id]?.flatMap((w) => w.days).find((d) => d.assignments.some((x) => x.id === id));
      const r = rDay?.assignments.find((x) => x.id === id);
      if (!r || !rDay) throw bad('This shift has not been released to employees yet.');
      if (r.userId !== a.userId || rDay.date !== day.date || r.startTime !== a.startTime || r.endTime !== a.endTime) throw bad('This shift has changes that are not released yet.');
      return { a, day };
    }
  }
  throw new HttpError(404, 'NOT_FOUND', 'Assignment not found.');
}

function active(state: State, storeId: string, userId: string) {
  if (!state.memberships.some((m) => m.storeId === storeId && m.userId === userId && !m.archivedAt)) throw bad('User is not an active member of this store.');
}
function qualified(state: State, storeId: string, userId: string, workTypeId: string) {
  active(state, storeId, userId);
  if (!state.qualifications.some((q) => q.storeId === storeId && q.userId === userId && q.workTypeId === workTypeId)) throw bad('Employee is not qualified for this work type.');
}
/** A person's published shifts on a date (working copies, as the real query reads them). */
function sameDay(state: State, storeId: string, userId: string, date: string, exclude: string[] = []) {
  return state.schedules.filter((s) => s.storeId === storeId && s.status === 'PUBLISHED')
    .flatMap((s) => s.weeks.flatMap((w) => w.days)).filter((d) => d.date === date)
    .flatMap((d) => d.assignments.filter((a) => a.userId === userId && !exclude.includes(a.id)).map((a) => ({ a, d })));
}
const overlaps = (rows: ReturnType<typeof sameDay>, start: string, end: string) => rows.some(({ a }) => mins(a.startTime) < mins(end) && mins(a.endTime) > mins(start));

export function validate(ctx: Context, input: Draft) {
  const { state } = ctx; const storeId = ctx.params.storeId; const me = ctx.actor.id;
  const reasons: string[] = []; const warnings: Array<{ code: 'OUTSIDE_AVAILABILITY' | 'NOT_PREFERRED'; message: string }> = [];
  const { a, day } = published(state, storeId, input.shiftAssignmentId);
  if (a.userId !== me) throw bad('Requester must own the source assignment.');
  active(state, storeId, me);
  if (day.date < ctx.now().slice(0, 10)) reasons.push('This shift is already over.');
  if (!input.coveringUserId) {
    if (input.requestType === 'SWAP') reasons.push('A swap requires a specified covering employee.');
    if (input.swapAssignmentId) reasons.push('An open cover cannot specify a swap assignment.');
    return { allowed: reasons.length === 0, requiresSwap: false, reasons, warnings, sameDayAssignments: [] };
  }
  const them = input.coveringUserId;
  if (them === me) reasons.push('Requester cannot cover their own shift.');
  qualified(state, storeId, them, a.workType.id);
  const target = sameDay(state, storeId, them, day.date);
  const iso = (t: string) => `1970-01-01T${t}:00.000Z`;
  const sameDayAssignments = target.map(({ a: x, d }) => ({ id: x.id, date: d.date, startTime: iso(x.startTime), endTime: iso(x.endTime), workTypeId: x.workType.id, shiftTypeId: x.shiftType?.id ?? null }));
  if (input.requestType === 'COVER') {
    if (input.swapAssignmentId) reasons.push('A one-way cover cannot have a swap assignment.');
    if (target.length) reasons.push('Target works another published shift that day. Select a SWAP instead.');
  } else if (!input.swapAssignmentId) reasons.push('Select the target employee shift to swap.');
  else if (input.swapAssignmentId === a.id) reasons.push('Cannot swap an assignment with itself.');
  else {
    const other = published(state, storeId, input.swapAssignmentId);
    if (other.a.userId !== them) reasons.push('Target does not own the proposed swap assignment.');
    qualified(state, storeId, me, other.a.workType.id);
    const ex = [a.id, other.a.id];
    if (overlaps(sameDay(state, storeId, them, day.date, ex), a.startTime, a.endTime)
      || overlaps(sameDay(state, storeId, me, other.day.date, ex), other.a.startTime, other.a.endTime)) reasons.push('Employee would have overlapping published shifts.');
  }
  const sig = signals(state, storeId, them, day.date, day.dayOfWeek, a);
  if (sig.sub && !sig.available) warnings.push({ code: 'OUTSIDE_AVAILABILITY', message: 'Target employee has not reported availability for this shift.' });
  if (sig.sub && !sig.preferred) warnings.push({ code: 'NOT_PREFERRED', message: 'This shift is outside the target employee preferred shifts.' });
  return { allowed: reasons.length === 0, requiresSwap: input.requestType === 'COVER' && target.length > 0, reasons, warnings, sameDayAssignments };
}

/** Mirrors get-cover-candidates: only who can take the shift outright, and who's suggested, from that week only. */
function candidates(ctx: Context, shiftAssignmentId: string) {
  const { state } = ctx; const storeId = ctx.params.storeId; const me = ctx.actor.id;
  const { a, day } = published(state, storeId, shiftAssignmentId);
  if (a.userId !== me) throw bad('Requester must own the source assignment.');
  active(state, storeId, me);
  const week = state.schedules.flatMap((s) => s.weeks).find((w) => w.days.includes(day))!;
  const sunday = new Date(`${week.weekStartDate}T00:00:00Z`); sunday.setUTCDate(sunday.getUTCDate() + 6);
  const end = sunday.toISOString().slice(0, 10);
  const weekShifts = state.schedules.filter((s) => s.storeId === storeId && s.status === 'PUBLISHED')
    .flatMap((s) => s.weeks.flatMap((w) => w.days)).filter((d) => d.date >= week.weekStartDate && d.date <= end)
    .flatMap((d) => d.assignments.map((x) => ({ userId: x.userId, date: d.date })));
  const rows = state.memberships.filter((m) => m.storeId === storeId && !m.archivedAt && m.userId !== me
    && state.qualifications.some((q) => q.storeId === storeId && q.userId === m.userId && q.workTypeId === a.workType.id)).map((m) => {
    const mine = weekShifts.filter((x) => x.userId === m.userId);
    const { available, sub } = signals(state, storeId, m.userId, day.date, day.dayOfWeek, a);
    const period = sub && state.availabilityPeriods.find((p) => p.id === sub.availabilityPeriodId);
    const picks = period?.entryMode === 'SHIFT' ? sub!.preferredShifts : [];
    const picked = !picks.length || picks.some((p) => p.dayOfWeek === day.dayOfWeek && (!a.shiftType || p.shiftTypeId === a.shiftType.id));
    const wants = sub?.preferredMinShifts ?? sub?.preferredMaxShifts ?? null;
    const max = sub?.preferredMaxShifts ?? null;
    const canTake = !mine.some((x) => x.date === day.date) && available && picked && (max == null || mine.length < max);
    const short = wants == null ? 0 : wants - mine.length;
    return { userId: m.userId, name: state.users.find((u) => u.id === m.userId)!.name, canTake, suggested: short >= 2, short };
  });
  return rows.filter((c) => c.canTake).sort((x, y) => Number(y.suggested) - Number(x.suggested) || y.short - x.short || x.name.localeCompare(y.name))
    .map(({ userId, name, suggested }) => ({ userId, name, suggested }));
}

const person = (state: State, id: string | null) => {
  const u = id ? state.users.find((x) => x.id === id) : undefined;
  return u ? { id: u.id, name: u.name, email: u.email, phoneNumber: u.phoneNumber } : null;
};

export const coverHandlers = [
  route('post', '/stores/{storeId}/cover-requests/validate', (ctx) => validate(ctx, ctx.body)),
  route('get', '/stores/{storeId}/cover-requests/candidates', (ctx) => candidates(ctx, ctx.query.get('shiftAssignmentId') ?? '')),

  route('post', '/stores/{storeId}/cover-requests', (ctx) => {
    const exists = () => ctx.state.coverRequests.some((r) => r.shiftAssignmentId === ctx.body.shiftAssignmentId && ACTIVE.includes(r.status));
    if (exists()) throw new HttpError(409, 'CONFLICT', 'There is already an unresolved cover request for this assignment.');
    const preflight = validate(ctx, ctx.body);
    if (!preflight.allowed) throw bad(preflight.reasons.join(' '));
    const at = ctx.now();
    const request: CoverRequest = {
      id: ctx.newId(), storeId: ctx.params.storeId, requestType: ctx.body.requestType, shiftAssignmentId: ctx.body.shiftAssignmentId,
      swapAssignmentId: ctx.body.requestType === 'SWAP' ? ctx.body.swapAssignmentId ?? null : null,
      requestingUserId: ctx.actor.id, coveringUserId: ctx.body.coveringUserId ?? null, status: ctx.body.coveringUserId ? 'PENDING_USER' : 'OPEN',
      createdAt: at, resolvedAt: null, requester: person(ctx.state, ctx.actor.id)!, coveringUser: person(ctx.state, ctx.body.coveringUserId ?? null),
      events: [{ id: ctx.newId(), actorUserId: ctx.actor.id, eventType: 'CREATED', createdAt: at }],
    };
    ctx.state.coverRequests.push(request);
    return reply(201, request);
  }),

  // Mirrors get-cover-request: the requester, the person asked, or an admin.
  route('get', '/stores/{storeId}/cover-requests/{coverRequestId}', ({ state, params, actor, membership }) => {
    const r = state.coverRequests.find((x) => x.id === params.coverRequestId && x.storeId === params.storeId);
    if (!r || (r.requestingUserId !== actor.id && r.coveringUserId !== actor.id && r.status !== 'OPEN' && membership?.userType !== 'ADMIN')) throw new HttpError(404, 'NOT_FOUND', 'Cover request not found.');
    return r;
  }),

  route('get', '/stores/{storeId}/cover-requests', ({ state, params, query, actor }) => {
    const mode = query.get('mode') ?? 'MY_REQUESTS';
    // Open shifts only for a role I'm qualified for, on a day I don't already work, as list-cover-requests filters them.
    const myRole = (r: CoverRequest) => {
      const day = state.schedules.flatMap((s) => s.weeks.flatMap((w) => w.days)).find((d) => d.assignments.some((x) => x.id === r.shiftAssignmentId));
      const a = day?.assignments.find((x) => x.id === r.shiftAssignmentId);
      return !!a && state.qualifications.some((q) => q.storeId === params.storeId && q.userId === actor.id && q.workTypeId === a.workType.id)
        && !sameDay(state, params.storeId, actor.id, day!.date).length;
    };
    return state.coverRequests.filter((r) => r.storeId === params.storeId && (mode === 'MY_REQUESTS'
      ? r.requestingUserId === actor.id || r.coveringUserId === actor.id
      : mode === 'AVAILABLE' ? r.status === 'OPEN' && r.requestType === 'COVER' && r.requestingUserId !== actor.id && myRole(r) : true))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }),
];

const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);
function find(ctx: Context) {
  const r = ctx.state.coverRequests.find((x) => x.id === ctx.params.coverRequestId && x.storeId === ctx.params.storeId);
  if (!r) throw new HttpError(404, 'NOT_FOUND', 'Cover request not found.');
  return r;
}
function event(ctx: Context, r: CoverRequest, eventType: string) {
  r.events.push({ id: ctx.newId(), actorUserId: ctx.actor.id, eventType, createdAt: ctx.now() });
}

/** Mirrors validateHandover: can `coverer` take the request's shift (and, for a swap, give theirs)? */
function checkHandover(ctx: Context, r: CoverRequest, coverer: string) {
  const { state } = ctx; const storeId = r.storeId;
  if (!r.shiftAssignmentId) throw conflict('The shift for this request was removed.');
  const source = published(state, storeId, r.shiftAssignmentId);
  if (source.a.userId !== r.requestingUserId) throw bad('Requester must own the source assignment.');
  qualified(state, storeId, coverer, source.a.workType.id);
  if (r.requestType === 'COVER') {
    if (sameDay(state, storeId, coverer, source.day.date).length) throw bad('You already work that day; request a SWAP instead.');
    return { source, target: null };
  }
  if (!r.swapAssignmentId) throw bad('A swap must name the target shift.');
  const target = published(state, storeId, r.swapAssignmentId);
  if (target.a.userId !== coverer) throw conflict('Target shift ownership has changed.');
  qualified(state, storeId, r.requestingUserId, target.a.workType.id);
  const ex = [source.a.id, target.a.id];
  if (overlaps(sameDay(state, storeId, coverer, source.day.date, ex), source.a.startTime, source.a.endTime)
    || overlaps(sameDay(state, storeId, r.requestingUserId, target.day.date, ex), target.a.startTime, target.a.endTime)) throw bad('Employee would have overlapping published shifts.');
  return { source, target };
}

/** Mirrors applyHandover: the shift(s) change hands in the working copy and in what employees see. */
function handOver(state: State, r: CoverRequest, coverer: string) {
  const owners = new Map([[r.shiftAssignmentId!, coverer], ...(r.requestType === 'SWAP' && r.swapAssignmentId ? [[r.swapAssignmentId, r.requestingUserId] as [string, string]] : [])]);
  const weeks = [...state.schedules.flatMap((s) => s.weeks), ...Object.values(state.released).flat()];
  for (const a of weeks.flatMap((w) => w.days.flatMap((d) => d.assignments))) if (owners.has(a.id)) a.userId = owners.get(a.id)!;
}

export const coverActionHandlers = [
  route('post', '/stores/{storeId}/cover-requests/{coverRequestId}/accept', (ctx) => {
    const r = find(ctx); const me = ctx.actor.id;
    if (r.status !== 'OPEN' && r.status !== 'PENDING_USER') throw conflict('Cover request is not available.');
    if (me === r.requestingUserId) throw bad('Requester cannot accept their own request.');
    if (r.coveringUserId && r.coveringUserId !== me) throw bad('Cover request is directed to a different employee.');
    checkHandover(ctx, r, me);
    const approval = ctx.state.stores.find((s) => s.id === r.storeId)!.coverApprovalRequired;
    Object.assign(r, { coveringUserId: me, coveringUser: person(ctx.state, me), status: approval ? 'PENDING_ADMIN' : 'ACCEPTED', resolvedAt: approval ? null : ctx.now() });
    if (!approval) handOver(ctx.state, r, me);
    event(ctx, r, approval ? 'ACCEPTED_PENDING_APPROVAL' : 'ACCEPTED');
    return r;
  }),
  route('post', '/stores/{storeId}/cover-requests/{coverRequestId}/decline', (ctx) => {
    const r = find(ctx);
    if (r.coveringUserId !== ctx.actor.id) throw bad('Only the directed recipient may decline.');
    if (r.status !== 'PENDING_USER') throw conflict('Request is no longer pending your response.');
    r.status = 'DECLINED';
    event(ctx, r, 'DECLINED');
    return r;
  }),
  route('post', '/stores/{storeId}/cover-requests/{coverRequestId}/open', (ctx) => {
    const r = find(ctx);
    if (r.requestingUserId !== ctx.actor.id) throw bad('Only the requester can make a request open.');
    if (r.status !== 'PENDING_USER' && r.status !== 'DECLINED') throw conflict('Request cannot be opened in its current state.');
    Object.assign(r, { status: 'OPEN', requestType: 'COVER', coveringUserId: null, coveringUser: null, swapAssignmentId: null });
    event(ctx, r, 'MADE_OPEN');
    return r;
  }),
  route('post', '/stores/{storeId}/cover-requests/{coverRequestId}/cancel', (ctx) => {
    const r = find(ctx);
    if (r.requestingUserId !== ctx.actor.id) throw bad('Only the requester can cancel.');
    if (!['OPEN', 'PENDING_USER', 'DECLINED'].includes(r.status)) throw conflict('Request is already resolved.');
    Object.assign(r, { status: 'CANCELLED', resolvedAt: ctx.now() });
    event(ctx, r, 'CANCELLED');
    return r;
  }),
  route('post', '/stores/{storeId}/cover-requests/{coverRequestId}/redirect', (ctx) => {
    const r = find(ctx);
    if (r.requestingUserId !== ctx.actor.id) throw bad('Only the requester can redirect.');
    if (r.status !== 'PENDING_USER' && r.status !== 'DECLINED') throw conflict('Request cannot be redirected in its current state.');
    if (!r.shiftAssignmentId) throw conflict('The shift for this request was removed.');
    const check = validate(ctx, { shiftAssignmentId: r.shiftAssignmentId, ...ctx.body });
    if (!check.allowed) throw bad(check.reasons.join(' '));
    Object.assign(r, { status: 'PENDING_USER', coveringUserId: ctx.body.coveringUserId, coveringUser: person(ctx.state, ctx.body.coveringUserId),
      requestType: ctx.body.requestType, swapAssignmentId: ctx.body.requestType === 'SWAP' ? ctx.body.swapAssignmentId ?? null : null });
    event(ctx, r, 'REDIRECTED');
    return r;
  }),
  route('post', '/stores/{storeId}/cover-requests/{coverRequestId}/approve', (ctx) => {
    const r = find(ctx);
    if (r.status !== 'PENDING_ADMIN' || !r.coveringUserId) throw conflict('Cover request is not waiting for approval.');
    checkHandover(ctx, r, r.coveringUserId);
    Object.assign(r, { status: 'ACCEPTED', resolvedAt: ctx.now() });
    handOver(ctx.state, r, r.coveringUserId);
    event(ctx, r, 'APPROVED');
    return r;
  }, { adminOnly: true }),
  route('post', '/stores/{storeId}/cover-requests/{coverRequestId}/reject', (ctx) => {
    const r = find(ctx);
    if (r.status !== 'PENDING_ADMIN') throw conflict('Cover request is not waiting for approval.');
    r.status = 'DECLINED';
    event(ctx, r, 'REJECTED');
    return r;
  }, { adminOnly: true }),
];
