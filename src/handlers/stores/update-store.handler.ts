import { UserType } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { Store } from '../../domain/store.model';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { assertTimeZone, requireMembership } from '../shared';
import { mapStore } from './store.mapper';

export interface UpdateStoreInput {
  storeId: string; actorUserId: string;
  name?: string; timeZone?: string; coverApprovalRequired?: boolean;
}
/** Renaming is for the owner; the settings (time zone, cover approval) are for any admin. */
export async function updateStore(db: DatabaseClient, input: UpdateStoreInput): Promise<Store> {
  const store = await db.store.findUnique({ where: { id: input.storeId } });
  if (!store) throw new NotFoundError('Store not found.');
  const name = input.name?.trim();
  if (input.name !== undefined) {
    if (!name) throw new ValidationError('Store name is required.');
    if (store.ownerUserId !== input.actorUserId) throw new ValidationError('Only the store owner may rename the store.');
  }
  if (input.timeZone !== undefined || input.coverApprovalRequired !== undefined) {
    const member = await requireMembership(db, input.storeId, input.actorUserId);
    if (member.userType !== UserType.ADMIN) throw new ValidationError('Only a store admin may change store settings.');
  }
  return mapStore(await db.store.update({ where: { id: store.id }, data: {
    ...(name ? { name } : {}),
    ...(input.timeZone !== undefined ? { timeZone: assertTimeZone(input.timeZone) } : {}),
    ...(input.coverApprovalRequired !== undefined ? { coverApprovalRequired: input.coverApprovalRequired } : {}),
  } }));
}
