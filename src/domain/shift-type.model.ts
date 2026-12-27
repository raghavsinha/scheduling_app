import { DayType, LocalTime, UUID } from './common.types';

export interface ShiftTypeDayTime {
  dayOfWeek: DayType;
  startTime: LocalTime;
  endTime: LocalTime;
}
export interface ShiftType {
  id: UUID;
  storeId: UUID;
  name: string;
  description: string | null;
  archived: boolean;
  dayTimes: ShiftTypeDayTime[];
}
/** A shift type as its own endpoints return it, with the work types allowed to staff it. */
export interface ShiftTypeDetail extends ShiftType {
  workTypeIds: UUID[];
}
