import { FastifyInstance } from 'fastify';
import { UserType } from '@prisma/client';
import { createMockDatabase, MockDatabaseClient } from '../src/test/database.mock';
import { buildApp } from '../src/api/app';
import { createApiClient } from './index';
import { buildOpenApiDocument } from './generate';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const STORE = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const WORK_TYPE = '55555555-5555-4555-8555-555555555555';

/** Routes the client's requests into the real app (routing, auth hook, Zod schemas) instead of the network. */
const viaInject = (app: FastifyInstance) => async (request: Request) => {
  const url = new URL(request.url);
  const body = await request.text();
  const res = await app.inject({
    method: request.method as any, url: url.pathname + url.search,
    headers: Object.fromEntries(request.headers), ...(body ? { payload: body } : {}),
  });
  return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode, headers: res.headers as any });
};

describe('typed API client', () => {
  let db: MockDatabaseClient;
  let app: FastifyInstance;
  let token: string | undefined;

  beforeEach(async () => {
    db = createMockDatabase();
    db.storeUser.findUnique.mockResolvedValue({ storeId: STORE, userId: ADMIN, userType: UserType.ADMIN, joinedAt: new Date(), archivedAt: null } as any);
    // Stand-in for Cognito: the bearer token is the user id.
    app = buildApp({ db, resolveActor: async (request) => {
      const auth = request.headers.authorization;
      return auth?.startsWith('Bearer ') ? { userId: auth.slice(7) } : null;
    } });
    await app.ready();
    token = undefined;
  });
  afterEach(() => app.close());

  const client = () => createApiClient({ baseUrl: 'https://api.test', getIdToken: async () => token, fetch: viaInject(app) });

  it('calls a public route without a token', async () => {
    const { data, response } = await client().GET('/health');
    expect(response.status).toBe(200);
    expect(data?.status).toBe('ok');
  });

  it('sends no Authorization header when signed out, so protected routes are 401', async () => {
    const { error, response } = await client().GET('/stores');
    expect(response.status).toBe(401);
    expect(error).toMatchObject({ error: 'UNAUTHORIZED' });
  });

  it('attaches the ID token and fills path parameters and the body', async () => {
    token = ADMIN;
    db.store.findUnique.mockResolvedValue({ id: STORE } as any);
    db.workType.findUnique.mockResolvedValue(null);
    db.workType.create.mockResolvedValue({ id: WORK_TYPE, storeId: STORE, name: 'Cashier', description: null, displayOrder: 0, archived: false } as any);
    const { data, response } = await client().POST('/stores/{storeId}/work-types', {
      params: { path: { storeId: STORE } }, body: { name: 'Cashier' },
    });
    expect(response.status).toBe(201);
    expect(data).toMatchObject({ id: WORK_TYPE, name: 'Cashier' });
  });

  it('adds the extra headers from getHeaders to every request', async () => {
    const seen: string[] = [];
    const recording = async (request: Request) => { seen.push(request.headers.get('x-dev-user-id') ?? ''); return viaInject(app)(request); };
    await createApiClient({ baseUrl: 'https://api.test', getIdToken: async () => undefined,
      getHeaders: async () => ({ 'x-dev-user-id': 'alice@example.com' }), fetch: recording }).GET('/health');
    expect(seen).toEqual(['alice@example.com']);
  });

  it('rejects wrong paths and bodies at compile time', () => {
    const api = client();
    // @ts-expect-error not a route
    void api.GET('/no-such-route');
    // @ts-expect-error name must be a string
    void api.POST('/stores/{storeId}/work-types', { params: { path: { storeId: STORE } }, body: { name: 42 } });
  });

  it('matches the committed openapi.json (run "npm run openapi" if this fails)', async () => {
    const committed = JSON.parse(readFileSync(join(__dirname, 'openapi.json'), 'utf8'));
    expect(JSON.parse(JSON.stringify(await buildOpenApiDocument()))).toEqual(committed);
  });
});
