import { z } from 'zod';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { assignmentResponse, eligibilityResponse, noContent } from '../responses';
import { adminOnly } from '../auth';
import { id, localTime, storeParams } from '../schemas';
import { getAssignment } from '../../handlers/assignments/get-assignment.handler';
import { createAssignment } from '../../handlers/assignments/create-assignment.handler';
import { updateAssignment } from '../../handlers/assignments/update-assignment.handler';
import { deleteAssignment } from '../../handlers/assignments/delete-assignment.handler';
import { getAssignmentEligibility } from '../../handlers/schedule-builder/get-assignment-eligibility.handler';

const params = storeParams.extend({ assignmentId: id });

/**
 * Assignments (shift slots). Admins edit them on draft and published schedules (not archived); members can read one,
 * e.g. to look at a shift before asking for cover. userId null = unfilled slot.
 */
export const assignmentRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  app.post('/schedule-days/:scheduleDayId/assignments', { preHandler: adminOnly, schema: { response: { 201: assignmentResponse },
    params: storeParams.extend({ scheduleDayId: id }),
    body: z.object({ userId: id.nullable().optional(), workTypeId: id, shiftTypeId: id.nullable().optional(),
      startTime: localTime, endTime: localTime }) } },
  async (request, reply) => reply.code(201).send(await createAssignment(db, {
    ...request.params, ...request.body, actorUserId: request.actor.userId })));

  app.get('/assignments/:assignmentId', { schema: { response: { 200: assignmentResponse }, params } }, async (request) => getAssignment(db, request.params));

  app.patch('/assignments/:assignmentId', { preHandler: adminOnly, schema: { response: { 200: assignmentResponse }, params,
    body: z.object({ userId: id.nullable().optional(), workTypeId: id.optional(), shiftTypeId: id.nullable().optional(),
      startTime: localTime.optional(), endTime: localTime.optional(),
      // The updatedAt the client last saw: a concurrent change makes this a 409 instead of an overwrite.
      expectedUpdatedAt: z.iso.datetime().optional() }) } },
  async (request) => updateAssignment(db, { ...request.params, ...request.body, actorUserId: request.actor.userId }));

  app.delete('/assignments/:assignmentId', { preHandler: adminOnly, schema: { response: { 204: noContent }, params,
    querystring: z.object({ expectedUpdatedAt: z.iso.datetime().optional() }) } }, async (request, reply) => {
    await deleteAssignment(db, { ...request.params, ...request.query, actorUserId: request.actor.userId });
    return reply.code(204).send();
  });

  app.get('/assignments/:assignmentId/eligibility', { preHandler: adminOnly, schema: { response: { 200: eligibilityResponse }, params } },
    async (request) => getAssignmentEligibility(db, request.params));
};
