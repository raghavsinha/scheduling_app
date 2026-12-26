import { DatabaseClient } from '../../database/database-client.type';
import { User } from '../../domain/user.model';
import { Store } from '../../domain/store.model';
import { UserType } from '../../domain/store-user.model';
import { NotFoundError } from '../../common/errors/not-found.error';
import { mapStore } from '../stores/store.mapper';

export interface Me {
  user: User;
  /** Active memberships only: these are the stores the caller can open. */
  memberships: Array<{ store: Store; userType: UserType; joinedAt: string }>;
}

export interface GetMeInput { userId: string; }

export async function getMe(db: DatabaseClient, input: GetMeInput): Promise<Me> {
  const user = await db.user.findUnique({
    where: { id: input.userId },
    include: { storeMemberships: { where: { archivedAt: null }, include: { store: true }, orderBy: { store: { name: 'asc' } } } },
  });
  if (!user) throw new NotFoundError('User not found.');
  return {
    user: { id: user.id, name: user.name, email: user.email, phoneNumber: user.phoneNumber, createdAt: user.createdAt.toISOString() },
    memberships: user.storeMemberships.map(m => ({
      store: mapStore(m.store), userType: m.userType, joinedAt: m.joinedAt.toISOString(),
    })),
  };
}
