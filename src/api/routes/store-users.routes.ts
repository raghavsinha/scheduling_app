import { z } from 'zod';
import { UserType } from '@prisma/client';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { adminOnly } from '../auth';
import { id, queryFlag, storeParams } from '../schemas';
import { listStoreUsers } from '../../handlers/store-users/list-store-users.handler';
import { getStoreUser } from '../../handlers/store-users/get-store-user.handler';
import { addStoreUser } from '../../handlers/store-users/add-store-user.handler';
import { updateStoreUser } from '../../handlers/store-users/update-store-user.handler';
import { removeStoreUser } from '../../handlers/store-users/remove-store-user.handler';
import { setStoreUserWorkTypes } from '../../handlers/store-users/set-store-user-work-types.handler';

const memberParams = storeParams.extend({ userId: id });

/** /stores/:storeId/members — members can see the roster (needed to pick swap partners); admins manage it. */
export const storeUserRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/members', { schema: { params: storeParams, querystring: z.object({ includeArchived: queryFlag }) } },
    async (request) => listStoreUsers(db, { storeId: request.params.storeId, includeArchived: request.query.includeArchived }));

  app.get('/members/:userId', { schema: { params: memberParams } }, async (request) => getStoreUser(db, request.params));

  app.post('/members', { preHandler: adminOnly, schema: { params: storeParams,
    body: z.object({ userId: id, userType: z.enum(UserType) }) } },
  async (request, reply) => reply.code(201).send(await addStoreUser(db, { storeId: request.params.storeId, ...request.body })));

  app.patch('/members/:userId', { preHandler: adminOnly, schema: { params: memberParams,
    body: z.object({ userType: z.enum(UserType) }) } },
  async (request) => updateStoreUser(db, { ...request.params, userType: request.body.userType }));

  app.delete('/members/:userId', { preHandler: adminOnly, schema: { params: memberParams } }, async (request, reply) => {
    await removeStoreUser(db, request.params);
    return reply.code(204).send();
  });

  app.put('/members/:userId/work-types', { preHandler: adminOnly, schema: { params: memberParams,
    body: z.object({ workTypeIds: z.array(id) }) } },
  async (request) => setStoreUserWorkTypes(db, { ...request.params, workTypeIds: request.body.workTypeIds }));
};
