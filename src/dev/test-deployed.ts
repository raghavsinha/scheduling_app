/**
 * Smoke test of the deployed stack (reads cdk-outputs.json from `npm run deploy`):
 *   AWS_PROFILE=<profile> npx tsx src/dev/test-deployed.ts
 *
 * Creates a throwaway Cognito user (no email is sent), signs in for real tokens, and checks:
 * the gateway rejects missing tokens, the app rejects access tokens, first sign-in creates the
 * user in Neon, store routes work, a Cognito name change syncs, and the backup Lambda writes a
 * valid backup to S3. Deletes the Cognito user and its Neon rows afterwards. Never touches
 * other users' data.
 */
import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import {
  AdminCreateUserCommand, AdminDeleteUserCommand, AdminInitiateAuthCommand, AdminSetUserPasswordCommand,
  AdminUpdateUserAttributesCommand, CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPrismaClient } from '../database/prisma.client';
import { decodeBackup } from '../backup/backup';
import { readDeploySecrets } from '../../infra/secrets';

const outputs = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).SchedulingApp as Record<string, string>;
const region = 'us-east-1';
const cognito = new CognitoIdentityProviderClient({ region });
const RUN = Date.now().toString(36);
const email = `smoke-${RUN}@example.com`;
const password = `Smoke-${RUN}-${Math.random().toString(36).slice(2)}9a`;
let neon: ReturnType<typeof createPrismaClient> | undefined;
let cognitoUserCreated = false;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function call(label: string, expected: number, method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${outputs.ApiUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  assert(res.status === expected, `${label}: expected ${expected}, got ${res.status} ${text}`);
  console.log(`  ${expected} ${label}`);
  return text ? JSON.parse(text) : null;
}

async function signIn() {
  const result = await cognito.send(new AdminInitiateAuthCommand({ UserPoolId: outputs.UserPoolId, ClientId: outputs.UserPoolClientId,
    AuthFlow: 'ADMIN_USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: password } }));
  const tokens = result.AuthenticationResult;
  assert(tokens?.IdToken && tokens.AccessToken, `Sign-in did not return tokens (challenge: ${result.ChallengeName}).`);
  return { id: tokens.IdToken, access: tokens.AccessToken };
}

async function main() {
  // The direct URL comes from SSM, like the deploy's (an admin profile or CI's deploy role can read it).
  neon = createPrismaClient((await readDeploySecrets()).directUrl, 1);
  console.log(`API: ${outputs.ApiUrl}`);
  console.log('Web app');
  const home = await fetch(outputs.WebUrl);
  assert(home.ok && (await home.text()).includes('<div id="root">'), `Web app should serve index.html at ${outputs.WebUrl} (got ${home.status}).`);
  const deepLink = await fetch(`${outputs.WebUrl}/stores/some-store/shifts`);
  assert(deepLink.ok && (await deepLink.text()).includes('<div id="root">'), 'Deep links should serve index.html (the app routes in the browser).');
  const webConfig = await (await fetch(`${outputs.WebUrl}/config.json`)).json() as { apiUrl?: string; auth?: { userPoolClientId?: string } };
  assert(webConfig.apiUrl === outputs.ApiUrl && webConfig.auth?.userPoolClientId === outputs.UserPoolClientId, 'config.json should point at this stack.');
  const preflight = await fetch(`${outputs.ApiUrl}/me`, { method: 'OPTIONS', headers: { origin: outputs.WebUrl, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
  assert(preflight.ok, `The CORS preflight should succeed, got ${preflight.status} (an ANY route sends it to the JWT authorizer).`);
  assert(preflight.headers.get('access-control-allow-origin') === outputs.WebUrl, 'The API should allow the web app origin (CORS).');
  console.log(`  ok  ${outputs.WebUrl} serves the app, deep links, config.json and passes CORS`);

  console.log('Gateway');
  await call('health is public', 200, 'GET', '/health');
  const noToken = await call('no token: rejected by the JWT authorizer', 401, 'GET', '/me');
  assert(noToken?.message === 'Unauthorized', 'The 401 should come from API Gateway, before Lambda runs.');
  await call('garbage token: rejected by the JWT authorizer', 401, 'GET', '/me', 'not-a-jwt');

  console.log('Cognito');
  await cognito.send(new AdminCreateUserCommand({ UserPoolId: outputs.UserPoolId, Username: email, MessageAction: 'SUPPRESS',
    UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }, { Name: 'name', Value: 'Smoke Test' }] }));
  cognitoUserCreated = true;
  await cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: outputs.UserPoolId, Username: email, Password: password, Permanent: true }));
  let tokens = await signIn();
  console.log('  ok  throwaway user signed in, real ID and access tokens issued');

  console.log('API with real tokens');
  await call('access token: refused by the app (ID tokens only)', 401, 'GET', '/me', tokens.access);
  const me = await call('first sign-in creates the user in Neon', 200, 'GET', '/me', tokens.id);
  assert(me.user.email === email && me.user.name === 'Smoke Test' && me.memberships.length === 0, 'New user should have no stores.');
  const store = await call('create a store', 201, 'POST', '/stores', tokens.id, { name: `Smoke ${RUN}` });
  await call('owner can open it', 200, 'GET', `/stores/${store.id}`, tokens.id);
  await call('and list its members', 200, 'GET', `/stores/${store.id}/members`, tokens.id);
  await call('bad body is a 400', 400, 'POST', '/stores', tokens.id, { nope: 1 });

  console.log('Your name');
  const renamed = await call('the person changes their own name in the app', 200, 'PATCH', '/me', tokens.id, { name: 'Smoke Renamed' });
  assert(renamed.user.name === 'Smoke Renamed', 'PATCH /me should save the name in Neon.');
  // The app owns the name after first sign-in: a different name in a fresh ID token must not undo it.
  await cognito.send(new AdminUpdateUserAttributesCommand({ UserPoolId: outputs.UserPoolId, Username: email,
    UserAttributes: [{ Name: 'name', Value: 'Smoke From Cognito' }] }));
  tokens = await signIn();
  const kept = await call("a new token's name doesn't overwrite it", 200, 'GET', '/me', tokens.id);
  assert(kept.user.name === 'Smoke Renamed', 'The name changed in the app should stay.');
  await call('owner deletes the store', 204, 'DELETE', `/stores/${store.id}`, tokens.id);

  console.log('Backup');
  const invoke = await new LambdaClient({ region }).send(new InvokeCommand({ FunctionName: outputs.BackupFunctionName }));
  const payload = JSON.parse(Buffer.from(invoke.Payload!).toString());
  assert(!invoke.FunctionError, `Backup Lambda failed: ${JSON.stringify(payload)}`);
  const object = await new S3Client({ region }).send(new GetObjectCommand({ Bucket: payload.bucket, Key: payload.key }));
  const backup = decodeBackup(Buffer.from(await object.Body!.transformToByteArray()));
  // Expected sizes come from the repo, so a new migration doesn't break this test.
  const migrationCount = readdirSync('prisma/migrations', { withFileTypes: true }).filter((e) => e.isDirectory()).length;
  const tableCount = (readFileSync('prisma/schema.prisma', 'utf8').match(/^model /gm) ?? []).length;
  assert(
    backup.migrations.length === migrationCount && Object.keys(backup.tables).length === tableCount,
    `Backup should have ${migrationCount} migrations and ${tableCount} tables (got ${backup.migrations.length} and ${Object.keys(backup.tables).length}).`,
  );
  console.log(`  ok  backup written to s3://${payload.bucket}/${payload.key} (${payload.bytes} bytes, ${payload.rows} rows) and decodes`);

  console.log('\nDeployed stack OK.');
}

async function cleanup() {
  if (cognitoUserCreated) await cognito.send(new AdminDeleteUserCommand({ UserPoolId: outputs.UserPoolId, Username: email }));
  if (!neon) return;
  const user = await neon.user.findUnique({ where: { email } });
  if (user) {
    const stores = await neon.store.findMany({ where: { ownerUserId: user.id }, select: { id: true } });
    await neon.storeUser.deleteMany({ where: { OR: [{ userId: user.id }, { storeId: { in: stores.map(s => s.id) } }] } });
    await neon.store.deleteMany({ where: { id: { in: stores.map(s => s.id) } } });
    await neon.user.delete({ where: { id: user.id } });
  }
  console.log('Cleaned up the throwaway Cognito user and its Neon rows.');
}

main()
  .catch(error => { console.error('\nFAIL:', error.message ?? error); process.exitCode = 1; })
  .finally(async () => {
    try { await cleanup(); } catch (error) { console.error('Cleanup failed:', error); process.exitCode = 1; }
    await neon?.$disconnect();
  });
