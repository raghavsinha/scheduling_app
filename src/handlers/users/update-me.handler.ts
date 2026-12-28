import { DatabaseClient } from '../../database/database-client.type';
import { getMe, Me } from './get-me.handler';

/**
 * The caller changes their own name. There's one user row per person, so it shows in every store
 * they belong to. Nobody else can change it: admins only set a placeholder when inviting.
 */
export async function updateMe(db: DatabaseClient, input: { userId: string; name: string }): Promise<Me> {
  await db.user.update({ where: { id: input.userId }, data: { name: input.name } });
  return getMe(db, { userId: input.userId });
}
