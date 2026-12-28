/**
 * Deploy-time secrets live in SSM Parameter Store as SecureStrings (free, KMS-encrypted,
 * IAM-controlled). AWS is the source of truth: local deploys and CI both read from here, and
 * nothing is stored in GitHub. Values are pushed from the local .env by an admin:
 *
 *   npm run secrets:push      (reads NEON_DATABASE_URL, NEON_DIRECT_URL, ALERT_EMAIL from .env,
 *                              and the optional WEB_DOMAIN, WEB_CERTIFICATE_ARN, EMAIL_FROM)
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

/**
 * Optional deploy settings. Not secret, but kept here rather than in the public repo. Each one
 * missing means today's behaviour: the CloudFront address only, and alerts sent from ALERT_EMAIL.
 */
export const OPTIONAL_PARAMETERS = {
  /** The site's own address, e.g. app.example.com. Needs webCertificateArn too. */
  webDomain: '/scheduling-app/web-domain',
  /** An ISSUED ACM certificate in us-east-1 covering webDomain (CloudFront only takes us-east-1). */
  webCertificateArn: '/scheduling-app/web-certificate-arn',
  /** Sender of alert emails, "Name <address>" or an address, on a domain SES has verified. */
  emailFrom: '/scheduling-app/email-from',
} as const;

export interface DeploySettings { webDomain?: string; webCertificateArn?: string; emailFrom?: string }
export interface DeploySecrets extends DeploySettings { pooledUrl: string; directUrl: string; alertEmail: string }

const region = () => process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'us-east-1';

export function validateSecrets(secrets: Partial<DeploySecrets>): DeploySecrets {
  const { pooledUrl, directUrl, alertEmail } = secrets;
  if (!pooledUrl || !directUrl || !alertEmail) throw new Error('Pooled URL, direct URL and alert email are all required.');
  if (!new URL(pooledUrl).hostname.includes('-pooler')) throw new Error('The pooled URL should be Neon\'s pooled endpoint (host contains "-pooler").');
  if (new URL(directUrl).hostname.includes('-pooler')) throw new Error('The direct URL should be Neon\'s direct endpoint (no "-pooler").');
  if (!/^[^@\s]+@[^@\s]+$/.test(alertEmail)) throw new Error('The alert email is not an email address.');
  return { pooledUrl, directUrl, alertEmail, ...validateSettings(secrets) };
}

export function validateSettings({ webDomain, webCertificateArn, emailFrom }: DeploySettings): DeploySettings {
  if (!webDomain !== !webCertificateArn) throw new Error('Set both WEB_DOMAIN and WEB_CERTIFICATE_ARN, or neither.');
  if (webDomain && !/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(webDomain)) throw new Error('WEB_DOMAIN should be a host name like app.example.com (no https://).');
  if (webCertificateArn && !/^arn:aws:acm:us-east-1:\d{12}:certificate\/[\w-]+$/.test(webCertificateArn)) throw new Error('WEB_CERTIFICATE_ARN should be an ACM certificate in us-east-1.');
  if (emailFrom && !/^([^<>@]+<[^@\s<>]+@[^@\s<>]+>|[^@\s<>]+@[^@\s<>]+)$/.test(emailFrom.trim())) throw new Error('EMAIL_FROM should be "Name <address>" or an address.');
  return { ...(webDomain ? { webDomain, webCertificateArn } : {}), ...(emailFrom ? { emailFrom: emailFrom.trim() } : {}) };
}

/** In GitHub Actions, hides the values (and the database hostnames) from the public logs. */
export function maskInCi(secrets: DeploySecrets): void {
  if (!process.env.GITHUB_ACTIONS) return;
  const values = [secrets.pooledUrl, secrets.directUrl, secrets.alertEmail,
    new URL(secrets.pooledUrl).hostname, new URL(secrets.directUrl).hostname, ...(secrets.webCertificateArn ? [secrets.webCertificateArn] : [])];
  for (const value of values) console.log(`::add-mask::${value}`);
}

export async function readDeploySecrets(ssm = new SSMClient({ region: region() })): Promise<DeploySecrets> {
  const names = [...Object.values(PARAMETERS), ...Object.values(OPTIONAL_PARAMETERS)];
  const result = await ssm.send(new GetParametersCommand({ Names: names, WithDecryption: true }));
  const missing = (result.InvalidParameters ?? []).filter((n) => (Object.values(PARAMETERS) as string[]).includes(n));
  if (missing.length) {
    throw new Error(`Missing SSM parameters: ${missing.join(', ')}. Run "npm run secrets:push" with an admin profile.`);
  }
  const value = (name: string) => result.Parameters?.find(p => p.Name === name)?.Value;
  const secrets = validateSecrets({
    pooledUrl: value(PARAMETERS.pooledUrl), directUrl: value(PARAMETERS.directUrl), alertEmail: value(PARAMETERS.alertEmail),
    webDomain: value(OPTIONAL_PARAMETERS.webDomain), webCertificateArn: value(OPTIONAL_PARAMETERS.webCertificateArn), emailFrom: value(OPTIONAL_PARAMETERS.emailFrom),
  });
  maskInCi(secrets);
  return secrets;
}

/** Writes the .env values to SSM, touching only parameters whose value changed. */
async function push() {
  await import('dotenv/config');
  const secrets = validateSecrets({
    pooledUrl: process.env.NEON_DATABASE_URL, directUrl: process.env.NEON_DIRECT_URL, alertEmail: process.env.ALERT_EMAIL,
    webDomain: process.env.WEB_DOMAIN || undefined, webCertificateArn: process.env.WEB_CERTIFICATE_ARN || undefined, emailFrom: process.env.EMAIL_FROM || undefined,
  });
  const ssm = new SSMClient({ region: region() });
  const all = { ...PARAMETERS, ...OPTIONAL_PARAMETERS };
  const current = await ssm.send(new GetParametersCommand({ Names: Object.values(all), WithDecryption: true }));
  for (const [key, name] of Object.entries(all) as Array<[keyof DeploySecrets, string]>) {
    const existing = current.Parameters?.find(p => p.Name === name)?.Value;
    // shortcut: an optional setting left out of .env stays as it is in SSM; delete it there by hand to drop it.
    if (secrets[key] === undefined) { console.log(`${existing === undefined ? 'not set   ' : 'kept      '} ${name}`); continue; }
    if (existing === secrets[key]) { console.log(`unchanged  ${name}`); continue; }
    await ssm.send(new PutParameterCommand({ Name: name, Value: secrets[key]!, Type: 'SecureString', Overwrite: true,
      Description: 'Scheduling app deploy secret (pushed by npm run secrets:push)' }));
    console.log(`${existing === undefined ? 'created   ' : 'updated   '} ${name}`);
  }
}

if (require.main === module) {
  push().catch((error) => { console.error(error.message ?? error); process.exitCode = 1; });
}
