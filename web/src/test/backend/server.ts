/**
 * An in-memory stand-in for the API, for flow tests. It answers the typed client's requests with
 * the same shapes, status codes and access rules as the real server (src/api/), on top of seed
 * data, and it keeps state, so a flow sees the results of its own actions.
 *
 * Identity comes from the local dev header (x-dev-user-id: <email>), the same one the real local
 * server accepts, so flows sign in through the app's real dev sign-in screen.
 *
 * Add handlers per area in handlers/ with route() (see http.ts), which types them against the real
 * API contract; keep their rules faithful to the real handlers they mirror.
 */
import { meHandlers } from './handlers/me';
import { notificationHandlers } from './handlers/notifications';
import { teamHandlers } from './handlers/team';
import { setupHandlers } from './handlers/setup';
import { availabilityHandlers } from './handlers/availability';
import { scheduleHandlers } from './handlers/schedules';
import { builderHandlers } from './handlers/builder';
import { coverActionHandlers, coverHandlers } from './handlers/covers';
import { settingsHandlers } from './handlers/settings';

import type { State } from './seed';
import { HttpError, type Context, type Handler } from './http';
export { HttpError, reply, type Context, type Handler } from './http';

const handlers: Handler[] = [...meHandlers, ...notificationHandlers, ...teamHandlers, ...setupHandlers, ...availabilityHandlers, ...scheduleHandlers, ...builderHandlers, ...coverHandlers, ...coverActionHandlers, ...settingsHandlers];

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/'), b = path.split('/');
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('{')) params[a[i].slice(1, -1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

const json = (status: number, body?: unknown) =>
  new Response(status === 204 || body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createFakeBackend(state: State) {
  const calls: string[] = [];
  let counter = 0;
  let clock = Date.parse('2026-12-26T12:00:00.000Z');
  const now = () => new Date((clock += 1000)).toISOString(); // strictly increasing, so "newest first" is deterministic
  const newId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

  async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '');
    calls.push(`${request.method} ${path}`);
    try {
      const email = request.headers.get('x-dev-user-id')?.trim().toLowerCase();
      const actor = state.users.find((u) => u.email === email);
      if (!actor) throw new HttpError(401, 'UNAUTHORIZED', 'Authentication is required.');
      for (const handler of handlers) {
        if (handler.method !== request.method) continue;
        const params = match(handler.path, path);
        if (!params) continue;
        const text = await request.text();
        const ctx: Context = { state, actor, params, query: url.searchParams, body: text ? JSON.parse(text) : undefined, now, newId };
        if (params.storeId) {
          ctx.membership = state.memberships.find((m) => m.storeId === params.storeId && m.userId === actor.id && !m.archivedAt);
          if (!ctx.membership) throw new HttpError(403, 'FORBIDDEN', 'You are not an active member of this store.');
          if (handler.adminOnly && ctx.membership.userType !== 'ADMIN') throw new HttpError(403, 'FORBIDDEN', 'Only store admins can do this.');
        }
        const result = await handler.handle(ctx);
        if (result && typeof result === 'object' && '__reply' in result) return json((result as any).status, (result as any).body);
        return json(result === undefined ? 204 : 200, result);
      }
      throw new HttpError(404, 'NOT_FOUND', `Route ${request.method} ${path} not found.`);
    } catch (error) {
      if (error instanceof HttpError) return json(error.status, { error: error.code, message: error.message });
      throw error;
    }
  }

  return { fetch, state, calls };
}

export type FakeBackend = ReturnType<typeof createFakeBackend>;
