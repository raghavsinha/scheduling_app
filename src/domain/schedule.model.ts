import { DayType, ISODate, ISOTimestamp, LocalTime, UUID } from './common.types';
import { WorkType } from './work-type.model';
import { ShiftType } from './shift-type.model';

export type ScheduleStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export interface ShiftAssignment {
  id: UUID;
  userId: UUID | null;
  workType: WorkType;
  shiftType: ShiftType | null;
  startTime: LocalTime;
  endTime: LocalTime;
  assignedBy: UUID | null;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}
export interface ScheduleDay {
  id: UUID;
  date: ISODate;
  dayOfWeek: DayType;
  adminNotes: string | null;
  employeeNotes: string | null;
  assignments: ShiftAssignment[];
}
export interface ScheduleWeek {
  id: UUID;
  weekStartDate: ISODate;
  weeklyTemplateId: UUID | null;
  days: ScheduleDay[];
}
/** A released revision, without its snapshot. */
export interface ScheduleRevisionInfo {
  number: number;
  note: string | null;
  publishedBy: UUID;
  publishedAt: ISOTimestamp;
}
/** The schedule's content: what a revision snapshot stores. */
export type ScheduleBody = Omit<Schedule, 'draftNote' | 'revision' | 'hasUnpublishedChanges'>;
export interface Schedule {
  id: UUID;
  storeId: UUID;
  status: ScheduleStatus;
  createdBy: UUID;
  publishedBy: UUID | null;
  publishedAt: ISOTimestamp | null;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
  weeks: ScheduleWeek[];
  /** Note for the next revision (admins only; null for everyone else). */
  draftNote: string | null;
  /** The latest released revision; null until first published. */
  revision: ScheduleRevisionInfo | null;
  /** True when the working copy differs from what employees see (admins only). */
  hasUnpublishedChanges: boolean;
}
