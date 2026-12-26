import { z } from 'zod';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { noContent, workTypeResponse } from '../responses';
import { adminOnly } from '../auth';
import { id, optionalText, queryFlag, storeParams } from '../schemas';
import { listWorkTypes } from '../../handlers/work-types/list-work-types.handler';
import { getWorkType } from '../../handlers/work-types/get-work-type.handler';
import { createWorkType } from '../../handlers/work-types/create-work-type.handler';
import { updateWorkType } from '../../handlers/work-types/update-work-type.handler';
import { deleteWorkType } from '../../handlers/work-types/delete-work-type.handler';

const params = storeParams.extend({ workTypeId: id });

/** /stores/:storeId/work-types — members read, admins write. DELETE archives. */
export const workTypeRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/work-types', { schema: { response: { 200: z.array(workTypeResponse) }, params: storeParams, querystring: z.object({ includeArchived: queryFlag }) } },
    async (request) => listWorkTypes(db, { storeId: request.params.storeId, includeArchived: request.query.includeArchived }));

  app.get('/work-types/:workTypeId', { schema: { response: { 200: workTypeResponse }, params } }, async (request) => getWorkType(db, request.params));

  app.post('/work-types', { preHandler: adminOnly, schema: { response: { 201: workTypeResponse }, params: storeParams,
    body: z.object({ name: z.string(), description: optionalText, displayOrder: z.number().optional() }) } },
  async (request, reply) => reply.code(201).send(await createWorkType(db, { storeId: request.params.storeId, ...request.body })));

  app.patch('/work-types/:workTypeId', { preHandler: adminOnly, schema: { response: { 200: workTypeResponse }, params,
    body: z.object({ name: z.string().optional(), description: optionalText,
      displayOrder: z.number().optional(), archived: z.boolean().optional() }) } },
  async (request) => updateWorkType(db, { ...request.params, ...request.body }));

  app.delete('/work-types/:workTypeId', { preHandler: adminOnly, schema: { response: { 204: noContent }, params } }, async (request, reply) => {
    await deleteWorkType(db, request.params);
    return reply.code(204).send();
  });
};
