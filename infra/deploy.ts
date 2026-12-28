/**
 * One-command deploy of the SchedulingApp stack:  npm run deploy [-- <extra cdk deploy args>]
 * Credentials: AWS_PROFILE (locally, e.g. from .env) or the environment's AWS credentials (CI, via OIDC).
 *
 *  1. reads the deploy secrets from SSM (pushed by `npm run secrets:push`; never from .env or GitHub)
 *     and, in GitHub Actions, masks them in the logs;
 *  2. typechecks and runs the unit tests, the web app's included (skip with SKIP_TESTS=1);
 *  3. builds the web app (web/dist), which the stack uploads behind CloudFront;
 *  4. applies migrations to Neon over the direct URL (migrations always go before code);
 *  5. runs `cdk deploy SchedulingApp`, writing the stack outputs to cdk-outputs.json.
 *
 * Never seeds: the seed is development data. Never writes secrets.
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { readDeploySecrets } from './secrets';

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
function run(label: string, args: string[], env: NodeJS.ProcessEnv = process.env, command = npx) {
  console.log(`\n== ${label}`);
  execFileSync(command, args, { stdio: 'inherit', env, shell: process.platform === 'win32' });
}

async function main() {
  if (!process.env.AWS_PROFILE && !process.env.AWS_ACCESS_KEY_ID) {
    throw new Error('No AWS credentials: set AWS_PROFILE (e.g. in .env), or run where AWS credentials are in the environment.');
  }
  const secrets = await readDeploySecrets();
  console.log('== Read deploy secrets from SSM');
  if (!process.env.SKIP_TESTS) {
    run('Typecheck', ['tsc', '--noEmit']);
    run('Typecheck infra', ['tsc', '--noEmit', '-p', 'infra']);
    run('Unit tests', ['jest', '--runInBand', '--silent']);
    run('Web app tests', ['test', '--prefix', 'web'], process.env, npm);
  }
  run('Build the web app', ['run', 'build', '--prefix', 'web'], process.env, npm);
  run('Migrate Neon (direct endpoint)', ['prisma', 'migrate', 'deploy'],
    { ...process.env, DATABASE_URL: secrets.pooledUrl, DIRECT_DATABASE_URL: secrets.directUrl });
  run('CDK deploy', ['cdk', 'deploy', 'SchedulingApp', '--outputs-file', 'cdk-outputs.json', ...process.argv.slice(2)],
    { ...process.env, ALERT_EMAIL: secrets.alertEmail, WEB_DOMAIN: secrets.webDomain ?? '', WEB_CERTIFICATE_ARN: secrets.webCertificateArn ?? '', EMAIL_FROM: secrets.emailFrom ?? '' });
}

main().catch((error) => { console.error(`\nDeploy failed: ${error.message ?? error}`); process.exitCode = 1; });
