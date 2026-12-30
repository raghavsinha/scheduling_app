import { z } from 'zod';
import { CoverRequestStatus, CoverRequestType } from '@prisma/client';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { coverCandidatesResponse, coverRequestResponse, coverValidationResponse } from '../responses';
import { id, storeParams } from '../schemas';
import { listCoverRequests } from '../../handlers/cover-requests/list-cover-requests.handler';
import { getCoverRequest } from '../../handlers/cover-requests/get-cover-request.handler';
import { validateCoverRequest } from '../../handlers/cover-requests/validate-cover-request.handler';
import { getCoverCandidates } from '../../handlers/cover-requests/get-cover-candidates.handler';
import { createCoverRequest } from '../../handlers/cover-requests/create-cover-request.handler';
import { acceptCoverRequest } from '../../handlers/cover-requests/accept-cover-request.handler';
import { declineCoverRequest } from '../../handlers/cover-requests/decline-cover-request.handler';
import { redirectCoverRequest } from '../../handlers/cover-requests/redirect-cover-request.handler';
import { makeCoverRequestOpen } from '../../handlers/cover-requests/make-cover-request-open.handler';
import { cancelCoverRequest } from '../../handlers/cover-requests/cancel-cover-request.handler';
import { approveCoverRequest, rejectCoverRequest } from '../../handlers/cover-requests/review-cover-request.handler';
import { expireCoverRequests } from '../../handlers/cover-requests/cover-request.utils';
import { adminOnly } from '../auth';

const params = storeParams.extend({ coverRequestId: id });
const requestType = z.enum(CoverRequestType);
/** The requester is always the caller; it is never taken from the body. */
const draft = z.object({ shiftAssignmentId: id, requestType, coveringUserId: id.optional(), swapAssignmentId: id.optional() });

/**
 * /stores/:storeId/cover-requests — any member. The handlers decide who may act on each
 * request (requester, recipient, any qualified employee, or an admin for viewing).
 */
export const coverRequestRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  // Unresolved requests expire at the end of the shift's day (store time zone); apply that before anything reads or acts.
  app.addHook('preHandler', async (request) => { await expireCoverRequests(db, (request.params as { storeId: string }).storeId); });

  app.get('/cover-requests', { schema: { response: { 200: z.array(coverRequestResponse) }, params: storeParams, querystring: z.object({
    mode: z.enum(['MY_REQUESTS', 'AVAILABLE', 'ADMIN']).default('MY_REQUESTS'),
    status: z.enum(CoverRequestStatus).optional(), requestType: requestType.optional() }) } },
  async (request) => listCoverRequests(db, { storeId: request.params.storeId, actorUserId: request.actor.userId, ...request.query }));

  // For the shift's owner: who can take it outright (nobody else), and who's suggested.
  app.get('/cover-requests/candidates', { schema: { response: { 200: coverCandidatesResponse }, params: storeParams, querystring: z.object({ shiftAssignmentId: id }) } },
    async (request) => getCoverCandidates(db, { storeId: request.params.storeId, requestingUserId: request.actor.userId, ...request.query }));

  app.get('/cover-requests/:coverRequestId', { schema: { response: { 200: coverRequestResponse }, params } },
    async (request) => getCoverRequest(db, { ...request.params, actorUserId: request.actor.userId }));

  // Preflight: what would happen, with warnings, without creating anything.
  app.post('/cover-requests/validate', { schema: { response: { 200: coverValidationResponse }, params: storeParams, body: draft } },
    async (request) => validateCoverRequest(db, { storeId: request.params.storeId, requestingUserId: request.actor.userId, ...request.body }));

  app.post('/cover-requests', { schema: { response: { 201: coverRequestResponse }, params: storeParams, body: draft } },
    async (request, reply) => reply.code(201).send(await createCoverRequest(db, {
      storeId: request.params.storeId, requestingUserId: request.actor.userId, ...request.body })));

  const actions = { accept: acceptCoverRequest, decline: declineCoverRequest, open: makeCoverRequestOpen, cancel: cancelCoverRequest };
  for (const [action, handler] of Object.entries(actions)) {
    app.post(`/cover-requests/:coverRequestId/${action}`, { schema: { response: { 200: coverRequestResponse }, params } },
      async (request) => handler(db, { ...request.params, actorUserId: request.actor.userId }));
  }

  // Stores that require approval: an accepted request waits for an admin.
  const reviews = { approve: approveCoverRequest, reject: rejectCoverRequest };
  for (const [action, handler] of Object.entries(reviews)) {
    app.post(`/cover-requests/:coverRequestId/${action}`, { preHandler: adminOnly, schema: { response: { 200: coverRequestResponse }, params } },
      async (request) => handler(db, { ...request.params, actorUserId: request.actor.userId }));
  }

  app.post('/cover-requests/:coverRequestId/redirect', { schema: { response: { 200: coverRequestResponse }, params,
    body: z.object({ coveringUserId: id, requestType, swapAssignmentId: id.optional() }) } },
  async (request) => redirectCoverRequest(db, { ...request.params, ...request.body, actorUserId: request.actor.userId }));
};
