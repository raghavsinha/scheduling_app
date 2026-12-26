import { FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { createMockDatabase, MockDatabaseClient } from '../test/database.mock';
import { ConflictError } from '../common/errors/conflict.error';
import { apiGatewayClaims, CognitoClaims, cognitoActor } from './cognito';

const SUB = 'cognito-sub-1';
const warn = jest.fn();
const request = { log: { warn } } as unknown as FastifyRequest;
const row = (id: string, email = 'bob@example.com', name = 'Bob', phoneNumber: string | null = null) => ({ id, email, name, phoneNumber }) as any;
const p2002 = () => new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });

describe('cognitoActor', () => {
  let db: MockDatabaseClient;
  // ID-token claims unless a test says otherwise.
  const resolve = (claims: CognitoClaims | undefined) =>
    cognitoActor(db, () => claims && { token_use: 'id', ...claims })(request);

  beforeEach(() => { db = createMockDatabase(); warn.mockReset(); });

  it('rejects requests without claims or without a sub', async () => {
    expect(await resolve(undefined)).toBeNull();
    expect(await resolve({ email: 'a@example.com', email_verified: 'true' })).toBeNull();
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects access tokens, which carry no profile', async () => {
    expect(await resolve({ sub: SUB, token_use: 'access' })).toBeNull();
    expect(await cognitoActor(db, () => ({ sub: SUB }))(request)).toBeNull();
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });

  it('maps a known sub to its user without writing when the profile matches', async () => {
    db.user.findUnique.mockResolvedValue(row('user-1'));
    expect(await resolve({ sub: SUB, email: 'Bob@example.com', email_verified: 'true', name: 'Bob' })).toEqual({ userId: 'user-1' });
    expect(db.user.findUnique).toHaveBeenCalledWith({ where: { cognitoSub: SUB }, select: { id: true, email: true, name: true, phoneNumber: true } });
    expect(db.user.updateMany).not.toHaveBeenCalled();
    expect(db.user.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('syncs a changed name and verified email from Cognito', async () => {
    db.user.findUnique.mockResolvedValue(row('user-1'));
    await resolve({ sub: SUB, email: 'Robert@Example.com', email_verified: 'true', name: 'Robert M' });
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { email: 'robert@example.com', name: 'Robert M' } });
  });

  it('syncs a changed phone number, and leaves it alone when the token has none', async () => {
    db.user.findUnique.mockResolvedValue(row('user-1', 'bob@example.com', 'Bob', '+15550100'));
    await resolve({ sub: SUB, email: 'bob@example.com', email_verified: 'true', name: 'Bob', phone_number: '+15550199' });
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { phoneNumber: '+15550199' } });
    db.user.update.mockClear();
    await resolve({ sub: SUB, email: 'bob@example.com', email_verified: 'true', name: 'Bob' });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('syncs the name but not an unverified email, and keeps the name when the token has none', async () => {
    db.user.findUnique.mockResolvedValue(row('user-1'));
    await resolve({ sub: SUB, email: 'pending@example.com', email_verified: 'false', given_name: 'Rob' });
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'user-1' }, data: { name: 'Rob' } });
    db.user.update.mockClear();
    await resolve({ sub: SUB, email: 'pending@example.com', email_verified: 'false' });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('keeps the old email, still syncs the name, when the new email belongs to another row', async () => {
    db.user.findUnique.mockResolvedValue(row('user-1'));
    db.user.update.mockRejectedValueOnce(p2002()).mockResolvedValueOnce({} as any);
    expect(await resolve({ sub: SUB, email: 'carol@example.com', email_verified: 'true', name: 'Robert' })).toEqual({ userId: 'user-1' });
    expect(db.user.update).toHaveBeenLastCalledWith({ where: { id: 'user-1' }, data: { name: 'Robert' } });
    expect(warn).toHaveBeenCalled();
  });

  it('never links or creates on an unverified or missing email', async () => {
    db.user.findUnique.mockResolvedValue(null);
    for (const email_verified of [undefined, false, 'false']) {
      expect(await resolve({ sub: SUB, email: 'bob@example.com', email_verified })).toBeNull();
    }
    expect(await resolve({ sub: SUB, email_verified: 'true' })).toBeNull();
    expect(db.user.updateMany).not.toHaveBeenCalled();
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it('links an invited row by lowercased verified email on first sign-in', async () => {
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(row('invited', 'bob@example.com', 'Name the admin typed'));
    db.user.updateMany.mockResolvedValue({ count: 1 });
    expect(await resolve({ sub: SUB, email: ' Bob@Example.com', email_verified: 'true', name: 'Bob Martinez' })).toEqual({ userId: 'invited' });
    expect(db.user.updateMany).toHaveBeenCalledWith({ where: { email: 'bob@example.com', cognitoSub: null }, data: { cognitoSub: SUB } });
    expect(db.user.create).not.toHaveBeenCalled();
    // Cognito's name replaces the one the admin typed.
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'invited' }, data: { name: 'Bob Martinez' } });
  });

  it('creates a new user when nobody has the email, naming them from the claims', async () => {
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(row('new', 'owner@example.com', 'Ada Lovelace'));
    db.user.updateMany.mockResolvedValue({ count: 0 });
    expect(await resolve({ sub: SUB, email: 'Owner@Example.com', email_verified: true, given_name: 'Ada', family_name: 'Lovelace' }))
      .toEqual({ userId: 'new' });
    expect(db.user.create).toHaveBeenCalledWith({ data: { cognitoSub: SUB, email: 'owner@example.com', name: 'Ada Lovelace' } });

    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(row('new2', 'x.y@example.com', 'x.y'));
    await resolve({ sub: 'other', email: 'x.y@example.com', email_verified: 'true' });
    expect(db.user.create).toHaveBeenLastCalledWith({ data: { cognitoSub: 'other', email: 'x.y@example.com', name: 'x.y' } });
  });

  it('survives a parallel first sign-in from the same person', async () => {
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(row('won-elsewhere', 'a@example.com', 'a'));
    db.user.updateMany.mockResolvedValue({ count: 0 });
    db.user.create.mockRejectedValue(p2002());
    expect(await resolve({ sub: SUB, email: 'a@example.com', email_verified: 'true' })).toEqual({ userId: 'won-elsewhere' });
  });

  it('refuses an email that already belongs to a different Cognito account', async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.updateMany.mockResolvedValue({ count: 0 });
    db.user.create.mockRejectedValue(p2002());
    await expect(resolve({ sub: SUB, email: 'taken@example.com', email_verified: 'true' })).rejects.toBeInstanceOf(ConflictError);
  });

  it('rethrows unexpected database errors', async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.updateMany.mockRejectedValue(new Error('connection lost'));
    await expect(resolve({ sub: SUB, email: 'a@example.com', email_verified: 'true' })).rejects.toThrow('connection lost');
  });
});

describe('apiGatewayClaims', () => {
  it('reads the authorizer claims from the Lambda event, and nothing else', () => {
    const claims = { sub: SUB };
    const lambda = { awsLambda: { event: { requestContext: { authorizer: { jwt: { claims } } } } } } as unknown as FastifyRequest;
    expect(apiGatewayClaims(lambda)).toBe(claims);
    // Outside Lambda (or forged headers) there are no claims.
    const local = { headers: { 'x-apigateway-event': '{}' } } as unknown as FastifyRequest;
    expect(apiGatewayClaims(local)).toBeUndefined();
  });
});
