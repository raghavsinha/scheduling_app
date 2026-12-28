import { HttpError, reply, route } from '../http';

const bad = (message: string) => new HttpError(400, 'VALIDATION_ERROR', message);

/**
 * Store settings and the admin's messages. Mirrors src/handlers/stores (update, delete),
 * schedules/archive-schedule (archiveSchedulesBefore) and notifications/message.handlers.
 * shortcut: no emails; the notification stands in for both.
 */
export const settingsHandlers = [
  route('patch', '/stores/{storeId}', ({ state, actor, params, body, membership }) => {
    const store = state.stores.find((s) => s.id === params.storeId)!;
    const name = body.name?.trim();
    if (body.name !== undefined) {
      if (!name) throw bad('Store name is required.');
      if (store.ownerUserId !== actor.id) throw bad('Only the store owner may rename the store.');
    }
    if ((body.timeZone !== undefined || body.coverApprovalRequired !== undefined) && membership!.userType !== 'ADMIN') throw bad('Only a store admin may change store settings.');
    if (body.timeZone !== undefined) {
      try { new Intl.DateTimeFormat('en', { timeZone: body.timeZone }); } catch { throw bad('Time zone must be a valid IANA zone.'); }
    }
    Object.assign(store, name ? { name } : {}, body.timeZone !== undefined ? { timeZone: body.timeZone } : {},
      body.coverApprovalRequired !== undefined ? { coverApprovalRequired: body.coverApprovalRequired } : {});
    return store;
  }),

  route('delete', '/stores/{storeId}', ({ state, actor, params }) => {
    const store = state.stores.find((s) => s.id === params.storeId)!;
    if (store.ownerUserId !== actor.id) throw bad('Only the store owner may delete the store.');
    const mine = <T extends { storeId: string }>(rows: T[]) => rows.some((r) => r.storeId === store.id);
    if (mine(state.workTypes) || mine(state.shiftTypes) || mine(state.weeklyTemplates) || mine(state.schedules) || mine(state.availabilityPeriods)
      || mine(state.coverRequests) || state.memberships.some((m) => m.storeId === store.id && m.userId !== store.ownerUserId))
      throw new HttpError(409, 'CONFLICT', 'Cannot delete a store containing configuration, staff, or historical records.');
    state.memberships = state.memberships.filter((m) => m.storeId !== store.id);
    state.stores = state.stores.filter((s) => s.id !== store.id);
    return reply(204, undefined);
  }),

  route('post', '/stores/{storeId}/schedules/archive', ({ state, params, body }) => {
    const lastMonday = new Date(`${body.before}T00:00:00Z`);
    lastMonday.setUTCDate(lastMonday.getUTCDate() - 6);
    const cutoff = lastMonday.toISOString().slice(0, 10);
    const old = state.schedules.filter((s) => s.storeId === params.storeId && s.status === 'PUBLISHED' && s.weeks.length && s.weeks.every((w) => w.weekStartDate < cutoff));
    old.forEach((s) => { s.status = 'ARCHIVED'; });
    return { archived: old.length };
  }, { adminOnly: true }),

  route('post', '/stores/{storeId}/messages', ({ state, actor, params, body, now, newId }) => {
    const subject = body.subject.trim(), text = body.body.trim();
    if (!subject || !text) throw bad('A message needs a subject and a body.');
    if (body.audience === 'USERS' && !body.userIds?.length) throw bad('Choose at least one person.');
    if (body.audience === 'WORK_TYPES' && !body.workTypeIds?.length) throw bad('Choose at least one work type.');
    const audienceIds = [...new Set(body.audience === 'USERS' ? body.userIds! : body.audience === 'WORK_TYPES' ? body.workTypeIds! : [])];
    if (body.audience === 'WORK_TYPES' && !audienceIds.every((id) => state.workTypes.some((w) => w.id === id && w.storeId === params.storeId && !w.archived)))
      throw bad('Work types must belong to this store and not be archived.');
    const active = state.memberships.filter((m) => m.storeId === params.storeId && !m.archivedAt && m.userId !== actor.id);
    const self = body.copyToSender ? state.memberships.filter((m) => m.storeId === params.storeId && m.userId === actor.id) : [];
    const to = active.filter((m) => body.audience === 'ALL' || (body.audience === 'ADMINS' && m.userType === 'ADMIN') || (body.audience === 'EMPLOYEES' && m.userType === 'EMPLOYEE')
      || (body.audience === 'USERS' && audienceIds.includes(m.userId))
      || (body.audience === 'WORK_TYPES' && state.qualifications.some((q) => q.storeId === params.storeId && q.userId === m.userId && audienceIds.includes(q.workTypeId))));
    if (!to.length && !self.length) throw bad(body.audience === 'WORK_TYPES' ? 'Nobody else is qualified for those work types.' : 'None of the chosen people are active members of this store.');
    const message = { id: newId(), storeId: params.storeId, senderUserId: actor.id, subject, body: text, audience: body.audience, audienceIds, createdAt: now() };
    state.messages.push(message);
    for (const m of [...to, ...self]) state.notifications.push({ id: newId(), storeId: params.storeId, recipientUserId: m.userId, type: 'MESSAGE', title: subject, body: text,
      data: { messageId: message.id }, state: 'UNREAD', createdAt: message.createdAt, readAt: null });
    return reply(201, { ...counts(state.notifications, message.id, actor.id), ...view(message) });
  }, { adminOnly: true }),

  route('get', '/stores/{storeId}/messages', ({ state, params }) =>
    state.messages.filter((m) => m.storeId === params.storeId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((m) => ({ ...view(m), ...counts(state.notifications, m.id, m.senderUserId) })), { adminOnly: true }),
];

const view = ({ storeId: _s, ...m }: { storeId: string } & Record<string, any>) => m as any;
function counts(notifications: Array<{ data: unknown; state: string; recipientUserId: string }>, messageId: string, senderId: string) {
  // The sender's own copy isn't counted.
  const mine = notifications.filter((n) => (n.data as { messageId?: string } | null)?.messageId === messageId && n.recipientUserId !== senderId);
  return { recipients: mine.length, read: mine.filter((n) => n.state !== 'UNREAD').length, dismissed: mine.filter((n) => n.state === 'DISMISSED').length };
}
