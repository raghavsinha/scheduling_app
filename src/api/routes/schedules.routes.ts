import { z } from 'zod';
import { ScheduleStatus } from '@prisma/client';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { noContent, scheduleBuilderResponse, scheduleResponse, scheduleValidationResponse } from '../responses';
import { adminOnly, isAdmin } from '../auth';
import { id, isoDate, storeParams } from '../schemas';
import { NotFoundError } from '../../common/errors/not-found.error';
import { listSchedules } from '../../handlers/schedules/list-schedules.handler';
import { getSchedule } from '../../handlers/schedules/get-schedule.handler';
import { createSchedule } from '../../handlers/schedules/create-schedule.handler';
import { addScheduleWeek } from '../../handlers/schedules/add-schedule-week.handler';
import { removeScheduleWeek } from '../../handlers/schedules/remove-schedule-week.handler';
import { publishSchedule } from '../../handlers/schedules/publish-schedule.handler';
import { deleteSchedule } from '../../handlers/schedules/delete-schedule.handler';
import { getScheduleBuilder } from '../../handlers/schedule-builder/get-schedule-builder.handler';
import { validateSchedule } from '../../handlers/schedule-builder/validate-schedule.handler';

const params = storeParams.extend({ scheduleId: id });
const week = z.object({ weekStartDate: isoDate, weeklyTemplateId: id.nullable().optional() });

/**
 * /stores/:storeId/schedules — admins build and publish. Employees only see published
 * schedules: drafts are hidden from them (listed as absent, fetched as not found).
 */
export const scheduleRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/schedules', { schema: { response: { 200: z.array(scheduleResponse) }, params: storeParams, querystring: z.object({ status: z.enum(ScheduleStatus).optional() }) } },
    async (request) => {
      const schedules = await listSchedules(db, { storeId: request.params.storeId, status: request.query.status });
      return isAdmin(request) ? schedules : schedules.filter(s => s.status !== ScheduleStatus.DRAFT);
    });

  app.get('/schedules/:scheduleId', { schema: { response: { 200: scheduleResponse }, params } }, async (request) => {
    const schedule = await getSchedule(db, request.params);
    if (!isAdmin(request) && schedule.status === ScheduleStatus.DRAFT) throw new NotFoundError('Schedule not found.');
    return schedule;
  });

  app.post('/schedules', { preHandler: adminOnly, schema: { response: { 201: scheduleResponse }, params: storeParams, body: z.object({ weeks: z.array(week) }) } },
    async (request, reply) => reply.code(201).send(await createSchedule(db, {
      storeId: request.params.storeId, createdBy: request.actor.userId, weeks: request.body.weeks })));

  app.post('/schedules/:scheduleId/weeks', { preHandler: adminOnly, schema: { response: { 201: scheduleResponse }, params, body: week } },
    async (request, reply) => reply.code(201).send(await addScheduleWeek(db, { ...request.params, ...request.body })));

  app.delete('/schedules/:scheduleId/weeks/:scheduleWeekId', { preHandler: adminOnly,
    schema: { response: { 200: scheduleResponse }, params: params.extend({ scheduleWeekId: id }) } },
  async (request) => removeScheduleWeek(db, request.params));

  app.post('/schedules/:scheduleId/publish', { preHandler: adminOnly, schema: { response: { 200: scheduleResponse }, params } },
    async (request) => publishSchedule(db, { ...request.params, publishedBy: request.actor.userId }));

  app.delete('/schedules/:scheduleId', { preHandler: adminOnly, schema: { response: { 204: noContent }, params } }, async (request, reply) => {
    await deleteSchedule(db, request.params);
    return reply.code(204).send();
  });

  // Schedule builder views.
  app.get('/schedules/:scheduleId/builder', { preHandler: adminOnly, schema: { response: { 200: scheduleBuilderResponse }, params } },
    async (request) => getScheduleBuilder(db, request.params));

  app.get('/schedules/:scheduleId/validation', { preHandler: adminOnly, schema: { response: { 200: scheduleValidationResponse }, params } },
    async (request) => validateSchedule(db, request.params));
};
