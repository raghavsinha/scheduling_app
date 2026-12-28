import { NotificationType } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { sendInvite } from './add-store-user.handler';

/** How soon the same person can be sent another invite: guards against double clicks and an inbox full of copies. */
export const RESEND_AFTER_MINUTES = 5;

/**
 * Sends the invite again to an active member who hasn't created their account yet (a lost or
 * expired email). Once they've signed up there's nothing to accept, so it's refused.
 */
export async function resendInvite(db: DatabaseClient, input: { storeId: string; userId: string; actorUserId: string }): Promise<void> {
  const membership = await db.storeUser.findUnique({
    where: { storeId_userId: { storeId: input.storeId, userId: input.userId } }, include: { user: true, store: true },
  });
  if (!membership || membership.archivedAt) throw new NotFoundError('Member not found.');
  if (membership.user.cognitoSub) throw new ConflictError('They have already joined, so there is no invite to resend.');
  const recent = await db.notification.findFirst({
    where: { storeId: input.storeId, recipientUserId: input.userId, type: NotificationType.MEMBER_ADDED,
      createdAt: { gt: new Date(Date.now() - RESEND_AFTER_MINUTES * 60_000) } },
  });
  if (recent) throw new ConflictError(`An invite went to them in the last ${RESEND_AFTER_MINUTES} minutes. Give it a few minutes, and ask them to check spam.`);
  await sendInvite(db, { storeId: input.storeId, storeName: membership.store.name, userId: input.userId, userType: membership.userType, invitedByUserId: input.actorUserId });
}
