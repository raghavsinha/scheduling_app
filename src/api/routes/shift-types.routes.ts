import { z } from 'zod';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { noContent, shiftTypeDetailResponse as shiftTypeResponse } from '../responses';
import { adminOnly } from '../auth';
import { dayType, id, localTime, optionalText, queryFlag, storeParams } from '../schemas';
import { listShiftTypes } from '../../handlers/shift-types/list-shift-types.handler';
import { getShiftType } from '../../handlers/shift-types/get-shift-type.handler';
import { createShiftType } from '../../handlers/shift-types/create-shift-type.handler';
import { updateShiftType } from '../../handlers/shift-types/update-shift-type.handler';
import { deleteShiftType } from '../../handlers/shift-types/delete-shift-type.handler';

const params = storeParams.extend({ shiftTypeId: id });
const dayTimes = z.array(z.object({ dayOfWeek: dayType, startTime: localTime, endTime: localTime }));

/** /stores/:storeId/shift-types — members read, admins write. DELETE archives. */
export const shiftTypeRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/shift-types', { schema: { response: { 200: z.array(shiftTypeResponse) }, params: storeParams, querystring: z.object({ includeArchived: queryFlag }) } },
    async (request) => listShiftTypes(db, { storeId: request.params.storeId, includeArchived: request.query.includeArchived }));

  app.get('/shift-types/:shiftTypeId', { schema: { response: { 200: shiftTypeResponse }, params } }, async (request) => getShiftType(db, request.params));

  app.post('/shift-types', { preHandler: adminOnly, schema: { response: { 201: shiftTypeResponse }, params: storeParams,
    body: z.object({ name: z.string(), description: optionalText, dayTimes: dayTimes.optional(), workTypeIds: z.array(id) }) } },
  async (request, reply) => reply.code(201).send(await createShiftType(db, { storeId: request.params.storeId, ...request.body })));

  app.patch('/shift-types/:shiftTypeId', { preHandler: adminOnly, schema: { response: { 200: shiftTypeResponse }, params,
    body: z.object({ name: z.string().optional(), description: optionalText,
      archived: z.boolean().optional(), dayTimes: dayTimes.optional(), workTypeIds: z.array(id).optional() }) } },
  async (request) => updateShiftType(db, { ...request.params, ...request.body }));

  app.delete('/shift-types/:shiftTypeId', { preHandler: adminOnly, schema: { response: { 204: noContent }, params } }, async (request, reply) => {
    await deleteShiftType(db, request.params);
    return reply.code(204).send();
  });
};
