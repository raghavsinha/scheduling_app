import { PALETTE } from '../seed';
import { HttpError, reply, route } from '../http';
import type { State } from '../seed';

const meView = (state: State, userId: string) => ({
  user: state.users.find((u) => u.id === userId)!,
  memberships: state.memberships
    .filter((m) => m.userId === userId && !m.archivedAt)
    .map((m) => ({ store: state.stores.find((s) => s.id === m.storeId)!, userType: m.userType, joinedAt: m.joinedAt }))
    .sort((a, b) => a.store.name.localeCompare(b.store.name)),
});

/** Mirrors GET /me and POST /stores (src/handlers/users/get-me, stores/create-store). */
export const meHandlers = [
  route('get', '/me', ({ state, actor }) => meView(state, actor.id)),

  // Mirrors PATCH /me (users/update-me): only the caller's own name.
  route('patch', '/me', ({ state, actor, body }) => {
    const name = String(body.name ?? '').trim();
    if (!name) throw new HttpError(400, 'VALIDATION_ERROR', 'Name is required.');
    state.users.find((u) => u.id === actor.id)!.name = name;
    return meView(state, actor.id);
  }),

  route('post', '/stores', ({ state, actor, body, now, newId }) => {
    const name = body.name.trim();
    if (!name) throw new HttpError(400, 'VALIDATION_ERROR', 'Store name is required.');
    const store = { id: newId(), name, ownerUserId: actor.id, createdAt: now(), timeZone: body.timeZone ?? 'UTC', coverApprovalRequired: false };
    state.stores.push(store);
    state.memberships.push({ storeId: store.id, userId: actor.id, userType: 'ADMIN', joinedAt: store.createdAt, archivedAt: null, color: PALETTE[0] });
    return reply(201, store);
  }),
];
