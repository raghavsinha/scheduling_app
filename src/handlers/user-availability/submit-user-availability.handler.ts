import { AvailabilityEntryMode, DayType } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { UserAvailability } from '../../domain/availability.model';
import { ValidationError } from '../../common/errors/validation.error';
import { mapUserAvailability, userAvailabilityInclude } from './user-availability.mapper';
import { DayInput, PreferenceInput, requireActiveMember, requireAvailabilityPeriod, validateDays, validatePreferenceQualifications, validatePreferences, validateUnavailableDates } from './user-availability.utils';

export interface SubmitUserAvailabilityInput {
  storeId: string;
  availabilityPeriodId: string;
  userId: string;
  /** Shifts a week they'd like: fewest and most. Either may be null. */
  preferredMinShifts?: number | null;
  preferredMaxShifts?: number | null;
  days?: DayInput[];
  preferredShifts?: PreferenceInput[];
  /** YYYY-MM-DD dates in the period the person can't work at all. */
  unavailableDates?: string[];
}

export async function submitUserAvailability(db:DatabaseClient,input:SubmitUserAvailabilityInput):Promise<UserAvailability> {
  const period=await requireAvailabilityPeriod(db,input.storeId,input.availabilityPeriodId);
  await requireActiveMember(db,input.storeId,input.userId);
  if(!period.isOpen) throw new ValidationError('Availability period is closed.');
  const min=input.preferredMinShifts ?? null, max=input.preferredMaxShifts ?? null;
  for(const n of [min,max]) if(n!==null && (!Number.isInteger(n) || n<0 || n>31)) throw new ValidationError('Preferred numbers of shifts must be whole numbers from 0 to 31.');
  if(min!==null && max!==null && min>max) throw new ValidationError('The fewest shifts can\'t be more than the most shifts.');
  if(period.entryMode===AvailabilityEntryMode.TIME && input.preferredShifts?.length) throw new ValidationError('This period accepts time ranges rather than shift preferences.');
  if(period.entryMode===AvailabilityEntryMode.SHIFT && input.days?.some(d=>d.ranges.length)) throw new ValidationError('This period accepts shift preferences rather than time ranges.');
  const ranges=validateDays(input.days ?? [],period.startDate,period.endDate);
  const preferences=(input.preferredShifts ?? []) as Array<{dayOfWeek:DayType;shiftTypeId:string}>;
  const unavailableDates=validateUnavailableDates(input.unavailableDates ?? [],period.startDate,period.endDate,ranges);
  if(period.entryMode===AvailabilityEntryMode.SHIFT) {
    await validatePreferences(db,input.storeId,preferences);
    await validatePreferenceQualifications(db,input.storeId,input.userId,preferences);
  }
  // A submission replaces the employee's prior submission for this period, including its child records.
  // Run all writes in a single transaction so partial replacements are never persisted.
  const row=await db.$transaction(async tx=>{
    const parent=await tx.userAvailability.upsert({
      where:{availabilityPeriodId_userId:{availabilityPeriodId:input.availabilityPeriodId,userId:input.userId}},
      create:{storeId:input.storeId,availabilityPeriodId:input.availabilityPeriodId,userId:input.userId,preferredMinShifts:min,preferredMaxShifts:max,unavailableDates},
      update:{preferredMinShifts:min,preferredMaxShifts:max,unavailableDates},
    });
    await tx.dayAvailability.deleteMany({where:{userAvailabilityId:parent.id}});
    await tx.availabilityShiftPreference.deleteMany({where:{userAvailabilityId:parent.id}});
    if(ranges.length) await tx.dayAvailability.createMany({data:ranges.map(r=>({storeId:input.storeId,userAvailabilityId:parent.id,...r}))});
    if(preferences.length) await tx.availabilityShiftPreference.createMany({data:preferences.map(p=>({storeId:input.storeId,userAvailabilityId:parent.id,...p}))});
    return tx.userAvailability.findUniqueOrThrow({where:{id:parent.id},include:userAvailabilityInclude});
  });
  return mapUserAvailability(row);
}
