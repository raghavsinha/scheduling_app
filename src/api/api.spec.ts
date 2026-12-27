import { FastifyInstance } from 'fastify';
import { Prisma, ScheduleStatus, UserType } from '@prisma/client';
import { createMockDatabase, MockDatabaseClient } from '../test/database.mock';
import { buildApp } from './app';
import { adminOnly, devHeaderActor } from './auth';

const STORE = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const EMPLOYEE = '33333333-3333-4333-8333-333333333333';
const OUTSIDER = '44444444-4444-4444-8444-444444444444';
const WORK_TYPE = '55555555-5555-4555-8555-555555555555';
const now = new Date('2031-01-01T00:00:00.000Z');

const membership = (userId: string, userType: UserType) =>
  ({ storeId: STORE, userId, userType, joinedAt: now, archivedAt: null });
const schedule = (id: string, status: ScheduleStatus) =>
  ({ id, storeId: STORE, status, createdBy: ADMIN, publishedBy: null, publishedAt: null, createdAt: now, updatedAt: now, draftNote: null, weeks: [], revisions: [] });

describe('HTTP API', () => {
  let db: MockDatabaseClient;
  let app: FastifyInstance;
  const as = (userId: string) => ({ 'x-test-user': userId });

  beforeEach(async () => {
    db = createMockDatabase();
    db.$transaction.mockImplementation((async (cb: any) => cb(db)) as any);
    db.storeUser.findUnique.mockImplementation((async (args: any) => {
      const userId = args.where.storeId_userId.userId;
      if (userId === ADMIN) return membership(ADMIN, UserType.ADMIN);
      if (userId === EMPLOYEE) return membership(EMPLOYEE, UserType.EMPLOYEE);
      return null;
    }) as any);
    // Test identity: trust a header, no database lookup.
    app = buildApp({ db, resolveActor: async (request) => {
      const userId = request.headers['x-test-user'];
      return typeof userId === 'string' ? { userId } : null;
    } });
    await app.ready();
  });
  afterEach(() => app.close());

  describe('authentication and store access', () => {
    it('serves /health without an identity', async () => {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'ok' });
    });

    it('rejects requests without an identity with 401', async () => {
      const res = await app.inject({ method: 'GET', url: '/stores' });
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toBe('UNAUTHORIZED');
    });

    it('rejects non-members of a store with 403', async () => {
      const res = await app.inject({ method: 'GET', url: `/stores/${STORE}/work-types`, headers: as(OUTSIDER) });
      expect(res.statusCode).toBe(403);
      expect(db.workType.findMany).not.toHaveBeenCalled();
    });

    it('rejects employees on admin-only routes with 403', async () => {
      const res = await app.inject({ method: 'POST', url: `/stores/${STORE}/work-types`, headers: as(EMPLOYEE), payload: { name: 'Cashier' } });
      expect(res.statusCode).toBe(403);
      expect(db.workType.create).not.toHaveBeenCalled();
    });

    it('logs one line per request with the route, caller, store, status and the reason for a 4xx', async () => {
      const lines: any[] = [];
      const logged = buildApp({ db, logger: { level: 'info', stream: { write: (l: string) => lines.push(JSON.parse(l)) } },
        resolveActor: async (request) => ({ userId: request.headers['x-test-user'] as string }) });
      await logged.ready();
      await logged.inject({ method: 'POST', url: `/stores/${STORE}/work-types`, headers: as(EMPLOYEE), payload: { name: 'Cashier' } });
      await logged.close();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toEqual(expect.objectContaining({ level: 40, msg: 'POST /stores/:storeId/work-types 403',
        route: '/stores/:storeId/work-types', status: 403, userId: EMPLOYEE, storeId: STORE, role: UserType.EMPLOYEE, error: 'FORBIDDEN' }));
      expect(lines[0].detail).toEqual(expect.any(String));
    });

    it('logs which fields failed validation on a 400, without their values', async () => {
      const lines: any[] = [];
      const logged = buildApp({ db, logger: { level: 'info', stream: { write: (l: string) => lines.push(JSON.parse(l)) } },
        resolveActor: async (request) => ({ userId: request.headers['x-test-user'] as string }) });
      await logged.ready();
      await logged.inject({ method: 'POST', url: `/stores/${STORE}/work-types`, headers: as(ADMIN), payload: { name: 'secret-value-42', displayOrder: 'x' } });
      await logged.close();
      expect(lines.at(-1)).toEqual(expect.objectContaining({ status: 400, error: 'BAD_REQUEST', part: 'body',
        fields: [expect.objectContaining({ path: '/displayOrder', message: expect.any(String) })] }));
      expect(JSON.stringify(lines)).not.toContain('secret-value-42');
    });

    it('creates the store with the caller as owner', async () => {
      db.user.findUnique.mockResolvedValue({ id: OUTSIDER } as any);
      db.store.create.mockResolvedValue({ id: STORE, name: 'New', ownerUserId: OUTSIDER, createdAt: now, timeZone: 'UTC', coverApprovalRequired: false } as any);
      const res = await app.inject({ method: 'POST', url: '/stores', headers: as(OUTSIDER), payload: { name: 'New', ownerUserId: ADMIN } });
      expect(res.statusCode).toBe(201);
      expect(db.store.create).toHaveBeenCalledWith({ data: { name: 'New', ownerUserId: OUTSIDER } });
    });
  });

  describe('request validation and error mapping', () => {
    it('lets an admin create a work type (201)', async () => {
      db.store.findUnique.mockResolvedValue({ id: STORE } as any);
      db.workType.findUnique.mockResolvedValue(null);
      db.workType.create.mockResolvedValue({ id: WORK_TYPE, storeId: STORE, name: 'Cashier', description: null, displayOrder: 0, archived: false } as any);
      const res = await app.inject({ method: 'POST', url: `/stores/${STORE}/work-types`, headers: as(ADMIN), payload: { name: 'Cashier' } });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ id: WORK_TYPE, name: 'Cashier' });
    });

    it('returns 400 with details when the body has the wrong shape', async () => {
      const res = await app.inject({ method: 'POST', url: `/stores/${STORE}/work-types`, headers: as(ADMIN), payload: { name: 42 } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('BAD_REQUEST');
      expect(res.json().details.length).toBeGreaterThan(0);
    });

    it('returns 400 for a malformed id in the path', async () => {
      const res = await app.inject({ method: 'GET', url: `/stores/not-a-uuid/work-types`, headers: as(ADMIN) });
      expect(res.statusCode).toBe(400);
    });

    it('maps a handler ValidationError to 400', async () => {
      const res = await app.inject({ method: 'POST', url: `/stores/${STORE}/work-types`, headers: as(ADMIN), payload: { name: '   ' } });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'VALIDATION_ERROR', message: 'Work type name is required.' });
    });

    it('maps NotFoundError to 404', async () => {
      db.workType.findFirst.mockResolvedValue(null);
      const res = await app.inject({ method: 'GET', url: `/stores/${STORE}/work-types/${WORK_TYPE}`, headers: as(EMPLOYEE) });
      expect(res.statusCode).toBe(404);
    });

    it('maps ConflictError to 409', async () => {
      db.store.findUnique.mockResolvedValue({ id: STORE } as any);
      db.workType.findUnique.mockResolvedValue({ id: WORK_TYPE } as any);
      const res = await app.inject({ method: 'POST', url: `/stores/${STORE}/work-types`, headers: as(ADMIN), payload: { name: 'Cashier' } });
      expect(res.statusCode).toBe(409);
    });

    it('maps a database unique-constraint race (P2002) to 409', async () => {
      db.store.findUnique.mockResolvedValue({ id: STORE } as any);
      db.workType.findUnique.mockResolvedValue(null);
      db.workType.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }));
      const res = await app.inject({ method: 'POST', url: `/stores/${STORE}/work-types`, headers: as(ADMIN), payload: { name: 'Cashier' } });
      expect(res.statusCode).toBe(409);
    });

    it('hides unexpected errors behind a generic 500', async () => {
      db.workType.findMany.mockRejectedValue(new Error('connection string with password'));
      const res = await app.inject({ method: 'GET', url: `/stores/${STORE}/work-types`, headers: as(ADMIN) });
      expect(res.statusCode).toBe(500);
      expect(res.body).not.toContain('password');
    });

    it('answers unknown routes with a JSON 404', async () => {
      const res = await app.inject({ method: 'GET', url: '/nope', headers: as(ADMIN) });
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe('NOT_FOUND');
    });
  });

  describe('response contract', () => {
    it('refuses to register a route without a response schema', async () => {
      const fresh = buildApp({ db, resolveActor: async () => null });
      expect(() => fresh.get('/undocumented', async () => ({}))).toThrow(/no response schema/);
      await fresh.close();
    });

    it('turns a response that breaks its schema into a 500', async () => {
      // displayOrder must be an integer in the contract.
      db.workType.findFirst.mockResolvedValue({ id: WORK_TYPE, storeId: STORE, name: 'Cashier', description: null, displayOrder: 1.5, archived: false } as any);
      const res = await app.inject({ method: 'GET', url: `/stores/${STORE}/work-types/${WORK_TYPE}`, headers: as(ADMIN) });
      expect(res.statusCode).toBe(500);
      expect(res.json().error).toBe('INTERNAL_ERROR');
    });
  });

  describe('per-route rules', () => {
    it('returns the caller and their active memberships from /me', async () => {
      db.user.findUnique.mockResolvedValue({ id: EMPLOYEE, cognitoSub: 'sub', name: 'Emp', email: 'emp@example.com', phoneNumber: null, createdAt: now,
        storeMemberships: [{ ...membership(EMPLOYEE, UserType.EMPLOYEE), store: { id: STORE, name: 'Shop', ownerUserId: ADMIN, createdAt: now, timeZone: 'America/Chicago', coverApprovalRequired: true } }] } as any);
      const res = await app.inject({ method: 'GET', url: '/me', headers: as(EMPLOYEE) });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        user: { id: EMPLOYEE, name: 'Emp', email: 'emp@example.com', phoneNumber: null, createdAt: now.toISOString() },
        memberships: [{ store: { id: STORE, name: 'Shop', ownerUserId: ADMIN, createdAt: now.toISOString(), timeZone: 'America/Chicago', coverApprovalRequired: true }, userType: 'EMPLOYEE', joinedAt: now.toISOString() }],
      });
      // The Cognito sub is internal and must not leak.
      expect(res.body).not.toContain('cognitoSub');
      expect(db.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: EMPLOYEE } }));
    });

    it('adds members by email and rejects a body without a valid email', async () => {
      const bad = await app.inject({ method: 'POST', url: `/stores/${STORE}/members`, headers: as(ADMIN),
        payload: { userId: EMPLOYEE, userType: 'EMPLOYEE' } });
      expect(bad.statusCode).toBe(400);
      const badEmail = await app.inject({ method: 'POST', url: `/stores/${STORE}/members`, headers: as(ADMIN),
        payload: { email: 'not-an-email', userType: 'EMPLOYEE' } });
      expect(badEmail.statusCode).toBe(400);
      expect(db.user.upsert).not.toHaveBeenCalled();
    });

    it('hides draft schedules from employees', async () => {
      const DRAFT = '66666666-6666-4666-8666-666666666666';
      const PUBLISHED = '77777777-7777-4777-8777-777777777777';
      const all = [schedule(DRAFT, ScheduleStatus.DRAFT), schedule(PUBLISHED, ScheduleStatus.PUBLISHED)];
      db.schedule.findMany.mockImplementation((async (args: any) => all.filter(s => s.status === args.where.status)) as any);
      const list = await app.inject({ method: 'GET', url: `/stores/${STORE}/schedules`, headers: as(EMPLOYEE) });
      expect(list.json().map((s: any) => s.id)).toEqual([PUBLISHED]);

      db.schedule.findFirst.mockResolvedValue(schedule(DRAFT, ScheduleStatus.DRAFT) as any);
      const one = await app.inject({ method: 'GET', url: `/stores/${STORE}/schedules/${DRAFT}`, headers: as(EMPLOYEE) });
      expect(one.statusCode).toBe(404);
      const asAdmin = await app.inject({ method: 'GET', url: `/stores/${STORE}/schedules/${DRAFT}`, headers: as(ADMIN) });
      expect(asAdmin.statusCode).toBe(200);
    });

    it('gives admins the released view when they ask for it', async () => {
      db.schedule.findFirst.mockResolvedValue(schedule('66666666-6666-4666-8666-666666666666', ScheduleStatus.DRAFT) as any);
      const released = await app.inject({ method: 'GET', url: `/stores/${STORE}/schedules/66666666-6666-4666-8666-666666666666?released=true`, headers: as(ADMIN) });
      expect(released.statusCode).toBe(404); // a draft has nothing released
    });

    it("stops employees from touching someone else's availability", async () => {
      const PERIOD = '88888888-8888-4888-8888-888888888888';
      const res = await app.inject({ method: 'PUT', url: `/stores/${STORE}/availability-periods/${PERIOD}/submissions/${ADMIN}`,
        headers: as(EMPLOYEE), payload: { days: [] } });
      expect(res.statusCode).toBe(403);
    });

    it('limits an employee submission list to their own', async () => {
      const PERIOD = '88888888-8888-4888-8888-888888888888';
      db.availabilityPeriod.findFirst.mockResolvedValue({ id: PERIOD, storeId: STORE } as any);
      db.userAvailability.findMany.mockResolvedValue([]);
      await app.inject({ method: 'GET', url: `/stores/${STORE}/availability-periods/${PERIOD}/submissions`, headers: as(EMPLOYEE) });
      expect(db.userAvailability.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: EMPLOYEE }) }));
    });

    it('always uses the caller as the cover requester, ignoring the body', async () => {
      db.shiftAssignment.findFirst.mockResolvedValue({ id: 'a', userId: OUTSIDER,
        scheduleDay: { scheduleWeek: { schedule: { status: ScheduleStatus.PUBLISHED } } } } as any);
      db.coverRequest.findFirst.mockResolvedValue(null);
      const res = await app.inject({ method: 'POST', url: `/stores/${STORE}/cover-requests`, headers: as(EMPLOYEE),
        payload: { shiftAssignmentId: WORK_TYPE, requestType: 'COVER', requestingUserId: OUTSIDER } });
      // The shift belongs to OUTSIDER, and the requester is forced to be EMPLOYEE, so the handler refuses.
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe('Requester must own the source assignment.');
      expect(db.coverRequest.create).not.toHaveBeenCalled();
    });
  });

  describe('permission rule', () => {
    // Every change under /stores/:storeId is admin-only at the route, unless it is listed here.
    // Each listed route's handler (or route body) checks who may act: owner, self, recipient or requester.
    const MEMBER_CHANGES = [
      'PATCH /stores/:storeId', 'DELETE /stores/:storeId',
      'PUT /stores/:storeId/availability-periods/:availabilityPeriodId/submissions/:userId',
      'DELETE /stores/:storeId/availability-periods/:availabilityPeriodId/submissions/:userId',
      'POST /stores/:storeId/cover-requests/validate', 'POST /stores/:storeId/cover-requests',
      'POST /stores/:storeId/cover-requests/:coverRequestId/accept', 'POST /stores/:storeId/cover-requests/:coverRequestId/decline',
      'POST /stores/:storeId/cover-requests/:coverRequestId/open', 'POST /stores/:storeId/cover-requests/:coverRequestId/cancel',
      'POST /stores/:storeId/cover-requests/:coverRequestId/redirect',
      'POST /stores/:storeId/notifications/read-all', 'POST /stores/:storeId/notifications/:notificationId/read',
      'DELETE /stores/:storeId/notifications/:notificationId',
    ];
    it('guards every other store change with adminOnly', async () => {
      const unguarded: string[] = [];
      const fresh = buildApp({ db, resolveActor: async () => null });
      fresh.addHook('onRoute', (route) => {
        const methods = [route.method].flat().filter(m => m !== 'GET' && m !== 'HEAD');
        const guarded = [route.preHandler].flat().includes(adminOnly);
        for (const m of methods) if (route.url.startsWith('/stores/:storeId') && !guarded) unguarded.push(`${m} ${route.url}`);
      });
      await fresh.ready();
      await fresh.close();
      expect(unguarded.sort()).toEqual([...MEMBER_CHANGES].sort());
    });
  });
});

describe('dev header identity (local only)', () => {
  it('accepts a user ID or an email, and nothing else', async () => {
    const db = createMockDatabase();
    db.user.findUnique.mockResolvedValue({ id: 'u1' } as any);
    const resolve = devHeaderActor(db);
    const as = (value?: string) => resolve({ headers: value === undefined ? {} : { 'x-dev-user-id': value } } as any);
    await expect(as('22222222-2222-4222-8222-222222222222')).resolves.toEqual({ userId: 'u1' });
    await expect(as(' Alice@Example.com')).resolves.toEqual({ userId: 'u1' });
    expect(db.user.findUnique).toHaveBeenLastCalledWith({ where: { email: 'alice@example.com' }, select: { id: true } });
    db.user.findUnique.mockClear();
    await expect(as('alice')).resolves.toBeNull();
    await expect(as()).resolves.toBeNull();
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
});
