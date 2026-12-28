import { UserType } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { Store } from '../../domain/store.model';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { mapStore } from './store.mapper';
import { assertTimeZone } from '../shared';
import { MEMBER_COLOURS } from '../store-users/member-colour';

export interface CreateStoreInput {
  name: string;
  ownerUserId: string;
  timeZone?: string;
}

export async function createStore(db: DatabaseClient, input: CreateStoreInput): Promise<Store> {
  const name = input.name.trim();
  if (!name) throw new ValidationError('Store name is required.');
  const timeZone = input.timeZone === undefined ? undefined : assertTimeZone(input.timeZone);
  const owner = await db.user.findUnique({ where: { id: input.ownerUserId } });
  if (!owner) throw new NotFoundError('Owner user not found.');

  // A newly created store must always start with its owner as an active admin.
  const created = await db.$transaction(async tx => {
    const store = await tx.store.create({ data: { name, ownerUserId: input.ownerUserId, timeZone } });
    await tx.storeUser.create({ data: {
      storeId: store.id, userId: input.ownerUserId, userType: UserType.ADMIN, color: MEMBER_COLOURS[0],
    } });
    return store;
  });
  return mapStore(created);
}
