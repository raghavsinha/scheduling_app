/**
 * Deploy-time secrets live in SSM Parameter Store as SecureStrings (free, KMS-encrypted,
 * IAM-controlled). AWS is the source of truth: local deploys and CI both read from here, and
 * nothing is stored in GitHub. Values are pushed from the local .env by an admin:
 *
 *   npm run secrets:push      (reads NEON_DATABASE_URL, NEON_DIRECT_URL, ALERT_EMAIL from .env)
 *
 * No CDK imports here: src/dev/test-deployed.ts uses this file too.
 */
import { GetParametersCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

export const PARAMETERS = {
  /** Neon pooled URL. Also read by the Lambdas at cold start. */
  pooledUrl: '/scheduling-app/database-url',
  /** Neon direct URL, for migrations and the smoke test's cleanup. */
  directUrl: '/scheduling-app/direct-database-url',
  /** Where backup-failure alarms are emailed. */
  alertEmail: '/scheduling-app/alert-email',
} as const;

export interface DeploySecrets { pooledUrl: string; directUrl: string; alertEmail: string }

const region = () => process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'us-east-1';

export function validateSecrets(secrets: Partial<DeploySecrets>): DeploySecrets {
  const { pooledUrl, directUrl, alertEmail } = secrets;
  if (!pooledUrl || !directUrl || !alertEmail) throw new Error('Pooled URL, direct URL and alert email are all required.');
  if (!new URL(pooledUrl).hostname.includes('-pooler')) throw new Error('The pooled URL should be Neon\'s pooled endpoint (host contains "-pooler").');
  if (new URL(directUrl).hostname.includes('-pooler')) throw new Error('The direct URL should be Neon\'s direct endpoint (no "-pooler").');
  if (!/^[^@\s]+@[^@\s]+$/.test(alertEmail)) throw new Error('The alert email is not an email address.');
  return { pooledUrl, directUrl, alertEmail };
}

/** In GitHub Actions, hides the values (and the database hostnames) from the public logs. */
export function maskInCi(secrets: DeploySecrets): void {
  if (!process.env.GITHUB_ACTIONS) return;
  const values = [secrets.pooledUrl, secrets.directUrl, secrets.alertEmail,
    new URL(secrets.pooledUrl).hostname, new URL(secrets.directUrl).hostname];
  for (const value of values) console.log(`::add-mask::${value}`);
}

export async function readDeploySecrets(ssm = new SSMClient({ region: region() })): Promise<DeploySecrets> {
  const names = Object.values(PARAMETERS);
  const result = await ssm.send(new GetParametersCommand({ Names: names, WithDecryption: true }));
  if (result.InvalidParameters?.length) {
    throw new Error(`Missing SSM parameters: ${result.InvalidParameters.join(', ')}. Run "npm run secrets:push" with an admin profile.`);
  }
  const value = (name: string) => result.Parameters?.find(p => p.Name === name)?.Value;
  const secrets = validateSecrets({
    pooledUrl: value(PARAMETERS.pooledUrl), directUrl: value(PARAMETERS.directUrl), alertEmail: value(PARAMETERS.alertEmail),
  });
  maskInCi(secrets);
  return secrets;
}

/** Writes the .env values to SSM, touching only parameters whose value changed. */
async function push() {
  await import('dotenv/config');
  const secrets = validateSecrets({
    pooledUrl: process.env.NEON_DATABASE_URL, directUrl: process.env.NEON_DIRECT_URL, alertEmail: process.env.ALERT_EMAIL,
  });
  const ssm = new SSMClient({ region: region() });
  const current = await ssm.send(new GetParametersCommand({ Names: Object.values(PARAMETERS), WithDecryption: true }));
  for (const [key, name] of Object.entries(PARAMETERS) as Array<[keyof DeploySecrets, string]>) {
    const existing = current.Parameters?.find(p => p.Name === name)?.Value;
    if (existing === secrets[key]) { console.log(`unchanged  ${name}`); continue; }
    await ssm.send(new PutParameterCommand({ Name: name, Value: secrets[key], Type: 'SecureString', Overwrite: true,
      Description: 'Scheduling app deploy secret (pushed by npm run secrets:push)' }));
    console.log(`${existing === undefined ? 'created   ' : 'updated   '} ${name}`);
  }
}

if (require.main === module) {
  push().catch((error) => { console.error(error.message ?? error); process.exitCode = 1; });
}
