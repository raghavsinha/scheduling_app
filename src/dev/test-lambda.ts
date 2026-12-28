/**
 * End-to-end test of the Lambda entry point against the real database, using API Gateway
 * HTTP API (payload 2.0) events shaped like the ones a Cognito JWT authorizer produces.
 * No AWS account needed. Needs the seed:
 *   npx tsx src/dev/test-lambda.ts
 *
 * Covers: no/forged identity, first sign-in linking a seeded row, a brand-new sign-up,
 * an admin invite followed by the invitee's first sign-in, an email takeover attempt,
 * unverified emails, access tokens, profile sync (name, verified email, email clash), a parallel
 * first sign-in, and path/query/body passing through the adapter.
 * Restores the seed rows and deletes everything it creates.
 */
import 'dotenv/config';
import { prisma } from '../database/prisma.client';
import { DEV_USER_HEADER } from '../api/auth';
import { closeLambdaApp, handler } from '../api/lambda';

const RUN = Date.now().toString(36);
let requestNo = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type Claims = Record<string, string>;
const claims = (sub: string, email: string, verified = true): Claims =>
  ({ sub, email, email_verified: String(verified), token_use: 'id' });
/** An ID token for an already-linked user, with no profile claims. */
const idToken = (sub: string): Claims => ({ sub, token_use: 'id' });

