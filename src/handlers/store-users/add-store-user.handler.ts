import { UserType } from '@prisma/client';

import { DatabaseClient } from '../../database/database-client.type';
import { StoreUser } from '../../domain/store-user.model';

import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';

import { mapStoreUser, storeUserInclude } from './store-user.mapper';
import { normalizeEmail } from '../users/user.utils';

export interface AddStoreUserInput {
  storeId: string;
  /** Who to add. Matched case-insensitively; a new, not-yet-signed-in user is created if no one has it. */
  email: string;
  /** Display name for a newly created user. Ignored when the email already belongs to someone. */
  name?: string;
  userType: UserType;
}

export async function addStoreUser(
  db: DatabaseClient,
  input: AddStoreUserInput,
): Promise<StoreUser> {
  const store = await db.store.findUnique({
    where: {
      id: input.storeId,
    },
  });

  if (!store) {
    throw new NotFoundError('Store not found.');
  }

  const email = normalizeEmail(input.email);
  // An invite: the row links to a Cognito account the first time someone signs in with this verified email.
  const user = await db.user.upsert({
    where: { email },
    update: {},
    create: { email, name: input.name?.trim() || email.split('@')[0] },
  });

  const existing = await db.storeUser.findUnique({
    where: {
      storeId_userId: {
        storeId: input.storeId,
        userId: user.id,
      },
    },
  });

  if (existing) {
    throw new ConflictError(
      'User is already a member of this store.',
    );
  }

  await db.storeUser.create({
    data: {
      storeId: input.storeId,
      userId: user.id,
      userType: input.userType,
    },
  });

  const created = await db.storeUser.findUniqueOrThrow({
    where: {
      storeId_userId: {
        storeId: input.storeId,
        userId: user.id,
      },
    },
    include: storeUserInclude,
  });

  return mapStoreUser(created as any);
}
