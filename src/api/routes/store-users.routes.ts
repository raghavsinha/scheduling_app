import { z } from 'zod';
import { UserType } from '@prisma/client';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { noContent, storeUserResponse } from '../responses';
import { adminOnly } from '../auth';
import { id, queryFlag, storeParams } from '../schemas';
import { listStoreUsers } from '../../handlers/store-users/list-store-users.handler';
import { getStoreUser } from '../../handlers/store-users/get-store-user.handler';
import { addStoreUser } from '../../handlers/store-users/add-store-user.handler';
import { updateStoreUser } from '../../handlers/store-users/update-store-user.handler';
import { removeStoreUser } from '../../handlers/store-users/remove-store-user.handler';
import { setStoreUserWorkTypes } from '../../handlers/store-users/set-store-user-work-types.handler';
import { resendInvite } from '../../handlers/store-users/resend-invite.handler';
import { restoreStoreUser } from '../../handlers/store-users/restore-store-user.handler';

const memberParams = storeParams.extend({ userId: id });

/** /stores/:storeId/members — members can see the roster (needed to pick swap partners); admins manage it. */
export const storeUserRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/members', { schema: { response: { 200: z.array(storeUserResponse) }, params: storeParams, querystring: z.object({ includeArchived: queryFlag }) } },
    async (request) => listStoreUsers(db, { storeId: request.params.storeId, includeArchived: request.query.includeArchived }));

  app.get('/members/:userId', { schema: { response: { 200: storeUserResponse }, params: memberParams } }, async (request) => getStoreUser(db, request.params));

  app.post('/members', { preHandler: adminOnly, schema: { response: { 201: storeUserResponse }, params: storeParams,
    body: z.object({ email: z.email(), name: z.string().trim().min(1).max(200).optional(), userType: z.enum(UserType) }) } },
  async (request, reply) => reply.code(201).send(await addStoreUser(db, { storeId: request.params.storeId, ...request.body, invitedByUserId: request.actor.userId })));

  // Sends the invite email again to someone who hasn't signed up yet.
  app.post('/members/:userId/invite', { preHandler: adminOnly, schema: { response: { 204: noContent }, params: memberParams } }, async (request, reply) => {
    await resendInvite(db, { ...request.params, actorUserId: request.actor.userId });
    return reply.code(204).send();
  });

  // Brings back a removed member, with their old role and qualifications.
  app.post('/members/:userId/restore', { preHandler: adminOnly, schema: { response: { 200: storeUserResponse }, params: memberParams } },
    async (request) => restoreStoreUser(db, { ...request.params, actorUserId: request.actor.userId }));

  app.patch('/members/:userId', { preHandler: adminOnly, schema: { response: { 200: storeUserResponse }, params: memberParams,
    body: z.object({ userType: z.enum(UserType).optional(), color: z.string().optional() }) } },
  async (request) => updateStoreUser(db, { ...request.params, ...request.body }));

  app.delete('/members/:userId', { preHandler: adminOnly, schema: { response: { 204: noContent }, params: memberParams } }, async (request, reply) => {
    await removeStoreUser(db, request.params);
    return reply.code(204).send();
  });

  app.put('/members/:userId/work-types', { preHandler: adminOnly, schema: { response: { 200: storeUserResponse }, params: memberParams,
    body: z.object({ workTypeIds: z.array(id) }) } },
  async (request) => setStoreUserWorkTypes(db, { ...request.params, workTypeIds: request.body.workTypeIds }));
};
