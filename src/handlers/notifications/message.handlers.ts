import { NotificationState, NotificationType, UserType } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { ValidationError } from '../../common/errors/validation.error';
import { memberIds, notify } from '../../notifications/notify';

export type MessageAudience = 'ALL' | 'ADMINS' | 'EMPLOYEES' | 'USERS' | 'WORK_TYPES';
export interface MessageView {
  id: string; senderUserId: string; subject: string; body: string; audience: MessageAudience; audienceIds: string[]; createdAt: string;
  recipients: number; read: number; dismissed: number;
}

/**
 * The blank alert type: an admin writes a subject and body, and each recipient gets it as a
 * notification and an email (replies go to the admin's address). The sender gets no copy.
 * WORK_TYPES reaches every active member qualified for any of the chosen (unarchived) work types.
 * copyToSender also sends it to the sender; their copy isn't counted in recipients or read.
 */
export async function sendMessage(db: DatabaseClient, input: {
  storeId: string; senderUserId: string; subject: string; body: string; audience: MessageAudience; userIds?: string[]; workTypeIds?: string[]; copyToSender?: boolean;
}): Promise<MessageView> {
  const subject = input.subject.trim(), body = input.body.trim();
  if (!subject || !body) throw new ValidationError('A message needs a subject and a body.');
  if (input.audience === 'USERS' && !input.userIds?.length) throw new ValidationError('Choose at least one person.');
  if (input.audience === 'WORK_TYPES' && !input.workTypeIds?.length) throw new ValidationError('Choose at least one work type.');
  const audienceIds = [...new Set(input.audience === 'USERS' ? input.userIds! : input.audience === 'WORK_TYPES' ? input.workTypeIds! : [])];
  let recipients: string[];
  if (input.audience === 'USERS') recipients = audienceIds;
  else if (input.audience === 'WORK_TYPES') {
    const found = await db.workType.count({ where: { id: { in: audienceIds }, storeId: input.storeId, archived: false } });
    if (found !== audienceIds.length) throw new ValidationError('Work types must belong to this store and not be archived.');
    recipients = (await db.storeUserWorkType.findMany({ where: { storeId: input.storeId, workTypeId: { in: audienceIds } }, select: { userId: true } })).map((q) => q.userId);
  } else recipients = await memberIds(db, input.storeId, input.audience === 'ADMINS' ? UserType.ADMIN : input.audience === 'EMPLOYEES' ? UserType.EMPLOYEE : undefined);
  return db.$transaction(async (tx) => {
    const message = await tx.message.create({ data: { storeId: input.storeId, senderUserId: input.senderUserId, subject, body, audience: input.audience, audienceIds } });
    const others = recipients.filter((id) => id !== input.senderUserId);
    const sent = await notify(tx, { storeId: input.storeId, type: NotificationType.MESSAGE,
      recipientUserIds: input.copyToSender ? [...others, input.senderUserId] : others,
      title: subject, body, messageId: message.id, data: { messageId: message.id } });
    const count = sent.filter((id) => id !== input.senderUserId).length;
    if (!sent.length) throw new ValidationError(input.audience === 'WORK_TYPES' ? 'Nobody else is qualified for those work types.' : 'None of the chosen people are active members of this store.');
    return { id: message.id, senderUserId: message.senderUserId, subject, body, audience: input.audience, audienceIds, createdAt: message.createdAt.toISOString(), recipients: count, read: 0, dismissed: 0 };
  });
}

/** Messages sent in this store, newest first, with how many recipients have read or dismissed each. */
export async function listMessages(db: DatabaseClient, input: { storeId: string; limit?: number }): Promise<MessageView[]> {
  const messages = await db.message.findMany({ where: { storeId: input.storeId }, orderBy: { createdAt: 'desc' }, take: Math.min(input.limit ?? 50, 200) });
  const counts = await db.notification.groupBy({ by: ['messageId', 'state'], where: { messageId: { in: messages.map((m) => m.id) } }, _count: { _all: true } });
  // The senders' own copies (Send me a copy) are taken back out, so the numbers are about the team.
  const own = messages.length ? await db.notification.findMany({ where: { OR: messages.map((m) => ({ messageId: m.id, recipientUserId: m.senderUserId })) }, select: { messageId: true, state: true } }) : [];
  const count = (id: string, states: NotificationState[]) => counts.filter((c) => c.messageId === id && states.includes(c.state)).reduce((n, c) => n + c._count._all, 0)
    - own.filter((o) => o.messageId === id && states.includes(o.state)).length;
  return messages.map((m) => ({
    id: m.id, senderUserId: m.senderUserId, subject: m.subject, body: m.body, audience: m.audience as MessageAudience, audienceIds: m.audienceIds, createdAt: m.createdAt.toISOString(),
    recipients: count(m.id, [NotificationState.UNREAD, NotificationState.READ, NotificationState.DISMISSED]),
    // Dismissed ones were seen too.
    read: count(m.id, [NotificationState.READ, NotificationState.DISMISSED]),
    dismissed: count(m.id, [NotificationState.DISMISSED]),
  }));
}
