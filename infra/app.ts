/**
 * CDK entry point (see cdk.json). Deploy with `npm run deploy`, which also runs migrations
 * and stores the database URL; plain `npx cdk diff` / `npx cdk synth` work too.
 */
import 'dotenv/config';
import { App } from 'aws-cdk-lib';
import { SchedulingStack } from './scheduling-stack';

const app = new App();
new SchedulingStack(app, 'SchedulingApp', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1' },
  alertEmail: process.env.ALERT_EMAIL || undefined,
  tags: { project: 'scheduling-app' },
});
