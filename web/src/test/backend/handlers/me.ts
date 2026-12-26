import { HttpError, reply, route } from '../http';

/** Mirrors GET /me and POST /stores (src/handlers/users/get-me, stores/create-store). */
export const meHandlers = [
  route('get', '/me', ({ state, actor }) => ({
    user: actor,
    memberships: state.memberships
      .filter((m) => m.userId === actor.id && !m.archivedAt)
      .map((m) => ({ store: state.stores.find((s) => s.id === m.storeId)!, userType: m.userType, joinedAt: m.joinedAt }))
      .sort((a, b) => a.store.name.localeCompare(b.store.name)),
  })),

  route('post', '/stores', ({ state, actor, body, now, newId }) => {
    const name = body.name.trim();
    if (!name) throw new HttpError(400, 'VALIDATION_ERROR', 'Store name is required.');
    const store = { id: newId(), name, ownerUserId: actor.id, createdAt: now(), timeZone: body.timeZone ?? 'UTC', coverApprovalRequired: false };
    state.stores.push(store);
    state.memberships.push({ storeId: store.id, userId: actor.id, userType: 'ADMIN', joinedAt: store.createdAt, archivedAt: null });
    return reply(201, store);
  }),
];
