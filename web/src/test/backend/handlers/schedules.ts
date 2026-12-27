import { HttpError, reply, route, type Context } from '../http';
import { DAYS, type Schedule, type State } from '../seed';
import { ACTIVE } from './covers';

type Week = Schedule['weeks'][number];
type Assignment = Week['days'][number]['assignments'][number];
const bad = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);
const addDays = (date: string, n: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const firstWeek = (s: Schedule) => s.weeks[0]?.weekStartDate ?? '';

export function schedule(ctx: Context) {
  const s = ctx.state.schedules.find((x) => x.id === ctx.params.scheduleId && x.storeId === ctx.params.storeId);
  if (!s) throw new HttpError(404, 'NOT_FOUND', 'Schedule not found.');
  return s;
}

/** Mirrors releasedSchedule (schedule.mapper.ts): the latest revision's weeks, without admin notes or the draft note. */
export function released(state: State, s: Schedule): Schedule {
  const weeks = (state.released[s.id] ?? s.weeks).map((w) => ({ ...w, days: w.days.map((d) => ({ ...d, adminNotes: null })) }));
  return { ...s, weeks, draftNote: null, hasUnpublishedChanges: false };
}

/** Mirrors schedule-generation.utils.ts: seven days, slots from a template or a copied week. */
export function buildWeek(ctx: Context, state: State, storeId: string, weekStartDate: string, source: { weeklyTemplateId?: string | null; copyFromWeekId?: string | null }): Week {
  const copy = source.copyFromWeekId ? state.schedules.flatMap((s) => s.weeks).find((w) => w.id === source.copyFromWeekId) : undefined;
  const template = state.weeklyTemplates.find((t) => t.id === source.weeklyTemplateId);
  const qualified = (userId: string, workTypeId: string) => state.memberships.some((m) => m.storeId === storeId && m.userId === userId && !m.archivedAt)
    && state.qualifications.some((q) => q.storeId === storeId && q.userId === userId && q.workTypeId === workTypeId);
  const slot = (a: Omit<Assignment, 'id' | 'assignedBy' | 'createdAt' | 'updatedAt'>): Assignment => ({ id: ctx.newId(), assignedBy: null, createdAt: ctx.now(), updatedAt: ctx.now(), ...a });
  return {
    id: ctx.newId(), weekStartDate, weeklyTemplateId: copy ? copy.weeklyTemplateId : source.weeklyTemplateId ?? null,
    days: DAYS.map((dayOfWeek, i) => {
      let assignments: Assignment[] = [];
      if (copy) {
        assignments = copy.days[i].assignments.filter((a) => !a.workType.archived).map((a) => slot({
          userId: a.userId && qualified(a.userId, a.workType.id) ? a.userId : null,
          workType: a.workType, shiftType: a.shiftType?.archived ? null : a.shiftType, startTime: a.startTime, endTime: a.endTime,
        }));
      } else if (template) {
        for (const r of template.requirements.filter((x) => x.dayOfWeek === dayOfWeek && x.requiredCount > 0)) {
          const shiftType = state.shiftTypes.find((t) => t.id === r.shiftTypeId)!;
          const workType = state.workTypes.find((w) => w.id === r.workTypeId)!;
          const hours = shiftType.dayTimes.find((d) => d.dayOfWeek === dayOfWeek);
          if (!hours) throw bad(`Shift type has no valid time for ${dayOfWeek}.`);
          for (let n = 0; n < r.requiredCount; n++) assignments.push(slot({ userId: null, workType, shiftType, startTime: hours.startTime, endTime: hours.endTime }));
        }
      }
      return { id: ctx.newId(), date: addDays(weekStartDate, i), dayOfWeek, adminNotes: null, employeeNotes: null, assignments };
    }),
  };
}

/** Mirrors /schedules (src/handlers/schedules): admins see the working copy; others only published ones. */
export const scheduleHandlers = [
  route('get', '/stores/{storeId}/schedules', ({ state, params, query, membership }) => {
    const status = query.get('status');
    const admin = membership?.userType === 'ADMIN' && query.get('released') !== 'true';
    return state.schedules
      .filter((s) => s.storeId === params.storeId && (admin ? (status ? s.status === status : s.status !== 'ARCHIVED') : s.status === 'PUBLISHED' && (!status || status === 'PUBLISHED')))
      .sort((a, b) => firstWeek(b).localeCompare(firstWeek(a)) || b.createdAt.localeCompare(a.createdAt))
      .map((s) => (admin ? s : released(state, s)));
  }),
  route('get', '/stores/{storeId}/schedules/{scheduleId}', (ctx) => {
    const s = schedule(ctx);
    if (ctx.membership?.userType === 'ADMIN' && ctx.query.get('released') !== 'true') return s;
    if (s.status !== 'PUBLISHED') throw new HttpError(404, 'NOT_FOUND', 'Schedule not found.');
    return released(ctx.state, s);
  }),

  // Mirrors my-shifts.handler.ts: the caller's released shifts from `from` (default today), with any unresolved cover request.
  route('get', '/stores/{storeId}/my-shifts', ({ state, params, query, actor, now }) => {
    const request = (id: string) => state.coverRequests.find((r) => r.shiftAssignmentId === id && r.requestingUserId === actor.id && ACTIVE.includes(r.status));
    const from = query.get('from') ?? now().slice(0, 10);
    return state.schedules.filter((s) => s.storeId === params.storeId && s.status === 'PUBLISHED').flatMap((s) => released(state, s).weeks
      .flatMap((w) => w.days).filter((d) => d.date >= from)
      .flatMap((d) => d.assignments.filter((a) => a.userId === actor.id).map((a) => ({
        assignmentId: a.id, scheduleId: s.id, revision: s.revision?.number ?? null, date: d.date, dayOfWeek: d.dayOfWeek,
        startTime: a.startTime, endTime: a.endTime, workType: { id: a.workType.id, name: a.workType.name },
        shiftType: a.shiftType ? { id: a.shiftType.id, name: a.shiftType.name } : null, employeeNotes: d.employeeNotes,
        coverRequest: ((r) => (r ? { id: r.id, status: r.status } : null))(request(a.id)),
      }))))
      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  }),

  route('post', '/stores/{storeId}/schedules', (ctx) => {
    const { weeks } = ctx.body;
    if (!weeks.length) throw bad('At least one week is required.');
    if (weeks.some((w) => new Date(`${w.weekStartDate}T00:00:00Z`).getUTCDay() !== 1)) throw bad('Every schedule week must start on Monday.');
    if (new Set(weeks.map((w) => w.weekStartDate)).size !== weeks.length) throw bad('Schedule weeks cannot repeat.');
    for (const w of weeks) {
      if (w.weeklyTemplateId && w.copyFromWeekId) throw bad('Choose a template or a week to copy, not both.');
      if (w.weeklyTemplateId && !ctx.state.weeklyTemplates.some((t) => t.id === w.weeklyTemplateId && t.storeId === ctx.params.storeId && !t.archived)) throw bad('Invalid or archived weekly template.');
      if (w.copyFromWeekId && !ctx.state.schedules.some((s) => s.storeId === ctx.params.storeId && s.weeks.some((x) => x.id === w.copyFromWeekId))) throw bad('The week to copy was not found in this store.');
    }
    const row: Schedule = {
      id: ctx.newId(), storeId: ctx.params.storeId, status: 'DRAFT', createdBy: ctx.actor.id, publishedBy: null, publishedAt: null,
      createdAt: ctx.now(), updatedAt: ctx.now(), draftNote: null, revision: null, hasUnpublishedChanges: true,
      weeks: [...weeks].sort((a, b) => a.weekStartDate.localeCompare(b.weekStartDate)).map((w) => buildWeek(ctx, ctx.state, ctx.params.storeId, w.weekStartDate, w)),
    };
    ctx.state.schedules.push(row);
    return reply(201, row);
  }, { adminOnly: true }),

  /** Mirrors remove-schedule-week: not archived, and never the last week. */
  route('delete', '/stores/{storeId}/schedules/{scheduleId}/weeks/{scheduleWeekId}', (ctx) => {
    const s = schedule(ctx);
    if (s.status === 'ARCHIVED') throw bad('Archived schedules are read-only.');
    if (!s.weeks.some((w) => w.id === ctx.params.scheduleWeekId)) throw new HttpError(404, 'NOT_FOUND', 'Schedule week not found.');
    if (s.weeks.length <= 1) throw bad('Cannot remove the final week of a schedule.');
    s.weeks = s.weeks.filter((w) => w.id !== ctx.params.scheduleWeekId);
    Object.assign(s, { updatedAt: ctx.now(), hasUnpublishedChanges: s.status === 'PUBLISHED' || s.hasUnpublishedChanges });
    return s;
  }, { adminOnly: true }),

  route('delete', '/stores/{storeId}/schedules/{scheduleId}', (ctx) => {
    const s = schedule(ctx);
    if (s.status !== 'DRAFT') throw bad('Only draft schedules may be deleted.');
    ctx.state.schedules = ctx.state.schedules.filter((x) => x !== s);
    return undefined;
  }, { adminOnly: true }),

  route('post', '/stores/{storeId}/schedules/{scheduleId}/archive', (ctx) => {
    const s = schedule(ctx);
    if (s.status === 'ARCHIVED') throw bad('Schedule is already archived.');
    s.status = 'ARCHIVED';
    return s;
  }, { adminOnly: true }),
  route('post', '/stores/{storeId}/schedules/{scheduleId}/unarchive', (ctx) => {
    const s = schedule(ctx);
    if (s.status !== 'ARCHIVED') throw bad('Schedule is not archived.');
    s.status = s.publishedAt ? 'PUBLISHED' : 'DRAFT';
    return s;
  }, { adminOnly: true }),
];
