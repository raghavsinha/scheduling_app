import { DatabaseClient } from '../../database/database-client.type';
import { AvailabilityPeriod } from '../../domain/availability.model';
import { availabilityAlert } from '../../notifications/alerts';
import { mapAvailabilityPeriod } from './availability-period.mapper';
import { requirePeriod } from './availability-period.utils';
export interface OpenAvailabilityPeriodInput {storeId: string; availabilityPeriodId: string; actorUserId?: string}
/** Opening a closed period sends everyone an availability request. */
export async function openAvailabilityPeriod(db: DatabaseClient, input: OpenAvailabilityPeriodInput): Promise<AvailabilityPeriod> {
  const current = await requirePeriod(db, input.storeId, input.availabilityPeriodId);
  return db.$transaction(async (tx) => {
    const opened = await tx.availabilityPeriod.updateMany({where: {id: current.id, isOpen: false}, data: {isOpen: true}});
    if (opened.count === 1 && input.actorUserId) await availabilityAlert(tx, {storeId: input.storeId, period: current, actorUserId: input.actorUserId});
    return mapAvailabilityPeriod(await tx.availabilityPeriod.findUniqueOrThrow({where: {id: current.id}}));
  });
}
