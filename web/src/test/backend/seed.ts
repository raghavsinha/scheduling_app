/**
 * The same data as prisma/seed.ts, as in-memory rows for the flow tests. IDs are fixed so tests
 * can refer to them. Scenarios (scenarios.ts) add to this, the way real use would.
 */
import type { ResponseOf } from './http';

// Row shapes come from the API contract where the API returns them, so the fake can't drift.
type MeBody = ResponseOf<'/me', 'get'>;
export type User = MeBody['user'];
export type Store = MeBody['memberships'][number]['store'];
export type UserType = MeBody['memberships'][number]['userType'];
export interface Membership { storeId: string; userId: string; userType: UserType; joinedAt: string; archivedAt: string | null; color: string }
/** Mirrors MEMBER_COLOURS in src/handlers/store-users/member-colour.ts (the first few are enough here). */
export const PALETTE = ['#800080', '#000066', '#9900ff', '#e6c300', '#0000d4', '#cc0099'];
export type WorkType = ResponseOf<'/stores/{storeId}/work-types', 'get'>[number];
export type ShiftType = ResponseOf<'/stores/{storeId}/shift-types', 'get'>[number];
export type DayOfWeek = ShiftType['dayTimes'][number]['dayOfWeek'];
export type WeeklyTemplate = ResponseOf<'/stores/{storeId}/weekly-templates', 'get'>[number];
export type Schedule = ResponseOf<'/stores/{storeId}/schedules', 'get'>[number];
export type AvailabilityPeriod = ResponseOf<'/stores/{storeId}/availability-periods', 'get'>[number];
export type Submission = ResponseOf<'/stores/{storeId}/availability-periods/{availabilityPeriodId}/submissions', 'get'>[number];
export type CoverRequest = ResponseOf<'/stores/{storeId}/cover-requests', 'get'>[number];
export type Message = Omit<ResponseOf<'/stores/{storeId}/messages', 'get'>[number], 'recipients' | 'read' | 'dismissed'> & { storeId: string };
export type Notification = ResponseOf<'/stores/{storeId}/notifications', 'get'>[number] & { storeId: string; recipientUserId: string };

export interface State {
  users: User[];
  stores: Store[];
  memberships: Membership[];
  workTypes: WorkType[];
  qualifications: Array<{ storeId: string; userId: string; workTypeId: string }>;
  shiftTypes: ShiftType[];
  weeklyTemplates: WeeklyTemplate[];
  availabilityPeriods: AvailabilityPeriod[];
  schedules: Schedule[];
  /** Every published revision of each schedule (the schedule itself carries only the latest). */
  revisions: Array<NonNullable<Schedule['revision']> & { scheduleId: string }>;
  /** What employees see of each published schedule: its weeks as of the latest revision. */
  released: Record<string, Schedule['weeks']>;
  submissions: Submission[];
  coverRequests: CoverRequest[];
  notifications: Notification[];
  /** People an admin added who haven't created their account yet. */
  invited: string[];
  messages: Message[];
}

export const DAYS: DayOfWeek[] = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

const at = '2026-09-23T13:13:56.000Z';
export const IDS = {
  alice: 'a11ce000-0000-4000-8000-000000000001',
  bob: 'b0b00000-0000-4000-8000-000000000002',
  carol: 'ca201000-0000-4000-8000-000000000003',
  david: 'da71d000-0000-4000-8000-000000000004',
  teaShop: '7ea50000-0000-4000-8000-000000000001',
  teamaker: '7eaa0000-0000-4000-8000-000000000001',
  morning: '30210000-0000-4000-8000-000000000001',
} as const;

export const SEED_STORE = 'Sample Tea Shop';

export function seedState(): State {
  const user = (id: string, name: string, email: string): User => ({ id, name, email, phoneNumber: null, createdAt: at });
  let n = 0; // members get the palette in joining order, like the migration's backfill
  const member = (userId: string, userType: UserType): Membership => ({ storeId: IDS.teaShop, userId, userType, joinedAt: at, archivedAt: null, color: PALETTE[n++] });
  return {
    users: [
      user(IDS.alice, 'Alice Chen', 'alice@example.com'),
      user(IDS.bob, 'Bob Martinez', 'bob@example.com'),
      user(IDS.carol, 'Carol Patel', 'carol@example.com'),
      user(IDS.david, 'David Kim', 'david@example.com'),
    ],
    stores: [{ id: IDS.teaShop, name: SEED_STORE, ownerUserId: IDS.alice, createdAt: at, timeZone: 'UTC', coverApprovalRequired: false }],
    memberships: [member(IDS.alice, 'ADMIN'), member(IDS.bob, 'EMPLOYEE'), member(IDS.carol, 'EMPLOYEE'), member(IDS.david, 'EMPLOYEE')],
    workTypes: [{ id: IDS.teamaker, storeId: IDS.teaShop, name: 'Teamaker', description: null, displayOrder: 0, archived: false }],
    // Carol is the only member not qualified as a Teamaker.
    qualifications: [IDS.alice, IDS.bob, IDS.david].map((userId) => ({ storeId: IDS.teaShop, userId, workTypeId: IDS.teamaker })),
    shiftTypes: [{ id: IDS.morning, storeId: IDS.teaShop, name: 'Morning', description: null, archived: false,
      dayTimes: DAYS.map((dayOfWeek) => ({ dayOfWeek, startTime: '10:00', endTime: '14:00' })), workTypeIds: [IDS.teamaker] }],
    weeklyTemplates: [],
    availabilityPeriods: [],
    schedules: [],
    revisions: [],
    released: {},
    submissions: [],
    coverRequests: [],
    notifications: [],
    messages: [],
    invited: [],
  };
}
