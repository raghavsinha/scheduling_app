/**
 * AWS Lambda entry point: one function serves every route behind an API Gateway HTTP API
 * (payload format 2.0) with a Cognito JWT authorizer. Identity comes only from the claims the
 * authorizer verified; the dev header is never accepted here.
 *
 * The app is built once per Lambda instance (cold start), after the database URL is read
 * from SSM, and reused across invocations. Handler: dist/src/api/lambda.handler
 */
import awsLambdaFastify from '@fastify/aws-lambda';
import { createPrismaClient } from '../database/prisma.client';
import { once, resolveDatabaseUrl } from '../database/database-url';
import { buildApp } from './app';
import { cognitoActor } from './cognito';
import { SqsAlertQueue } from '../notifications/queue';

const ready = once(async () => {
  const db = createPrismaClient(await resolveDatabaseUrl());
  const alertQueue = process.env.ALERT_QUEUE_URL ? new SqsAlertQueue(process.env.ALERT_QUEUE_URL) : undefined;
  const app = buildApp({ db, resolveActor: cognitoActor(db), logger: { level: 'info', base: null, timestamp: () => `,"time":"${new Date().toISOString()}"` }, alertQueue });
  const proxy = awsLambdaFastify(app); // must wrap before ready(): it adds a request decorator
  await app.ready();
  return { app, db, proxy };
});

export async function handler(event: any, context: any) {
  return (await ready()).proxy(event, context);
}

/** For local tests: closes the instance's app and database connections. */
export async function closeLambdaApp(): Promise<void> {
  const { app, db } = await ready();
  await app.close();
  await db.$disconnect();
}
