import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { meResponse } from '../responses';
import { z } from 'zod';
import { getMe } from '../../handlers/users/get-me.handler';
import { updateMe } from '../../handlers/users/update-me.handler';

/** /me — the caller and the stores they can open. The first call a client makes after sign-in. */
export const meRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/me', { schema: { response: { 200: meResponse } } }, async (request) => getMe(db, { userId: request.actor.userId }));
  // Only ever the caller's own name, so there's no one else to check.
  app.patch('/me', { schema: { response: { 200: meResponse }, body: z.object({ name: z.string().trim().min(1, 'Name is required.').max(200) }) } },
    async (request) => updateMe(db, { userId: request.actor.userId, ...request.body }));
};
