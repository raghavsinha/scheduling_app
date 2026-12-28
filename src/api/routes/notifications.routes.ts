import { z } from 'zod';
import { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { RouteOptions } from '../app';
import { countResponse, messageAudience, messageResponse, noContent, notificationResponse } from '../responses';
import { adminOnly } from '../auth';
import { id, storeParams } from '../schemas';
import { countUnreadNotifications, dismissNotification, listNotifications, markAllNotificationsRead, markNotificationRead } from '../../handlers/notifications/notification.handlers';
import { listMessages, sendMessage } from '../../handlers/notifications/message.handlers';

const params = storeParams.extend({ notificationId: id });
const limit = z.coerce.number().int().min(1).max(200).optional();

/**
 * /stores/:storeId/notifications — the caller's own notifications (unread, read; dismissed ones are gone).
 * /stores/:storeId/messages — admins write messages to members (the blank alert type) and see what was sent.
 */
export const notificationRoutes: FastifyPluginAsyncZod<RouteOptions> = async (app, { db }) => {
  const who = (request: { params: { storeId: string }; actor: { userId: string } }) => ({ storeId: request.params.storeId, userId: request.actor.userId });

  app.get('/notifications', { schema: { response: { 200: z.array(notificationResponse) }, params: storeParams,
    querystring: z.object({ state: z.enum(['UNREAD', 'READ']).optional(), limit }) } },
  async (request) => listNotifications(db, { ...who(request), ...request.query }));

  app.get('/notifications/unread-count', { schema: { response: { 200: countResponse }, params: storeParams } },
    async (request) => countUnreadNotifications(db, who(request)));

  app.post('/notifications/read-all', { schema: { response: { 200: countResponse }, params: storeParams } },
    async (request) => markAllNotificationsRead(db, who(request)));

  app.post('/notifications/:notificationId/read', { schema: { response: { 200: notificationResponse }, params } },
    async (request) => markNotificationRead(db, { ...who(request), notificationId: request.params.notificationId }));

  app.delete('/notifications/:notificationId', { schema: { response: { 204: noContent }, params } }, async (request, reply) => {
    await dismissNotification(db, { ...who(request), notificationId: request.params.notificationId });
    return reply.code(204).send();
  });

  app.post('/messages', { preHandler: adminOnly, schema: { response: { 201: messageResponse }, params: storeParams,
    body: z.object({ subject: z.string(), body: z.string(), audience: messageAudience, userIds: z.array(id).optional(), workTypeIds: z.array(id).optional(), copyToSender: z.boolean().optional() }) } },
  async (request, reply) => reply.code(201).send(await sendMessage(db, { storeId: request.params.storeId, senderUserId: request.actor.userId, ...request.body })));

  app.get('/messages', { preHandler: adminOnly, schema: { response: { 200: z.array(messageResponse) }, params: storeParams, querystring: z.object({ limit }) } },
    async (request) => listMessages(db, { storeId: request.params.storeId, limit: request.query.limit }));
};
