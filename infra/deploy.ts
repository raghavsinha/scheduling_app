/**
 * One-command deploy:  AWS_PROFILE=<profile> npm run deploy [-- <extra cdk deploy args>]
 *
 *  1. checks the Neon URLs in .env (NEON_DATABASE_URL = pooled, NEON_DIRECT_URL = direct);
 *  2. typechecks and runs the unit tests (skip with SKIP_TESTS=1);
 *  3. applies migrations to Neon over the direct URL (migrations always go before code);
 *  4. stores the pooled URL in the SSM SecureString the Lambdas read (only when it changed);
 *  5. runs `cdk deploy`, writing the stack outputs to cdk-outputs.json.
 *
 * Never seeds: the seed is development data.
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { GetParameterCommand, ParameterNotFound, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DATABASE_URL_PARAMETER } from './scheduling-stack';

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
function run(label: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  console.log(`\n== ${label}`);
  execFileSync(npx, args, { stdio: 'inherit', env, shell: process.platform === 'win32' });
}

function neonUrls() {
  const pooled = process.env.NEON_DATABASE_URL, direct = process.env.NEON_DIRECT_URL;
  if (!pooled || !direct) throw new Error('Set NEON_DATABASE_URL (pooled) and NEON_DIRECT_URL (direct) in .env.');
  if (!new URL(pooled).hostname.includes('-pooler')) throw new Error('NEON_DATABASE_URL should be the pooled endpoint (host contains "-pooler").');
  if (new URL(direct).hostname.includes('-pooler')) throw new Error('NEON_DIRECT_URL should be the direct endpoint (no "-pooler").');
  return { pooled, direct };
}

async function storeDatabaseUrl(url: string) {
  const ssm = new SSMClient({ region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1' });
  let current: string | undefined;
  try {
    current = (await ssm.send(new GetParameterCommand({ Name: DATABASE_URL_PARAMETER, WithDecryption: true }))).Parameter?.Value;
  } catch (error) {
    if (!(error instanceof ParameterNotFound)) throw error;
  }
  if (current === url) return console.log(`\n== ${DATABASE_URL_PARAMETER} is up to date`);
  await ssm.send(new PutParameterCommand({ Name: DATABASE_URL_PARAMETER, Value: url, Type: 'SecureString', Overwrite: true,
    Description: 'Neon pooled connection string for the scheduling app Lambdas' }));
  console.log(`\n== ${current === undefined ? 'Created' : 'Updated'} ${DATABASE_URL_PARAMETER}`);
}

async function main() {
  if (!process.env.AWS_PROFILE) throw new Error('Set AWS_PROFILE to the deploy profile, e.g. AWS_PROFILE=personal-iam-admin npm run deploy');
  const { pooled, direct } = neonUrls();
  if (!process.env.SKIP_TESTS) {
    run('Typecheck', ['tsc', '--noEmit']);
    run('Typecheck infra', ['tsc', '--noEmit', '-p', 'infra']);
    run('Unit tests', ['jest', '--runInBand', '--silent']);
  }
  run('Migrate Neon (direct endpoint)', ['prisma', 'migrate', 'deploy'], { ...process.env, DATABASE_URL: pooled, DIRECT_DATABASE_URL: direct });
  await storeDatabaseUrl(pooled);
  run('CDK deploy', ['cdk', 'deploy', '--outputs-file', 'cdk-outputs.json', ...process.argv.slice(2)]);
}

main().catch((error) => { console.error(`\nDeploy failed: ${error.message ?? error}`); process.exitCode = 1; });
