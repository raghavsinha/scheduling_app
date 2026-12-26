/**
 * AWS Lambda entry point: one function serves every route behind an API Gateway HTTP API
 * (payload format 2.0) with a Cognito JWT authorizer. Identity comes only from the claims the
 * authorizer verified; the dev header is never accepted here.
 *
 * The app is built once per Lambda instance (cold start) and reused across invocations.
 * Handler: dist/src/api/lambda.handler
 */
import awsLambdaFastify from '@fastify/aws-lambda';
import { prisma } from '../database/prisma.client';
import { buildApp } from './app';
import { cognitoActor } from './cognito';

const app = buildApp({ db: prisma, resolveActor: cognitoActor(prisma), logger: true });

export const handler = awsLambdaFastify(app);
