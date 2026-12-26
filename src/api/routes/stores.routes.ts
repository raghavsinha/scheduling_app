import { z } from 'zod';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { noContent, storeResponse } from '../responses';
import { storeParams } from '../schemas';
import { createStore } from '../../handlers/stores/create-store.handler';
import { listStores } from '../../handlers/stores/list-stores.handler';
import { getStore } from '../../handlers/stores/get-store.handler';
import { updateStore } from '../../handlers/stores/update-store.handler';
import { deleteStore } from '../../handlers/stores/delete-store.handler';

/** /stores — open to any authenticated user. The creator becomes owner and first admin. */
export const storeRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.post('/stores', { schema: { response: { 201: storeResponse }, body: z.object({ name: z.string() }) } }, async (request, reply) =>
    reply.code(201).send(await createStore(db, { name: request.body.name, ownerUserId: request.actor.userId })));

  app.get('/stores', { schema: { response: { 200: z.array(storeResponse) },} }, async (request) => listStores(db, { userId: request.actor.userId }));
};

/** /stores/:storeId — members can read; the handlers restrict rename and delete to the owner. */
export const storeScopedRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('', { schema: { response: { 200: storeResponse }, params: storeParams } }, async (request) => getStore(db, request.params));

  app.patch('', { schema: { response: { 200: storeResponse }, params: storeParams, body: z.object({ name: z.string() }) } }, async (request) =>
    updateStore(db, { storeId: request.params.storeId, name: request.body.name, actorUserId: request.actor.userId }));

  app.delete('', { schema: { response: { 204: noContent }, params: storeParams } }, async (request, reply) => {
    await deleteStore(db, { storeId: request.params.storeId, actorUserId: request.actor.userId });
    return reply.code(204).send();
  });
};
