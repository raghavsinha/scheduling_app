import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { meResponse } from '../responses';
import { getMe } from '../../handlers/users/get-me.handler';

/** /me — the caller and the stores they can open. The first call a client makes after sign-in. */
export const meRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/me', { schema: { response: { 200: meResponse } } }, async (request) => getMe(db, { userId: request.actor.userId }));
};
