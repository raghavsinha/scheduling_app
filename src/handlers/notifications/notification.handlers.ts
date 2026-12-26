import { Notification, NotificationState, Prisma } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { NotFoundError } from '../../common/errors/not-found.error';

/** In-app notifications: each person sees only their own, per store. Dismissed ones are gone for good. */
export interface NotificationView {
  id: string; type: Notification['type']; title: string; body: string; data: Prisma.JsonValue;
  state: NotificationState; createdAt: string; readAt: string | null;
}
const view = (n: Notification): NotificationView => ({
  id: n.id, type: n.type, title: n.title, body: n.body, data: n.data ?? null,
  state: n.state, createdAt: n.createdAt.toISOString(), readAt: n.readAt?.toISOString() ?? null,
});

type Who = { storeId: string; userId: string };

export async function listNotifications(db: DatabaseClient, input: Who & { state?: 'UNREAD' | 'READ'; limit?: number }): Promise<NotificationView[]> {
  const rows = await db.notification.findMany({
    where: { storeId: input.storeId, recipientUserId: input.userId, state: input.state ?? { not: NotificationState.DISMISSED } },
    orderBy: { createdAt: 'desc' }, take: Math.min(input.limit ?? 50, 200),
  });
  return rows.map(view);
}

export async function countUnreadNotifications(db: DatabaseClient, input: Who): Promise<{ count: number }> {
  return { count: await db.notification.count({ where: { storeId: input.storeId, recipientUserId: input.userId, state: NotificationState.UNREAD } }) };
}

export async function markNotificationRead(db: DatabaseClient, input: Who & { notificationId: string }): Promise<NotificationView> {
  const where = { id: input.notificationId, storeId: input.storeId, recipientUserId: input.userId, state: { not: NotificationState.DISMISSED } };
  await db.notification.updateMany({ where: { ...where, state: NotificationState.UNREAD }, data: { state: NotificationState.READ, readAt: new Date() } });
  const n = await db.notification.findFirst({ where });
  if (!n) throw new NotFoundError('Notification not found.');
  return view(n);
}

export async function markAllNotificationsRead(db: DatabaseClient, input: Who): Promise<{ count: number }> {
  const result = await db.notification.updateMany({ where: { storeId: input.storeId, recipientUserId: input.userId, state: NotificationState.UNREAD },
    data: { state: NotificationState.READ, readAt: new Date() } });
  return { count: result.count };
}

export async function dismissNotification(db: DatabaseClient, input: Who & { notificationId: string }): Promise<void> {
  const result = await db.notification.updateMany({ where: { id: input.notificationId, storeId: input.storeId, recipientUserId: input.userId, state: { not: NotificationState.DISMISSED } },
    data: { state: NotificationState.DISMISSED, dismissedAt: new Date() } });
  if (result.count !== 1) throw new NotFoundError('Notification not found.');
}
