import { NotificationState, NotificationType, UserType } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { ValidationError } from '../../common/errors/validation.error';
import { memberIds, notify } from '../../notifications/notify';

export type MessageAudience = 'ALL' | 'ADMINS' | 'EMPLOYEES' | 'USERS';
export interface MessageView {
  id: string; senderUserId: string; subject: string; body: string; audience: MessageAudience; createdAt: string;
  recipients: number; read: number; dismissed: number;
}

/**
 * The blank alert type: an admin writes a subject and body, and each recipient gets it as a
 * notification and an email (replies go to the admin's address). The sender gets no copy.
 */
export async function sendMessage(db: DatabaseClient, input: {
  storeId: string; senderUserId: string; subject: string; body: string; audience: MessageAudience; userIds?: string[];
}): Promise<MessageView> {
  const subject = input.subject.trim(), body = input.body.trim();
  if (!subject || !body) throw new ValidationError('A message needs a subject and a body.');
  if (input.audience === 'USERS' && !input.userIds?.length) throw new ValidationError('Choose at least one person.');
  const recipients = input.audience === 'USERS' ? input.userIds!
    : await memberIds(db, input.storeId, input.audience === 'ADMINS' ? UserType.ADMIN : input.audience === 'EMPLOYEES' ? UserType.EMPLOYEE : undefined);
  return db.$transaction(async (tx) => {
    const message = await tx.message.create({ data: { storeId: input.storeId, senderUserId: input.senderUserId, subject, body, audience: input.audience } });
    const sent = await notify(tx, { storeId: input.storeId, type: NotificationType.MESSAGE, recipientUserIds: recipients, exceptUserId: input.senderUserId,
      title: subject, body, messageId: message.id, data: { messageId: message.id } });
    if (!sent.length) throw new ValidationError('None of the chosen people are active members of this store.');
    return { id: message.id, senderUserId: message.senderUserId, subject, body, audience: input.audience, createdAt: message.createdAt.toISOString(), recipients: sent.length, read: 0, dismissed: 0 };
  });
}

/** Messages sent in this store, newest first, with how many recipients have read or dismissed each. */
export async function listMessages(db: DatabaseClient, input: { storeId: string; limit?: number }): Promise<MessageView[]> {
  const messages = await db.message.findMany({ where: { storeId: input.storeId }, orderBy: { createdAt: 'desc' }, take: Math.min(input.limit ?? 50, 200) });
  const counts = await db.notification.groupBy({ by: ['messageId', 'state'], where: { messageId: { in: messages.map((m) => m.id) } }, _count: { _all: true } });
  const count = (id: string, states: NotificationState[]) => counts.filter((c) => c.messageId === id && states.includes(c.state)).reduce((n, c) => n + c._count._all, 0);
  return messages.map((m) => ({
    id: m.id, senderUserId: m.senderUserId, subject: m.subject, body: m.body, audience: m.audience as MessageAudience, createdAt: m.createdAt.toISOString(),
    recipients: count(m.id, [NotificationState.UNREAD, NotificationState.READ, NotificationState.DISMISSED]),
    // Dismissed ones were seen too.
    read: count(m.id, [NotificationState.READ, NotificationState.DISMISSED]),
    dismissed: count(m.id, [NotificationState.DISMISSED]),
  }));
}
