/**
 * Cover requests: preflight, create and list. Mirrors src/handlers/cover-requests (validate, create,
 * list and cover-request.utils). Notifications on send are left out.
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

const person = (state: State, id: string | null) => {
  const u = id ? state.users.find((x) => x.id === id) : undefined;
  return u ? { id: u.id, name: u.name, email: u.email, phoneNumber: u.phoneNumber } : null;
};

export const coverHandlers = [
  route('post', '/stores/{storeId}/cover-requests/validate', (ctx) => validate(ctx, ctx.body)),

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
    return state.coverRequests.filter((r) => r.storeId === params.storeId && (mode === 'MY_REQUESTS'
      ? r.requestingUserId === actor.id || r.coveringUserId === actor.id
      : mode === 'AVAILABLE' ? r.status === 'OPEN' && r.requestType === 'COVER' && r.requestingUserId !== actor.id : true))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }),
];
