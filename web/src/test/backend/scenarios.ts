/**
 * Builders for situations on top of the seed (another person, a second store, notifications),
 * so each flow states only what it adds. They write rows the way the real API would.
 */
import type { Notification, State, Submission, User, UserType } from './seed';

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
  for (const [userId, userType] of members) state.memberships.push({ storeId: store.id, userId, userType, joinedAt: at(), archivedAt: null });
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
export function addSubmission(state: State, periodId: string, userId: string, answer: Partial<Pick<Submission, 'preferredNumShifts' | 'days' | 'preferredShifts'>>) {
  const p = state.availabilityPeriods.find((x) => x.id === periodId)!;
  const row: Submission = { id: id('5ab30000'), storeId: p.storeId, availabilityPeriodId: periodId, userId, preferredNumShifts: null, days: [], preferredShifts: [], createdAt: at(), updatedAt: at(), ...answer };
  state.submissions.push(row);
  return row;
}
