import { z } from 'zod';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { noContent, weeklyTemplateResponse } from '../responses';
import { adminOnly } from '../auth';
import { dayType, id, queryFlag, storeParams } from '../schemas';
import { listWeeklyTemplates } from '../../handlers/weekly-templates/list-weekly-templates.handler';
import { getWeeklyTemplate } from '../../handlers/weekly-templates/get-weekly-template.handler';
import { createWeeklyTemplate } from '../../handlers/weekly-templates/create-weekly-template.handler';
import { updateWeeklyTemplate } from '../../handlers/weekly-templates/update-weekly-template.handler';
import { deleteWeeklyTemplate } from '../../handlers/weekly-templates/delete-weekly-template.handler';

const params = storeParams.extend({ weeklyTemplateId: id });
const requirements = z.array(z.object({ dayOfWeek: dayType, shiftTypeId: id, workTypeId: id, requiredCount: z.number() }));

/** /stores/:storeId/weekly-templates — admin only: templates are scheduling configuration. DELETE archives. */
export const weeklyTemplateRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/weekly-templates', { preHandler: adminOnly, schema: { response: { 200: z.array(weeklyTemplateResponse) }, params: storeParams,
    querystring: z.object({ includeArchived: queryFlag }) } },
  async (request) => listWeeklyTemplates(db, { storeId: request.params.storeId, includeArchived: request.query.includeArchived }));

  app.get('/weekly-templates/:weeklyTemplateId', { preHandler: adminOnly, schema: { response: { 200: weeklyTemplateResponse }, params } },
    async (request) => getWeeklyTemplate(db, request.params));

  app.post('/weekly-templates', { preHandler: adminOnly, schema: { response: { 201: weeklyTemplateResponse }, params: storeParams,
    body: z.object({ name: z.string(), isDefault: z.boolean().optional(), requirements: requirements.optional() }) } },
  async (request, reply) => reply.code(201).send(await createWeeklyTemplate(db, { storeId: request.params.storeId, ...request.body })));

  app.patch('/weekly-templates/:weeklyTemplateId', { preHandler: adminOnly, schema: { response: { 200: weeklyTemplateResponse }, params,
    body: z.object({ name: z.string().optional(), isDefault: z.boolean().optional(), requirements: requirements.optional() }) } },
  async (request) => updateWeeklyTemplate(db, { ...request.params, ...request.body }));

  app.delete('/weekly-templates/:weeklyTemplateId', { preHandler: adminOnly, schema: { response: { 204: noContent }, params } }, async (request, reply) => {
    await deleteWeeklyTemplate(db, request.params);
    return reply.code(204).send();
  });
};
