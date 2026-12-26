import Fastify, { FastifyInstance, FastifyServerOptions } from 'fastify';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { DatabaseClient } from '../database/database-client.type';
import { requireMembership } from '../handlers/shared';
import { ValidationError } from '../common/errors/validation.error';
import { ResolveActor } from './auth';
import { healthResponse } from './responses';
import { ForbiddenError, registerErrorHandling, UnauthorizedError } from './errors';
import { storeRoutes, storeScopedRoutes } from './routes/stores.routes';
import { meRoutes } from './routes/me.routes';
import { storeUserRoutes } from './routes/store-users.routes';
import { workTypeRoutes } from './routes/work-types.routes';
import { shiftTypeRoutes } from './routes/shift-types.routes';
import { weeklyTemplateRoutes } from './routes/weekly-templates.routes';
import { availabilityRoutes } from './routes/availability.routes';
import { scheduleRoutes } from './routes/schedules.routes';
import { assignmentRoutes } from './routes/assignments.routes';
import { coverRequestRoutes } from './routes/cover-requests.routes';
import { notificationRoutes } from './routes/notifications.routes';
import { AlertQueue } from '../notifications/queue';
import { flushEmails } from '../notifications/outbox';

export interface AppOptions {
  db: DatabaseClient;
  resolveActor: ResolveActor;
  logger?: FastifyServerOptions['logger'];
  /** Registered before any route, e.g. @fastify/swagger for client/generate.ts (kept out of the Lambda bundle). */
  registerFirst?: (app: FastifyInstance) => void;
  /** Where alert emails are queued. Without one (local dev, tests), notifications are created but no email is queued. */
  alertQueue?: AlertQueue;
}

/** Options every route plugin receives. */
export interface RouteOptions {
  db: DatabaseClient;
}

/**
 * Builds the whole API without listening. The local server calls listen() on it;
 * the Lambda entry point (lambda.ts) hands the same instance to the API Gateway adapter.
 * Holds no per-process state, so either host works.
 */
export function buildApp(options: AppOptions): FastifyInstance {
  // Fastify's two default lines per request are replaced by the single summary line below.
  const app = Fastify({ logger: options.logger ?? false, disableRequestLogging: true }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app);
  options.registerFirst?.(app);

  app.decorateRequest('actor', null as never);
  app.decorateRequest('membership', null as never);
  app.decorateRequest('failure', null);

  // One line per request: what was called, by whom, in which store, the outcome and, for errors,
  // why. IDs only (no emails, names or bodies). 4xx logs as warn, 5xx as error.
  app.addHook('onResponse', async (request, reply) => {
    const status = reply.statusCode;
    const route = request.routeOptions.url ?? 'unmatched';
    const { storeId } = (request.params ?? {}) as { storeId?: string };
    request.log[status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info']({
      method: request.method, route, path: request.url, status, ms: Math.round(reply.elapsedTime),
      userId: request.actor?.userId, storeId, role: request.membership?.userType,
      awsRequestId: (request as { awsLambda?: { context?: { awsRequestId?: string } } }).awsLambda?.context?.awsRequestId,
      ...(request.failure ? { error: request.failure.error, detail: request.failure.message } : {}),
      // Bad requests: the failing fields and why (paths and reasons only, never the submitted values).
      ...(request.failure?.details ? { part: (request.failure as { part?: string }).part, fields: request.failure.details } : {}),
    }, `${request.method} ${route} ${status}`);
  });

  // Authenticate every non-public route.
  app.addHook('onRequest', async (request) => {
    if (request.routeOptions.config?.public) return;
    const actor = await options.resolveActor(request);
    if (!actor) throw new UnauthorizedError();
    request.actor = actor;
  });

  // Every route must declare its response schemas: they are the API's output contract.
  app.addHook('onRoute', (route) => {
    if (!route.schema?.response) throw new Error(`Route ${route.method} ${route.url} has no response schema.`);
  });

  // Inside a plugin so it loads after registerFirst, like every other route (plugins load in order).
  app.register(async (health) => {
    health.get('/health', { config: { public: true }, schema: { response: { 200: healthResponse } } },
      async () => ({ status: 'ok' as const }));
  });

  const db = options.db;
  // The email sidecar: after each successful change, queue the emails for any new notifications.
  // A failure never fails the request; the rows stay PENDING and the next change retries them.
  const alertQueue = options.alertQueue;
  if (alertQueue) {
    app.addHook('onSend', async (request, reply, payload) => {
      if (request.method !== 'GET' && reply.statusCode < 400) {
        try {
          const queued = await flushEmails(db, alertQueue);
          if (queued) request.log.info({ emailsQueued: queued }, `Queued ${queued} alert email(s)`);
        } catch (error) {
          request.log.error({ err: error }, 'Queueing alert emails failed; they will be retried on the next change.');
        }
      }
      return payload;
    });
  }
  // /me and /stores (create, list) — any authenticated user.
  app.register(meRoutes, { db });
  app.register(storeRoutes, { db });

  // /stores/:storeId/* — the caller must be an active member of that store.
  app.register(async (store) => {
    store.addHook('preHandler', async (request) => {
      const { storeId } = request.params as { storeId: string };
      try {
        request.membership = await requireMembership(db, storeId, request.actor.userId);
      } catch (error) {
        // Same answer for "no such store" and "not a member": don't reveal which stores exist.
        if (error instanceof ValidationError) throw new ForbiddenError('You are not an active member of this store.');
        throw error;
      }
    });
    for (const routes of [storeScopedRoutes, storeUserRoutes, workTypeRoutes, shiftTypeRoutes, weeklyTemplateRoutes,
      availabilityRoutes, scheduleRoutes, assignmentRoutes, coverRequestRoutes, notificationRoutes]) {
      store.register(routes, { db });
    }
  }, { prefix: '/stores/:storeId' });

  return app;
}
