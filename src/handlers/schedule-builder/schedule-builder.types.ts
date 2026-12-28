import { Schedule } from '../../domain/schedule.model';

export type EligibilityReason = 'NOT_ACTIVE_MEMBER' | 'NOT_QUALIFIED' | 'OUTSIDE_AVAILABILITY' | 'OVERLAPPING_ASSIGNMENT';
export interface EligibilityCandidate {
  userId: string;
  name: string;
  email: string;
  phoneNumber: string | null;
  qualified: boolean;
  available: boolean;
  preferred: boolean;
  overlapping: boolean;
  eligible: boolean;
  score: number;
  /** Shifts a week they asked for in the availability period covering this day, fewest and most; null on a side they left open or when they didn't answer. */
  preferredMinShifts: number | null;
  preferredMaxShifts: number | null;
  reasons: EligibilityReason[];
}
export interface ScheduleBuilderView {
  schedule: Schedule;
  employees: Array<{userId:string;name:string;email:string;phoneNumber:string|null;userType:'ADMIN'|'EMPLOYEE'}>;
}
export interface ScheduleValidationIssue {
  code: 'UNFILLED_ASSIGNMENT'|'WORK_TYPE_NOT_ALLOWED'|'EMPLOYEE_NOT_ACTIVE'|'EMPLOYEE_NOT_QUALIFIED'|'OVERLAPPING_ASSIGNMENTS'|'OUTSIDE_AVAILABILITY'|'EMPLOYEE_NOT_PREFERRED';
  level: 'ERROR'|'WARNING';
  message: string;
  assignmentId: string;
  userId: string | null;
}
export interface ScheduleValidationResult { valid: boolean; errors: ScheduleValidationIssue[]; warnings: ScheduleValidationIssue[]; }
