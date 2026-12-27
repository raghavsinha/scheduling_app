import type { Member } from '@/app/data';
import { formatDay } from '@/lib/dates';
import type { Assignment, Day, Issue } from './api';

export const personName = (people: Member[], userId: string | null) => (userId && people.find((p) => p.userId === userId)?.user.name) || 'Someone';

/** An issue in plain words, e.g. "Carol Patel isn't qualified as a Teamaker." */
export function describeIssue(issue: Issue, slot: Assignment | undefined, people: Member[]) {
  const name = personName(people, issue.userId);
  const role = slot?.workType.name ?? 'this role';
  switch (issue.code) {
    case 'UNFILLED_ASSIGNMENT': return 'Nobody is assigned.';
    case 'WORK_TYPE_NOT_ALLOWED': return `${slot?.shiftType?.name ?? 'This shift'} doesn't normally take a ${role}.`;
    case 'EMPLOYEE_NOT_ACTIVE': return `${name} is no longer on the team.`;
    case 'EMPLOYEE_NOT_QUALIFIED': return `${name} isn't qualified as a ${role}.`;
    case 'OVERLAPPING_ASSIGNMENTS': return `${name} has another shift at the same time.`;
    case 'OUTSIDE_AVAILABILITY': return `${name} said they can't work then.`;
    case 'EMPLOYEE_NOT_PREFERRED': return `${name} didn't pick this shift.`;
  }
}
export const slotLabel = (slot: Assignment, day: Day) => `${formatDay(day.date)} · ${slot.shiftType?.name ?? 'Extra shift'} · ${slot.workType.name}`;
