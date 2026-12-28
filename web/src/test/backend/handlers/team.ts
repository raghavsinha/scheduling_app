import { HttpError, reply, route, type Context } from '../http';
import { PALETTE, type Membership, type State } from '../seed';

/** A member as the API returns it (src/handlers/store-users/store-user.mapper.ts). */
/** The invite (mirrors addStoreUser/sendInvite): a notification, which the real backend also emails with an "Accept invite" button. */
function invite(state: State, storeId: string, userId: string, userType: string, inviter: string, at: string, id: string, back = false) {
  const store = state.stores.find((s) => s.id === storeId)!;
  state.notifications.push({ id, storeId, recipientUserId: userId, type: 'MEMBER_ADDED', title: back ? `Welcome back to ${store.name}` : `You're invited to ${store.name}`,
    body: `${inviter} added you ${back ? 'back ' : ''}to ${store.name} as ${userType === 'ADMIN' ? 'an admin' : 'a team member'}. Your schedule, shift trades and messages from the team will be here.`,
    data: { storeId }, state: 'UNREAD', createdAt: at, readAt: null });
}

/** Mirrors pickMemberColour: the palette colour the store's active members use least. */
function leastUsedColour(state: State, storeId: string) {
  const uses = (c: string) => state.memberships.filter((m) => m.storeId === storeId && !m.archivedAt && m.color === c).length;
  return PALETTE.reduce((best, c) => (uses(c) < uses(best) ? c : best));
}

export function memberView(state: State, m: Membership) {
  return {
    storeId: m.storeId, userId: m.userId, userType: m.userType, joinedAt: m.joinedAt, archivedAt: m.archivedAt, color: m.color,
    signedUp: !state.invited.includes(m.userId),
    user: state.users.find((u) => u.id === m.userId)!,
    workTypes: state.qualifications
      .filter((q) => q.storeId === m.storeId && q.userId === m.userId)
      .map((q) => state.workTypes.find((w) => w.id === q.workTypeId)!)
      .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name)),
  };
}

function findMember({ state, params }: Context) {
  const m = state.memberships.find((x) => x.storeId === params.storeId && x.userId === params.userId);
  if (!m) throw new HttpError(404, 'NOT_FOUND', 'Store user not found.');
  return m;
}
const ownerOf = ({ state, params }: Context) => state.stores.find((s) => s.id === params.storeId)!.ownerUserId;

/** Mirrors /stores/:storeId/members (src/handlers/store-users/). */
export const teamHandlers = [
  route('get', '/stores/{storeId}/members', ({ state, params, query }) => state.memberships
    .filter((m) => m.storeId === params.storeId && (query.get('includeArchived') === 'true' || !m.archivedAt))
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
    .map((m) => memberView(state, m))),

  route('get', '/stores/{storeId}/members/{userId}', (ctx) => memberView(ctx.state, findMember(ctx))),

  // Mirrors resendInvite: active members who haven't signed up, at most once every 5 minutes.
  route('post', '/stores/{storeId}/members/{userId}/invite', ({ state, actor, params, now, newId }) => {
    const m = state.memberships.find((x) => x.storeId === params.storeId && x.userId === params.userId && !x.archivedAt);
    if (!m) throw new HttpError(404, 'NOT_FOUND', 'Member not found.');
    if (!state.invited.includes(m.userId)) throw new HttpError(409, 'CONFLICT', 'They have already joined, so there is no invite to resend.');
    const recent = state.notifications.some((n) => n.storeId === m.storeId && n.recipientUserId === m.userId && n.type === 'MEMBER_ADDED'
      && Date.parse(now()) - Date.parse(n.createdAt) < 5 * 60_000);
    if (recent) throw new HttpError(409, 'CONFLICT', 'An invite went to them in the last 5 minutes. Give it a few minutes, and ask them to check spam.');
    invite(state, m.storeId, m.userId, m.userType, actor.name, now(), newId());
    return reply(204, undefined);
  }, { adminOnly: true }),

  // Mirrors restoreStoreUser.
  route('post', '/stores/{storeId}/members/{userId}/restore', (ctx) => {
    const m = findMember(ctx);
    if (!m.archivedAt) throw new HttpError(409, 'CONFLICT', 'They are already an active member.');
    m.archivedAt = null;
    invite(ctx.state, m.storeId, m.userId, m.userType, ctx.actor.name, ctx.now(), ctx.newId(), true);
    return memberView(ctx.state, m);
  }, { adminOnly: true }),

  route('post', '/stores/{storeId}/members', ({ state, actor, params, body, now, newId }) => {
    const email = body.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid email.');
    let user = state.users.find((u) => u.email === email);
    if (!user) {
      user = { id: newId(), name: body.name?.trim() || email.split('@')[0], email, phoneNumber: null, createdAt: now() };
      state.users.push(user);
      state.invited.push(user.id);
    }
    const removed = state.memberships.find((m) => m.storeId === params.storeId && m.userId === user.id);
    if (removed && !removed.archivedAt) throw new HttpError(409, 'CONFLICT', 'User is already a member of this store.');
    // Mirrors addStoreUser: someone removed earlier gets their old membership back.
    const membership = removed ?? { storeId: params.storeId, userId: user.id, userType: body.userType, joinedAt: now(), archivedAt: null, color: leastUsedColour(state, params.storeId) };
    if (removed) Object.assign(removed, { archivedAt: null, userType: body.userType });
    else state.memberships.push(membership);
    invite(state, params.storeId, user.id, body.userType, actor.name, now(), newId(), !!removed);
    return reply(201, memberView(state, membership));
  }, { adminOnly: true }),

  route('patch', '/stores/{storeId}/members/{userId}', (ctx) => {
    const m = findMember(ctx);
    const { userType, color } = ctx.body;
    if (color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(color)) throw new HttpError(400, 'VALIDATION_ERROR', 'Colour must be a hex code like #1f6feb.');
    if (userType === undefined && color === undefined) throw new HttpError(400, 'VALIDATION_ERROR', 'Nothing to change.');
    if (userType !== undefined && ownerOf(ctx) === m.userId && userType !== 'ADMIN') throw new HttpError(400, 'VALIDATION_ERROR', 'The store owner must remain an admin.');
    if (userType !== undefined) m.userType = userType;
    if (color !== undefined) m.color = color.toLowerCase();
    return memberView(ctx.state, m);
  }, { adminOnly: true }),

  route('delete', '/stores/{storeId}/members/{userId}', (ctx) => {
    const m = findMember(ctx);
    if (ownerOf(ctx) === m.userId) throw new HttpError(400, 'VALIDATION_ERROR', 'The store owner cannot be removed from the store.');
    m.archivedAt ??= ctx.now();
    return undefined;
  }, { adminOnly: true }),

  route('put', '/stores/{storeId}/members/{userId}/work-types', (ctx) => {
    const m = findMember(ctx);
    const ids = [...new Set(ctx.body.workTypeIds)];
    if (!ids.every((id) => ctx.state.workTypes.some((w) => w.id === id && w.storeId === m.storeId))) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'One or more work types do not belong to this store.');
    }
    ctx.state.qualifications = ctx.state.qualifications.filter((q) => !(q.storeId === m.storeId && q.userId === m.userId))
      .concat(ids.map((workTypeId) => ({ storeId: m.storeId, userId: m.userId, workTypeId })));
    return memberView(ctx.state, m);
  }, { adminOnly: true }),
];
