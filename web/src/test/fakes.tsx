import { createApiClient } from '@client';
import type { AuthService } from '@/services/auth';
import type { Services } from '@/services/context';

/** Canned API: maps "METHOD /path" to a JSON body (or a function of the request). Unknown routes are 404. */
export type Routes = Record<string, unknown | ((request: Request) => unknown)>;

export function fakeServices(routes: Routes, { signedIn = true } = {}) {
  const calls: string[] = [];
  const fetch = async (request: Request) => {
    const url = new URL(request.url);
    const key = `${request.method} ${url.pathname}`;
    calls.push(key);
    if (!(key in routes)) return new Response(JSON.stringify({ error: 'NOT_FOUND', message: `No fake for ${key}` }), { status: 404 });
    const value = routes[key];
    const body = typeof value === 'function' ? await value(request) : value;
    return body === undefined ? new Response(null, { status: 204 }) : new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  let session = signedIn;
  const auth: AuthService = {
    isSignedIn: async () => session,
    authHeaders: async () => ({}),
    signOut: async () => { session = false; },
    SignInScreen: ({ onSignedIn }) => <button onClick={() => { session = true; onSignedIn(); }}>Fake sign in</button>,
  };
  const services: Services = { auth, api: createApiClient({ baseUrl: 'http://api.test', getIdToken: async () => undefined, fetch }) };
  return { services, calls };
}

export const STORE = '11111111-1111-4111-8111-111111111111';
export const USER = '22222222-2222-4222-8222-222222222222';

export const me = (userType: 'ADMIN' | 'EMPLOYEE', stores = [{ id: STORE, name: 'Tea Shop' }]) => ({
  user: { id: USER, name: 'Sam Lee', email: 'sam@example.com', phoneNumber: null, createdAt: '2026-01-01T00:00:00.000Z' },
  memberships: stores.map((s) => ({
    store: { id: s.id, name: s.name, ownerUserId: USER, createdAt: '2026-01-01T00:00:00.000Z', timeZone: 'UTC', coverApprovalRequired: false },
    userType, joinedAt: '2026-01-01T00:00:00.000Z',
  })),
});
