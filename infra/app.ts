/**
 * CDK entry point (see cdk.json). Deploy the app with `npm run deploy`, which also runs migrations
 * and stores the database URL; plain `npx cdk diff` / `npx cdk synth` work too.
 */
import 'dotenv/config';
import { App } from 'aws-cdk-lib';
import { SchedulingStack } from './scheduling-stack';
import { CiStack } from './ci-stack';

const app = new App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1' };
const tags = { project: 'scheduling-app' };

// The app itself. CI deploys only this stack.
// ALLOWED_ORIGINS: comma-separated frontend origins for CORS (the local dev server when unset).
const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',').map(o => o.trim()).filter(Boolean);
// EMAIL_ALERTS=off turns off alert emails (in-app notifications stay); they are on by default.
const emailAlerts = process.env.EMAIL_ALERTS !== 'off';
// WEB_DOMAIN + WEB_CERTIFICATE_ARN: the site's own address; EMAIL_FROM: the alert sender. All optional (see infra/secrets.ts).
const webDomain = process.env.WEB_DOMAIN && process.env.WEB_CERTIFICATE_ARN ? { name: process.env.WEB_DOMAIN, certificateArn: process.env.WEB_CERTIFICATE_ARN } : undefined;
const scheduling = new SchedulingStack(app, 'SchedulingApp', {
  env, tags, alertEmail: process.env.ALERT_EMAIL || undefined, allowedOrigins, emailAlerts, webDomain, emailFrom: process.env.EMAIL_FROM || undefined,
});

// GitHub Actions' deploy role. Deployed by hand (npx cdk deploy SchedulingAppCi), never by CI.
new CiStack(app, 'SchedulingAppCi', { env, tags, repository: { owner: 'raghavsinha', ownerId: 55924032, name: 'scheduling_app', id: 1383488339 }, environment: 'production', app: scheduling });
