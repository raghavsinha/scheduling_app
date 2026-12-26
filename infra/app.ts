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
const scheduling = new SchedulingStack(app, 'SchedulingApp', { env, tags, alertEmail: process.env.ALERT_EMAIL || undefined });

// GitHub Actions' deploy role. Deployed by hand (npx cdk deploy SchedulingAppCi), never by CI.
new CiStack(app, 'SchedulingAppCi', { env, tags, repository: { owner: 'raghavsinha', ownerId: 55924032, name: 'scheduling_app', id: 1383488339 }, environment: 'production', app: scheduling });
