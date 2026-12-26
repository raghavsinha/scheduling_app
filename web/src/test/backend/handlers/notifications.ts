import { HttpError, route, type Context } from '../http';
import type { Notification } from '../seed';

/** Mirrors the caller's own notifications (src/handlers/notifications/notification.handlers.ts): per store, per person. */
const mine = ({ state, actor, params }: Context) =>
  state.notifications.filter((n) => n.storeId === params.storeId && n.recipientUserId === actor.id && n.state !== 'DISMISSED');
const view = ({ storeId: _s, recipientUserId: _r, ...n }: Notification) => n;
const find = (ctx: Context) => {
  const found = mine(ctx).find((n) => n.id === ctx.params.notificationId);
  if (!found) throw new HttpError(404, 'NOT_FOUND', 'Notification not found.');
  return found;
};

export const notificationHandlers = [
  route('get', '/stores/{storeId}/notifications', (ctx) => {
    const state = ctx.query.get('state');
    return mine(ctx).filter((n) => !state || n.state === state).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(view);
  }),

  route('get', '/stores/{storeId}/notifications/unread-count', (ctx) => ({ count: mine(ctx).filter((n) => n.state === 'UNREAD').length })),

  route('post', '/stores/{storeId}/notifications/read-all', (ctx) => {
    const unread = mine(ctx).filter((n) => n.state === 'UNREAD');
    unread.forEach((n) => { n.state = 'READ'; n.readAt = ctx.now(); });
    return { count: unread.length };
  }),

  route('post', '/stores/{storeId}/notifications/{notificationId}/read', (ctx) => {
    const n = find(ctx);
    if (n.state === 'UNREAD') { n.state = 'READ'; n.readAt = ctx.now(); }
    return view(n);
  }),

  route('delete', '/stores/{storeId}/notifications/{notificationId}', (ctx) => { find(ctx).state = 'DISMISSED'; return undefined; }),
];
