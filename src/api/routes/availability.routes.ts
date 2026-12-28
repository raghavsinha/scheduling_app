import { z } from 'zod';
import { AvailabilityEntryMode } from '@prisma/client';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { availabilityPeriodResponse, noContent, userAvailabilityResponse } from '../responses';
import { adminOnly, assertSelfOrAdmin, isAdmin } from '../auth';
import { dayType, id, isoDate, localTime, queryFlag, storeParams } from '../schemas';
import { listAvailabilityPeriods } from '../../handlers/availability-periods/list-availability-periods.handler';
import { getAvailabilityPeriod } from '../../handlers/availability-periods/get-availability-period.handler';
import { createAvailabilityPeriod } from '../../handlers/availability-periods/create-availability-period.handler';
import { updateAvailabilityPeriod } from '../../handlers/availability-periods/update-availability-period.handler';
import { openAvailabilityPeriod } from '../../handlers/availability-periods/open-availability-period.handler';
import { closeAvailabilityPeriod } from '../../handlers/availability-periods/close-availability-period.handler';
import { deleteAvailabilityPeriod } from '../../handlers/availability-periods/delete-availability-period.handler';
import { sendAvailabilityReminders } from '../../handlers/availability-periods/send-availability-reminders.handler';
import { listUserAvailability } from '../../handlers/user-availability/list-user-availability.handler';
import { getUserAvailability } from '../../handlers/user-availability/get-user-availability.handler';
import { submitUserAvailability } from '../../handlers/user-availability/submit-user-availability.handler';
import { deleteUserAvailability } from '../../handlers/user-availability/delete-user-availability.handler';

const periodParams = storeParams.extend({ availabilityPeriodId: id });
const submissionParams = periodParams.extend({ userId: id });
const entryMode = z.enum(AvailabilityEntryMode);

/**
 * /stores/:storeId/availability-periods — members read periods, admins manage them.
 * .../submissions — employees manage their own submission; admins see and manage everyone's.
 */
export const availabilityRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.get('/availability-periods', { schema: { response: { 200: z.array(availabilityPeriodResponse) }, params: storeParams, querystring: z.object({ onlyOpen: queryFlag }) } },
    async (request) => listAvailabilityPeriods(db, { storeId: request.params.storeId, onlyOpen: request.query.onlyOpen }));

  app.get('/availability-periods/:availabilityPeriodId', { schema: { response: { 200: availabilityPeriodResponse }, params: periodParams } },
    async (request) => getAvailabilityPeriod(db, request.params));

  app.post('/availability-periods', { preHandler: adminOnly, schema: { response: { 201: availabilityPeriodResponse }, params: storeParams,
    body: z.object({ startDate: isoDate, endDate: isoDate, entryMode, isOpen: z.boolean().optional() }) } },
  async (request, reply) => reply.code(201).send(await createAvailabilityPeriod(db, { storeId: request.params.storeId, ...request.body, actorUserId: request.actor.userId })));

  app.patch('/availability-periods/:availabilityPeriodId', { preHandler: adminOnly, schema: { response: { 200: availabilityPeriodResponse }, params: periodParams,
    body: z.object({ startDate: isoDate.optional(), endDate: isoDate.optional(),
      entryMode: entryMode.optional(), isOpen: z.boolean().optional() }) } },
  async (request) => updateAvailabilityPeriod(db, { ...request.params, ...request.body, actorUserId: request.actor.userId }));

  app.post('/availability-periods/:availabilityPeriodId/open', { preHandler: adminOnly, schema: { response: { 200: availabilityPeriodResponse }, params: periodParams } },
    async (request) => openAvailabilityPeriod(db, { ...request.params, actorUserId: request.actor.userId }));

  // Manual reminder to people who haven't answered (optionally only some of them).
  app.post('/availability-periods/:availabilityPeriodId/reminders', { preHandler: adminOnly, schema: { response: { 200: z.strictObject({ userIds: z.array(id) }) }, params: periodParams,
    body: z.object({ userIds: z.array(id).optional() }).nullish() } },
  async (request) => sendAvailabilityReminders(db, { ...request.params, actorUserId: request.actor.userId, userIds: request.body?.userIds }));

  app.post('/availability-periods/:availabilityPeriodId/close', { preHandler: adminOnly, schema: { response: { 200: availabilityPeriodResponse }, params: periodParams } },
    async (request) => closeAvailabilityPeriod(db, request.params));

  app.delete('/availability-periods/:availabilityPeriodId', { preHandler: adminOnly, schema: { response: { 204: noContent }, params: periodParams } },
    async (request, reply) => {
      await deleteAvailabilityPeriod(db, request.params);
      return reply.code(204).send();
    });

  // Employees only ever see their own submission in the list.
  app.get('/availability-periods/:availabilityPeriodId/submissions', { schema: { response: { 200: z.array(userAvailabilityResponse) }, params: periodParams } },
    async (request) => listUserAvailability(db, { ...request.params,
      ...(isAdmin(request) ? {} : { userId: request.actor.userId }) }));

  app.get('/availability-periods/:availabilityPeriodId/submissions/:userId', { schema: { response: { 200: userAvailabilityResponse }, params: submissionParams } },
    async (request) => {
      assertSelfOrAdmin(request, request.params.userId);
      return getUserAvailability(db, request.params);
    });

  // PUT: a submission fully replaces the previous one.
  app.put('/availability-periods/:availabilityPeriodId/submissions/:userId', { schema: { response: { 200: userAvailabilityResponse }, params: submissionParams,
    body: z.object({
      preferredMinShifts: z.number().nullable().optional(),
      preferredMaxShifts: z.number().nullable().optional(),
      days: z.array(z.object({ date: isoDate, ranges: z.array(z.object({ startTime: localTime, endTime: localTime })) })).optional(),
      preferredShifts: z.array(z.object({ dayOfWeek: dayType, shiftTypeId: id })).optional(),
      unavailableDates: z.array(isoDate).optional(),
    }) } },
  async (request) => {
    assertSelfOrAdmin(request, request.params.userId);
    return submitUserAvailability(db, { ...request.params, ...request.body });
  });

  app.delete('/availability-periods/:availabilityPeriodId/submissions/:userId', { schema: { response: { 204: noContent }, params: submissionParams } },
    async (request, reply) => {
      assertSelfOrAdmin(request, request.params.userId);
      await deleteUserAvailability(db, request.params);
      return reply.code(204).send();
    });
};
