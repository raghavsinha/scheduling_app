import { DatabaseClient } from '../../database/database-client.type';
import { StoreUser } from '../../domain/store-user.model';
import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { mapStoreUser, storeUserInclude } from './store-user.mapper';
import { sendInvite } from './add-store-user.handler';

/**
 * Brings back a removed member with their old role and qualifications: the same person and
 * membership, so their past shifts stay theirs. They're told the way an invite is (an email with
 * Accept invite if they never signed up, otherwise Open {store}).
 */
export async function restoreStoreUser(db: DatabaseClient, input: { storeId: string; userId: string; actorUserId?: string }): Promise<StoreUser> {
  const membership = await db.storeUser.findUnique({
    where: { storeId_userId: { storeId: input.storeId, userId: input.userId } }, include: { store: true },
  });
  if (!membership) throw new NotFoundError('Store user not found.');
  if (!membership.archivedAt) throw new ConflictError('They are already an active member.');
  const restored = await db.storeUser.update({
    where: { storeId_userId: { storeId: input.storeId, userId: input.userId } },
    data: { archivedAt: null }, include: storeUserInclude,
  });
  await sendInvite(db, { storeId: input.storeId, storeName: membership.store.name, userId: input.userId, userType: membership.userType, invitedByUserId: input.actorUserId, back: true });
  return mapStoreUser(restored as any);
}
