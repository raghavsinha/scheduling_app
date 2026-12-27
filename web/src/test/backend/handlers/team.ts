import { HttpError, reply, route, type Context } from '../http';
import type { Membership, State } from '../seed';

/** A member as the API returns it (src/handlers/store-users/store-user.mapper.ts). */
export function memberView(state: State, m: Membership) {
  return {
    storeId: m.storeId, userId: m.userId, userType: m.userType, joinedAt: m.joinedAt, archivedAt: m.archivedAt,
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

  route('post', '/stores/{storeId}/members', ({ state, params, body, now, newId }) => {
    const email = body.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid email.');
    let user = state.users.find((u) => u.email === email);
    if (!user) {
      user = { id: newId(), name: body.name?.trim() || email.split('@')[0], email, phoneNumber: null, createdAt: now() };
      state.users.push(user);
    }
    if (state.memberships.some((m) => m.storeId === params.storeId && m.userId === user.id)) {
      throw new HttpError(409, 'CONFLICT', 'User is already a member of this store.');
    }
    const membership = { storeId: params.storeId, userId: user.id, userType: body.userType, joinedAt: now(), archivedAt: null };
    state.memberships.push(membership);
    return reply(201, memberView(state, membership));
  }, { adminOnly: true }),

  route('patch', '/stores/{storeId}/members/{userId}', (ctx) => {
    const m = findMember(ctx);
    if (ownerOf(ctx) === m.userId && ctx.body.userType !== 'ADMIN') throw new HttpError(400, 'VALIDATION_ERROR', 'The store owner must remain an admin.');
    m.userType = ctx.body.userType;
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
