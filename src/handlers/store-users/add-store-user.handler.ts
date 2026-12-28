import { NotificationType, UserType } from '@prisma/client';

import { DatabaseClient } from '../../database/database-client.type';
import { StoreUser } from '../../domain/store-user.model';

import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';

import { pickMemberColour } from './member-colour';
import { mapStoreUser, storeUserInclude } from './store-user.mapper';
import { normalizeEmail } from '../users/user.utils';
import { notify } from '../../notifications/notify';

export interface AddStoreUserInput {
  storeId: string;
  /** Who to add. Matched case-insensitively; a new, not-yet-signed-in user is created if no one has it. */
  email: string;
  /** Display name for a newly created user. Ignored when the email already belongs to someone. */
  name?: string;
  userType: UserType;
  /** The admin doing it, named in the invite. */
  invitedByUserId?: string;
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

  if (existing && !existing.archivedAt) {
    throw new ConflictError(
      'User is already a member of this store.',
    );
  }

  if (existing) {
    // Someone removed earlier: bring back the same membership, so their history and qualifications carry on.
    await db.storeUser.update({
      where: { storeId_userId: { storeId: input.storeId, userId: user.id } },
      data: { archivedAt: null, userType: input.userType },
    });
  } else {
    await db.storeUser.create({
      data: {
        storeId: input.storeId,
        userId: user.id,
        userType: input.userType,
        color: await pickMemberColour(db, input.storeId),
      },
    });
  }

  const created = await db.storeUser.findUniqueOrThrow({
    where: {
      storeId_userId: {
        storeId: input.storeId,
        userId: user.id,
      },
    },
    include: storeUserInclude,
  });

  await sendInvite(db, { storeId: input.storeId, storeName: store.name, userId: user.id, userType: input.userType, invitedByUserId: input.invitedByUserId, back: !!existing });

  return mapStoreUser(created as any);
}

/** The invite: a notification, so also an email with a button to accept it (see notifications/outbox.ts). */
export async function sendInvite(db: DatabaseClient, input: { storeId: string; storeName: string; userId: string; userType: UserType; invitedByUserId?: string; back?: boolean }) {
  const inviter = input.invitedByUserId ? await db.user.findUnique({ where: { id: input.invitedByUserId }, select: { name: true } }) : null;
  const role = input.userType === UserType.ADMIN ? 'an admin' : 'a team member';
  await notify(db, {
    storeId: input.storeId, type: NotificationType.MEMBER_ADDED, recipientUserIds: [input.userId],
    title: input.back ? `Welcome back to ${input.storeName}` : `You're invited to ${input.storeName}`,
    body: `${inviter?.name ?? 'An admin'} added you ${input.back ? 'back ' : ''}to ${input.storeName} as ${role}. Your schedule, shift trades and messages from the team will be here.`,
    data: { storeId: input.storeId },
  });
}
