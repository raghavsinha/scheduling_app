import { DatabaseClient } from '../../database/database-client.type';
import { ValidationError } from '../../common/errors/validation.error';
import { availabilityAlert } from '../../notifications/alerts';
import { memberIds } from '../../notifications/notify';
import { requirePeriod } from './availability-period.utils';

/**
 * Manual reminder to active members who haven't sent availability for an open period.
 * `userIds` narrows it to chosen people (anyone in it who already answered is skipped).
 */
export async function sendAvailabilityReminders(db: DatabaseClient, input: {
  storeId: string; availabilityPeriodId: string; actorUserId: string; userIds?: string[];
}): Promise<{ userIds: string[] }> {
  const period = await requirePeriod(db, input.storeId, input.availabilityPeriodId);
  if (!period.isOpen) throw new ValidationError('Open the period before sending reminders.');
  const answered = new Set((await db.userAvailability.findMany({ where: { availabilityPeriodId: period.id }, select: { userId: true } })).map((u) => u.userId));
  const missing = (await memberIds(db, input.storeId)).filter((id) => !answered.has(id) && (!input.userIds || input.userIds.includes(id)));
  const userIds = await db.$transaction((tx) => availabilityAlert(tx, { storeId: input.storeId, period, actorUserId: input.actorUserId, reminderFor: missing }));
  return { userIds };
}
