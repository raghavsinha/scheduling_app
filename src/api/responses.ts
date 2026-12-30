import { z } from 'zod';
import { CoverRequestStatus, CoverRequestType, ScheduleStatus, UserType, AvailabilityEntryMode, NotificationState, NotificationType } from '@prisma/client';
import { DayType } from '../domain/common.types';

/**
 * Response schemas: the API's output contract. Every route declares one per success status,
 * and Fastify validates each response against it while serializing. Objects are strict, so a
 * mapper that adds, drops or renames a field fails loudly (as a 500, logged) instead of the
 * change silently reaching clients. These mirror src/domain/*.model.ts and the handler view types.
 */
const uuid = z.uuid();
const timestamp = z.iso.datetime();
const date = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const day = z.enum(DayType);
const s = z.strictObject;

export const healthResponse = s({ status: z.literal('ok') });
/** For 204 routes: no body. */
export const noContent = z.void();

export const userResponse = s({
  id: uuid, name: z.string(), email: z.string(), phoneNumber: z.string().nullable(), createdAt: timestamp,
});

export const storeResponse = s({ id: uuid, name: z.string(), ownerUserId: uuid, createdAt: timestamp, timeZone: z.string(), coverApprovalRequired: z.boolean() });

export const meResponse = s({
  user: userResponse,
  memberships: z.array(s({ store: storeResponse, userType: z.enum(UserType), joinedAt: timestamp })),
});

export const workTypeResponse = s({
  id: uuid, storeId: uuid, name: z.string(), description: z.string().nullable(), displayOrder: z.number().int(), archived: z.boolean(),
});

export const storeUserResponse = s({
  storeId: uuid, userId: uuid, userType: z.enum(UserType), joinedAt: timestamp, archivedAt: timestamp.nullable(), signedUp: z.boolean(),
  /** Their colour in this store, "#rrggbb". */
  color: z.string(),
  user: userResponse, workTypes: z.array(workTypeResponse),
});

export const shiftTypeResponse = s({
  id: uuid, storeId: uuid, name: z.string(), description: z.string().nullable(), archived: z.boolean(),
  dayTimes: z.array(s({ dayOfWeek: day, startTime: time, endTime: time })),
});

/** The shift-type endpoints add the allowed work types; schedules embed the plain shape. */
export const shiftTypeDetailResponse = shiftTypeResponse.extend({ workTypeIds: z.array(uuid) });

export const weeklyTemplateResponse = s({
  id: uuid, storeId: uuid, name: z.string(), isDefault: z.boolean(), archived: z.boolean(),
  requirements: z.array(s({ id: uuid, dayOfWeek: day, shiftTypeId: uuid, workTypeId: uuid, requiredCount: z.number().int() })),
  createdAt: timestamp, updatedAt: timestamp,
});

export const availabilityPeriodResponse = s({
  id: uuid, storeId: uuid, startDate: date, endDate: date, entryMode: z.enum(AvailabilityEntryMode), isOpen: z.boolean(),
});

export const userAvailabilityResponse = s({
  id: uuid, storeId: uuid, availabilityPeriodId: uuid, userId: uuid, preferredMinShifts: z.number().int().nullable(), preferredMaxShifts: z.number().int().nullable(),
  days: z.array(s({ date, ranges: z.array(s({ startTime: time, endTime: time })) })),
  preferredShifts: z.array(s({ dayOfWeek: day, shiftTypeId: uuid })),
  unavailableDates: z.array(date),
  createdAt: timestamp, updatedAt: timestamp,
});

export const assignmentResponse = s({
  id: uuid, userId: uuid.nullable(), workType: workTypeResponse, shiftType: shiftTypeResponse.nullable(),
  startTime: time, endTime: time, assignedBy: uuid.nullable(), createdAt: timestamp, updatedAt: timestamp,
});

export const revisionResponse = s({ number: z.number().int(), note: z.string().nullable(), publishedBy: uuid, publishedAt: timestamp });

export const scheduleResponse = s({
  id: uuid, storeId: uuid, status: z.enum(ScheduleStatus), createdBy: uuid, publishedBy: uuid.nullable(),
  publishedAt: timestamp.nullable(), createdAt: timestamp, updatedAt: timestamp,
  draftNote: z.string().nullable(), revision: revisionResponse.nullable(), hasUnpublishedChanges: z.boolean(),
  weeks: z.array(s({
    id: uuid, weekStartDate: date, weeklyTemplateId: uuid.nullable(),
    days: z.array(s({
      id: uuid, date, dayOfWeek: day, adminNotes: z.string().nullable(), employeeNotes: z.string().nullable(),
      assignments: z.array(assignmentResponse),
    })),
  })),
});

