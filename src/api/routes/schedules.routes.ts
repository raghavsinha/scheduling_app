import { z } from 'zod';
import { ScheduleStatus } from '@prisma/client';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { myShiftResponse, noContent, revisionResponse, scheduleBuilderResponse, scheduleResponse, scheduleValidationResponse } from '../responses';
import { adminOnly, isAdmin } from '../auth';
import { id, isoDate, localTime, queryFlag, storeParams } from '../schemas';
import { listSchedules } from '../../handlers/schedules/list-schedules.handler';
import { getSchedule, getScheduleRevision, listScheduleRevisions } from '../../handlers/schedules/get-schedule.handler';
import { createSchedule } from '../../handlers/schedules/create-schedule.handler';
import { addScheduleWeek } from '../../handlers/schedules/add-schedule-week.handler';
import { removeScheduleWeek } from '../../handlers/schedules/remove-schedule-week.handler';
import { publishSchedule } from '../../handlers/schedules/publish-schedule.handler';
import { deleteSchedule } from '../../handlers/schedules/delete-schedule.handler';
import { archiveSchedulesBefore, setScheduleArchived, updateScheduleDraftNote } from '../../handlers/schedules/archive-schedule.handler';
import { listMyShifts } from '../../handlers/schedules/my-shifts.handler';
import { batchAssignments } from '../../handlers/assignments/batch-assignments.handler';
import { getScheduleBuilder } from '../../handlers/schedule-builder/get-schedule-builder.handler';
import { validateSchedule } from '../../handlers/schedule-builder/validate-schedule.handler';

const params = storeParams.extend({ scheduleId: id });
/** A week comes from a template, a copy of an existing week, or neither (empty). */
const week = z.object({ weekStartDate: isoDate, weeklyTemplateId: id.nullable().optional(), copyFromWeekId: id.nullable().optional() });
const expectedUpdatedAt = z.iso.datetime().optional();
const slot = { userId: id.nullable().optional(), shiftTypeId: id.nullable().optional() };

/**
 * /stores/:storeId/schedules — admins build, publish and archive; they always see the working copy.
 * Everyone else sees only published schedules, as released (the latest revision), never drafts or archived ones.
 */
export const scheduleRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/schedules', { schema: { response: { 200: z.array(scheduleResponse) }, params: storeParams, querystring: z.object({ status: z.enum(ScheduleStatus).optional(), released: queryFlag }) } },
    async (request) => listSchedules(db, { storeId: request.params.storeId, status: request.query.status, view: isAdmin(request) && !request.query.released ? 'admin' : 'released' }));

  // ?released=true gives admins what employees see (their own "whole store" view).
  app.get('/schedules/:scheduleId', { schema: { response: { 200: scheduleResponse }, params, querystring: z.object({ released: queryFlag }) } },
    async (request) => getSchedule(db, { ...request.params, view: isAdmin(request) && !request.query.released ? 'admin' : 'released' }));

  // The caller's own upcoming released shifts (the phone's home screen).
  app.get('/my-shifts', { schema: { response: { 200: z.array(myShiftResponse) }, params: storeParams, querystring: z.object({ from: isoDate.optional() }) } },
    async (request) => listMyShifts(db, { storeId: request.params.storeId, userId: request.actor.userId, from: request.query.from }));

  app.post('/schedules', { preHandler: adminOnly, schema: { response: { 201: scheduleResponse }, params: storeParams, body: z.object({ weeks: z.array(week) }) } },
    async (request, reply) => reply.code(201).send(await createSchedule(db, {
      storeId: request.params.storeId, createdBy: request.actor.userId, weeks: request.body.weeks })));

  // Autosaved note for the next revision.
  app.patch('/schedules/:scheduleId', { preHandler: adminOnly, schema: { response: { 200: scheduleResponse }, params, body: z.object({ draftNote: z.string().nullable() }) } },
    async (request) => updateScheduleDraftNote(db, { ...request.params, ...request.body }));

  app.post('/schedules/:scheduleId/weeks', { preHandler: adminOnly, schema: { response: { 201: scheduleResponse }, params, body: week } },
    async (request, reply) => reply.code(201).send(await addScheduleWeek(db, { ...request.params, ...request.body })));

  app.delete('/schedules/:scheduleId/weeks/:scheduleWeekId', { preHandler: adminOnly,
    schema: { response: { 200: scheduleResponse }, params: params.extend({ scheduleWeekId: id }) } },
  async (request) => removeScheduleWeek(db, { ...request.params, actorUserId: request.actor.userId }));

  // Releases the next revision. Never blocked by validation warnings. note defaults to the draft note.
  app.post('/schedules/:scheduleId/publish', { preHandler: adminOnly, schema: { response: { 200: scheduleResponse }, params,
    body: z.object({ note: z.string().nullable().optional() }).nullish() } },
  async (request) => publishSchedule(db, { ...request.params, publishedBy: request.actor.userId, note: request.body?.note }));

  app.get('/schedules/:scheduleId/revisions', { preHandler: adminOnly, schema: { response: { 200: z.array(revisionResponse) }, params } },
    async (request) => listScheduleRevisions(db, request.params));

  app.get('/schedules/:scheduleId/revisions/:number', { preHandler: adminOnly,
    schema: { response: { 200: scheduleResponse }, params: params.extend({ number: z.coerce.number().int().positive() }) } },
  async (request) => getScheduleRevision(db, request.params));

  app.post('/schedules/:scheduleId/archive', { preHandler: adminOnly, schema: { response: { 200: scheduleResponse }, params } },
    async (request) => setScheduleArchived(db, { ...request.params, archived: true }));

  app.post('/schedules/:scheduleId/unarchive', { preHandler: adminOnly, schema: { response: { 200: scheduleResponse }, params } },
    async (request) => setScheduleArchived(db, { ...request.params, archived: false }));

  // Quick archive from store settings: every schedule whose last day is before the date.
  app.post('/schedules/archive', { preHandler: adminOnly, schema: { response: { 200: z.strictObject({ archived: z.number().int() }) }, params: storeParams,
    body: z.object({ before: isoDate }) } },
  async (request) => archiveSchedulesBefore(db, { storeId: request.params.storeId, before: request.body.before }));

  // Many assignment changes in one transaction (the Review tab's Apply): all or nothing.
  app.post('/schedules/:scheduleId/assignments/batch', { preHandler: adminOnly, schema: { response: { 200: scheduleResponse }, params,
    body: z.object({
      deletes: z.array(z.object({ assignmentId: id, expectedUpdatedAt })).optional(),
      updates: z.array(z.object({ assignmentId: id, expectedUpdatedAt, ...slot, workTypeId: id.optional(), startTime: localTime.optional(), endTime: localTime.optional() })).optional(),
      // id: optional, client-chosen, so the builder can keep editing (and undo) a slot before its save returns.
      creates: z.array(z.object({ id: id.optional(), scheduleDayId: id, ...slot, workTypeId: id, startTime: localTime, endTime: localTime })).optional(),
    }) } },
  async (request) => batchAssignments(db, { ...request.params, ...request.body, actorUserId: request.actor.userId }));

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