async function call(label: string, expected: number, method: string, path: string, who: Claims | null,
  options: { body?: unknown; headers?: Record<string, string> } = {}): Promise<any> {
  const [rawPath, rawQueryString = ''] = path.split('?');
  const event = {
    version: '2.0', routeKey: '$default', rawPath, rawQueryString,
    headers: { ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}), ...options.headers },
    requestContext: {
      http: { method, path: rawPath, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test-lambda' },
      requestId: `req-${RUN}-${++requestNo}`, stage: '$default', routeKey: '$default',
      ...(who ? { authorizer: { jwt: { claims: who, scopes: null } } } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    isBase64Encoded: false,
  };
  const res = await handler(event, {} as any);
  const parsed = res.body ? JSON.parse(res.body) : null;
  assert(res.statusCode === expected, `${label}: expected ${expected}, got ${res.statusCode} ${res.body}`);
  console.log(`  ${expected} ${label}`);
  return parsed;
}

const subs = { bob: `bob-${RUN}`, alice: `alice-${RUN}`, newcomer: `new-${RUN}`, invitee: `inv-${RUN}`, thief: `thief-${RUN}`, racer: `race-${RUN}` };
const emails = { newcomer: `newcomer-${RUN}@example.test`, invitee: `invitee-${RUN}@example.test`, racer: `racer-${RUN}@example.test` };
let seedRows: Array<{ id: string; cognitoSub: string | null; email: string; name: string }> = [];
const createdStoreIds: string[] = [];

async function main() {
  const seed = await prisma.user.findMany({ where: { email: { in: ['alice@example.com', 'bob@example.com'] } } });
  const alice = seed.find(u => u.email === 'alice@example.com'), bob = seed.find(u => u.email === 'bob@example.com');
  assert(alice && bob, 'Seed users missing. Run npm run db:seed.');
  seedRows = seed.map(u => ({ id: u.id, cognitoSub: u.cognitoSub, email: u.email, name: u.name }));
  // Start each seeded person unlinked, as after a fresh seed.
  await prisma.user.updateMany({ where: { id: { in: [alice.id, bob.id] } }, data: { cognitoSub: null } });

  console.log('Identity');
  await call('health is public', 200, 'GET', '/health', null);
  await call('no authorizer claims: 401', 401, 'GET', '/me', null);
  await call('dev header is ignored in Lambda', 401, 'GET', '/me', null, { headers: { [DEV_USER_HEADER]: alice.id } });
  await call('forged API Gateway event header is ignored', 401, 'GET', '/me', null,
    { headers: { 'x-apigateway-event': encodeURIComponent(JSON.stringify({ requestContext: { authorizer: { jwt: { claims: claims(subs.bob, 'bob@example.com') } } } })) } });
  await call('access tokens are refused', 401, 'GET', '/me', { ...claims(subs.bob, 'bob@example.com'), token_use: 'access' });
  await call('unverified email cannot link the seeded row', 401, 'GET', '/me', claims(subs.bob, 'bob@example.com', false));

  console.log('First sign-in links the seeded row');
  const bobMe = await call('bob signs in for the first time', 200, 'GET', '/me', claims(subs.bob, 'Bob@Example.com'));
  assert(bobMe.user.id === bob.id, 'First sign-in should link to the seeded Bob row.');
  const shop = bobMe.memberships.find((m: any) => m.store.name === 'Sample Tea Shop')?.store;
  assert(shop, 'Bob should see Sample Tea Shop.');
  const again = await call('bob again, by sub only', 200, 'GET', '/me', idToken(subs.bob));
  assert(again.user.id === bob.id && again.user.name === 'Bob Martinez', 'Later requests resolve by sub; no name claim keeps the name.');
  await call('another account claiming bob\'s email is refused', 409, 'GET', '/me', claims(subs.thief, 'bob@example.com'));

  console.log('Profile sync from Cognito');
  const renamed = await call('a different name in the token is ignored once linked', 200, 'GET', '/me', { ...claims(subs.bob, 'bob@example.com'), name: 'Robert Martinez' });
  assert(renamed.user.name === 'Bob Martinez', 'The app owns the name after first sign-in.');
  const own = await call('bob changes his own name in the app', 200, 'PATCH', '/me', idToken(subs.bob), { body: { name: 'Robert Martinez' } });
  assert(own.user.name === 'Robert Martinez', 'Saved.');
  const stale = await call('an old token name does not undo it', 200, 'GET', '/me', { ...claims(subs.bob, 'bob@example.com'), name: 'Bob Martinez' });
  assert(stale.user.name === 'Robert Martinez', 'Still the app name.');
  const pending = await call('an unverified new email is not synced', 200, 'GET', '/me', claims(subs.bob, `bob-new-${RUN}@example.test`, false));
  assert(pending.user.email === 'bob@example.com', 'Unverified email must not sync.');
  const moved = await call('a verified new email is synced', 200, 'GET', '/me', claims(subs.bob, `Bob-New-${RUN}@Example.test`));
  assert(moved.user.email === `bob-new-${RUN}@example.test`, 'Verified email should sync, lowercased.');
  const clash = await call("an email owned by another row is not taken over", 200, 'GET', '/me', { ...claims(subs.bob, 'carol@example.com'), name: 'Rob' });
  assert(clash.user.email === `bob-new-${RUN}@example.test` && clash.user.name === 'Robert Martinez', 'Email kept, name untouched.');
  const roster = await call('the roster shows the synced profile', 200, 'GET', `/stores/${shop.id}/members/${bob.id}`, idToken(subs.bob));
  assert(roster.user.name === 'Robert Martinez', 'Other views read the same row.');

  console.log('Adapter passes path, query and body');
  const wts = await call('store-scoped route with query string', 200, 'GET', `/stores/${shop.id}/work-types?includeArchived=true`, idToken(subs.bob));
  assert(Array.isArray(wts) && wts.some((w: any) => w.name === 'Teamaker'), 'Work types should come back.');
  await call('employee refused on admin route', 403, 'GET', `/stores/${shop.id}/weekly-templates`, idToken(subs.bob));
  await call('bad body is a 400', 400, 'POST', '/stores', idToken(subs.bob), { body: { nope: true } });

  console.log('Brand-new sign-up');
  const fresh = await call('newcomer signs in', 200, 'GET', '/me', { ...claims(subs.newcomer, emails.newcomer), given_name: 'New', family_name: 'Comer' });
  assert(fresh.user.name === 'New Comer' && fresh.memberships.length === 0, 'Newcomer should be created with no stores.');
  const store = await call('newcomer creates a store', 201, 'POST', '/stores', idToken(subs.newcomer), { body: { name: `Lambda ${RUN}` } });
  createdStoreIds.push(store.id);
  const withStore = await call('newcomer now owns and administers it', 200, 'GET', '/me', idToken(subs.newcomer));
  assert(withStore.memberships.length === 1 && withStore.memberships[0].userType === 'ADMIN', 'Owner should be the first admin.');

  console.log('Invite, then first sign-in');
  await call('alice signs in (links seeded row)', 200, 'GET', '/me', claims(subs.alice, 'alice@example.com'));
  const invited = await call('alice invites a new hire by email', 201, 'POST', `/stores/${shop.id}/members`, idToken(subs.alice),
    { body: { email: emails.invitee.toUpperCase(), name: 'New Hire', userType: 'EMPLOYEE' } });
  const invite = await prisma.notification.findFirst({ where: { recipientUserId: invited.userId, storeId: shop.id, type: 'MEMBER_ADDED' } });
  assert(invite?.title === "You're invited to Sample Tea Shop", 'The invite should be a notification (and so an email).');
  assert(invited.signedUp === false, 'Not signed up until they create their account.');
  await call('resending straight away is refused', 409, 'POST', `/stores/${shop.id}/members/${invited.userId}/invite`, idToken(subs.alice));
  const inviteeMe = await call('the new hire signs in for the first time', 200, 'GET', '/me',
    { ...claims(subs.invitee, emails.invitee), name: 'Nadia Hire' });
  assert(inviteeMe.user.id === invited.userId, 'Sign-in should link to the invited row.');
  assert(inviteeMe.user.name === 'Nadia Hire', "Cognito's name should replace the one the admin typed.");
  assert(inviteeMe.memberships.some((m: any) => m.store.id === shop.id && m.userType === 'EMPLOYEE'), 'Invitee should already be a member.');
  const joined = await call('the roster now shows them signed up', 200, 'GET', `/stores/${shop.id}/members/${invited.userId}`, idToken(subs.alice));
  assert(joined.signedUp === true, 'Signed up after first sign-in.');
  await call('no invite to resend once they joined', 409, 'POST', `/stores/${shop.id}/members/${invited.userId}/invite`, idToken(subs.alice));
  await call('employees cannot resend invites', 403, 'POST', `/stores/${shop.id}/members/${invited.userId}/invite`, idToken(subs.bob));

  console.log('Parallel first sign-in');
  const results = await Promise.all(Array.from({ length: 6 }, () => call('racer, concurrent first request', 200, 'GET', '/me', claims(subs.racer, emails.racer))));
  assert(new Set(results.map(r => r.user.id)).size === 1, 'All concurrent first requests should resolve to one user.');
  assert(await prisma.user.count({ where: { email: emails.racer } }) === 1, 'Exactly one row for the racer.');

  console.log('\nLambda entry point OK.');
}

async function cleanup() {
  // Seed rows first, so a failure below can't leave Bob renamed or the seed people linked to test subs.
  for (const { id, cognitoSub, email, name } of seedRows) await prisma.user.update({ where: { id }, data: { cognitoSub, email, name } });
  for (const storeId of createdStoreIds) {
    await prisma.notification.deleteMany({ where: { storeId } });
    await prisma.storeUser.deleteMany({ where: { storeId } });
    await prisma.store.delete({ where: { id: storeId } });
  }
  const temp = await prisma.user.findMany({ where: { email: { in: Object.values(emails) } }, select: { id: true } });
  const tempIds = temp.map(u => u.id);
  await prisma.notification.deleteMany({ where: { recipientUserId: { in: tempIds } } }); // the invite
  await prisma.storeUserWorkType.deleteMany({ where: { userId: { in: tempIds } } });
  await prisma.storeUser.deleteMany({ where: { userId: { in: tempIds } } });
  await prisma.user.deleteMany({ where: { id: { in: tempIds } } });
  console.log('Cleaned up and restored seed rows.');
}

main()
  .catch(error => { console.error('\nFAIL:', error.message ?? error); process.exitCode = 1; })
  .finally(async () => {
    try { await cleanup(); } catch (error) { console.error('Cleanup failed:', error); process.exitCode = 1; }
    await closeLambdaApp();
    await prisma.$disconnect();
  });