const contact = { userId: uuid, name: z.string(), email: z.string(), phoneNumber: z.string().nullable() };

export const scheduleBuilderResponse = s({
  schedule: scheduleResponse,
  employees: z.array(s({ ...contact, userType: z.enum(UserType) })),
});

export const eligibilityResponse = z.array(s({
  ...contact, qualified: z.boolean(), available: z.boolean(), preferred: z.boolean(), overlapping: z.boolean(), eligible: z.boolean(),
  /** Best-fit stars, 0-3 (see get-assignment-eligibility.handler.ts). */
  score: z.number().int().min(0).max(3),
  /** Shifts a week they asked for, fewest and most; null on a side they left open or when they didn't answer. */
  preferredMinShifts: z.number().int().nullable(),
  preferredMaxShifts: z.number().int().nullable(),
  reasons: z.array(z.enum(['NOT_ACTIVE_MEMBER', 'NOT_QUALIFIED', 'OUTSIDE_AVAILABILITY', 'OVERLAPPING_ASSIGNMENT'])),
}));

const scheduleIssue = s({
  code: z.enum(['UNFILLED_ASSIGNMENT', 'WORK_TYPE_NOT_ALLOWED', 'EMPLOYEE_NOT_ACTIVE', 'EMPLOYEE_NOT_QUALIFIED', 'OVERLAPPING_ASSIGNMENTS', 'OUTSIDE_AVAILABILITY', 'EMPLOYEE_NOT_PREFERRED']),
  level: z.enum(['ERROR', 'WARNING']), message: z.string(), assignmentId: uuid, userId: uuid.nullable(),
});
export const scheduleValidationResponse = s({ valid: z.boolean(), errors: z.array(scheduleIssue), warnings: z.array(scheduleIssue) });

const person = s({ id: uuid, name: z.string(), email: z.string(), phoneNumber: z.string().nullable() });

export const coverRequestResponse = s({
  id: uuid, storeId: uuid, requestType: z.enum(CoverRequestType), shiftAssignmentId: uuid.nullable(), swapAssignmentId: uuid.nullable(),
  requestingUserId: uuid, coveringUserId: uuid.nullable(), status: z.enum(CoverRequestStatus),
  createdAt: timestamp, resolvedAt: timestamp.nullable(),
  requester: person, coveringUser: person.nullable(),
  events: z.array(s({ id: uuid, actorUserId: uuid, eventType: z.string(), createdAt: timestamp })),
});

/** Only those who can take a shift outright, best first (see get-cover-candidates.handler.ts). */
export const coverCandidatesResponse = z.array(s({ userId: uuid, name: z.string(), suggested: z.boolean() }));

export const coverValidationResponse = s({
  allowed: z.boolean(), requiresSwap: z.boolean(), reasons: z.array(z.string()),
  warnings: z.array(s({ code: z.enum(['OUTSIDE_AVAILABILITY', 'NOT_PREFERRED']), message: z.string() })),
  // Times here are full ISO timestamps on 1970-01-01, unlike the HH:mm used elsewhere.
  sameDayAssignments: z.array(s({ id: uuid, date, startTime: timestamp, endTime: timestamp, workTypeId: uuid, shiftTypeId: uuid.nullable() })),
});

export const countResponse = s({ count: z.number().int() });

export const notificationResponse = s({
  id: uuid, type: z.enum(NotificationType), title: z.string(), body: z.string(), data: z.unknown(),
  state: z.enum(NotificationState), createdAt: timestamp, readAt: timestamp.nullable(),
});

export const messageAudience = z.enum(['ALL', 'ADMINS', 'EMPLOYEES', 'USERS', 'WORK_TYPES']);
export const messageResponse = s({
  id: uuid, senderUserId: uuid, subject: z.string(), body: z.string(), audience: messageAudience, audienceIds: z.array(uuid), createdAt: timestamp,
  recipients: z.number().int(), read: z.number().int(), dismissed: z.number().int(),
});

export const myShiftResponse = s({
  assignmentId: uuid, scheduleId: uuid, revision: z.number().int().nullable(), date, dayOfWeek: day, startTime: time, endTime: time,
  workType: s({ id: uuid, name: z.string() }), shiftType: s({ id: uuid, name: z.string() }).nullable(),
  employeeNotes: z.string().nullable(), coverRequest: s({ id: uuid, status: z.enum(CoverRequestStatus) }).nullable(),
});
