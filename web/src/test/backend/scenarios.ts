/**
 * Builders for situations on top of the seed (another person, a second store, notifications),
 * so each flow states only what it adds. They write rows the way the real API would.
 */
import { PALETTE, DAYS, type CoverRequest, type Notification, type Schedule, type State, type Submission, type User, type UserType } from './seed';

let n = 0;
const id = (prefix: string) => `${prefix}-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const at = (minutesAgo = 0) => new Date(Date.parse('2026-12-26T12:00:00.000Z') - minutesAgo * 60_000).toISOString();

/** Someone who has signed in but belongs to no store. */
export function addUser(state: State, name: string, email: string): User {
  const user = { id: id('0e1e0000'), name, email, phoneNumber: null, createdAt: at() };
  state.users.push(user);
  return user;
}

/** Another store, with members by user ID. The first member is its owner. */
export function addStore(state: State, name: string, members: Array<[userId: string, type: UserType]>) {
  const store = { id: id('5703e000'), name, ownerUserId: members[0][0], createdAt: at(), timeZone: 'UTC', coverApprovalRequired: false };
  state.stores.push(store);
  for (const [userId, userType] of members) state.memberships.push({ storeId: store.id, userId, userType, joinedAt: at(), archivedAt: null, color: PALETTE[state.memberships.filter((m) => m.storeId === store.id).length % PALETTE.length] });
  return store;
}

/** A notification for someone, as the backend's alert code would have written it. */
export function notify(state: State, storeId: string, recipientUserId: string, title: string, body: string,
  { type = 'MESSAGE', minutesAgo = 0, state: readState = 'UNREAD' }: { type?: Notification['type']; minutesAgo?: number; state?: Notification['state'] } = {}) {
  const row: Notification = { id: id('70710000'), storeId, recipientUserId, type, title, body, data: null, state: readState, createdAt: at(minutesAgo), readAt: null };
  state.notifications.push(row);
  return row;
}

/** An availability period, open by default. Dates are YYYY-MM-DD. */
export function addPeriod(state: State, storeId: string, startDate: string, endDate: string, entryMode: 'SHIFT' | 'TIME' = 'SHIFT', isOpen = true) {
  const row = { id: id('9e710d00'), storeId, startDate, endDate, entryMode, isOpen };
  state.availabilityPeriods.push(row);
  return row;
}

/** Someone's availability for a period, as if they had sent it. */
export function addSubmission(state: State, periodId: string, userId: string, answer: Partial<Pick<Submission, 'preferredMinShifts' | 'preferredMaxShifts' | 'days' | 'preferredShifts' | 'unavailableDates'>>) {
  const p = state.availabilityPeriods.find((x) => x.id === periodId)!;
  const row: Submission = { id: id('5ab30000'), storeId: p.storeId, availabilityPeriodId: periodId, userId, preferredMinShifts: null, preferredMaxShifts: null, days: [], preferredShifts: [], unavailableDates: [], createdAt: at(), updatedAt: at(), ...answer };
  state.submissions.push(row);
  return row;
}

/** A weekly template needing `count` people on Morning as Teamaker on each listed day (every day by default). */
export function addTemplate(state: State, storeId: string, name: string, count = 1, days: string[] = [...DAYS], isDefault = state.weeklyTemplates.length === 0) {
  const row = {
    id: id('7e3e0000'), storeId, name, isDefault, archived: false, createdAt: at(), updatedAt: at(),
    requirements: days.map((dayOfWeek) => ({ id: id('7e3f0000'), shiftTypeId: state.shiftTypes[0].id, workTypeId: state.workTypes[0].id, dayOfWeek: dayOfWeek as (typeof DAYS)[number], requiredCount: count })),
  };
  state.weeklyTemplates.push(row);
  return row;
}

/**
 * A schedule over the given Mondays, one Morning Teamaker slot a day, held by `people[weekday]`
 * (Monday first; null or missing leaves it empty). Published ones carry a revision.
 */
export function addSchedule(state: State, storeId: string, mondays: string[], options: { status?: Schedule['status']; people?: Array<string | null>; revision?: number; publishedAt?: string } = {}) {
  const status = options.status ?? 'DRAFT';
  const published = status !== 'DRAFT' || options.publishedAt ? options.publishedAt ?? at() : null;
  const admin = state.memberships.find((m) => m.storeId === storeId && m.userType === 'ADMIN')!.userId;
  const workType = state.workTypes.find((w) => w.storeId === storeId)!;
  const shiftType = state.shiftTypes.find((t) => t.storeId === storeId)!;
  const addDay = (monday: string, i: number) => { const d = new Date(`${monday}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); };
  const row: Schedule = {
    id: id('5c4e0000'), storeId, status, createdBy: admin, publishedBy: published ? admin : null, publishedAt: published,
    createdAt: at(), updatedAt: at(), draftNote: null, hasUnpublishedChanges: !published,
    revision: published ? { number: options.revision ?? 1, note: null, publishedBy: admin, publishedAt: published } : null,
    weeks: mondays.map((monday) => ({
      id: id('3eec0000'), weekStartDate: monday, weeklyTemplateId: null,
      days: DAYS.map((dayOfWeek, i) => ({
        id: id('0da90000'), date: addDay(monday, i), dayOfWeek, adminNotes: null, employeeNotes: null,
        assignments: [{ id: id('a5510000'), userId: options.people?.[i] ?? null, workType, shiftType, startTime: '10:00', endTime: '14:00', assignedBy: null, createdAt: at(), updatedAt: at() }],
      })),
    })),
  };
  state.schedules.push(row);
  if (published) state.released[row.id] = structuredClone(row.weeks);
  return row;
}

/** A cover or swap request on a shift, as the requester (`from`) would have sent it. No `to` means open to everyone. */
export function addCoverRequest(state: State, storeId: string, shiftAssignmentId: string, from: string,
  options: { to?: string; swapAssignmentId?: string; status?: CoverRequest['status'] } = {}): CoverRequest {
  const person = (userId?: string) => {
    const u = state.users.find((x) => x.id === userId);
    return u ? { id: u.id, name: u.name, email: u.email, phoneNumber: u.phoneNumber } : null;
  };
  const row: CoverRequest = {
    id: id('c0ae0000'), storeId, requestType: options.swapAssignmentId ? 'SWAP' : 'COVER', shiftAssignmentId, swapAssignmentId: options.swapAssignmentId ?? null,
    requestingUserId: from, coveringUserId: options.to ?? null, status: options.status ?? (options.to ? 'PENDING_USER' : 'OPEN'),
    createdAt: at(5), resolvedAt: null, requester: person(from)!, coveringUser: person(options.to),
    events: [{ id: id('e0e00000'), actorUserId: from, eventType: 'CREATED', createdAt: at(5) }],
  };
  state.coverRequests.push(row);
  return row;
}
