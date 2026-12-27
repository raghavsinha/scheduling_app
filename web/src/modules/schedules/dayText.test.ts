import type { Member, ShiftType, WorkType } from '@/app/data';
import type { Assignment, Day } from './api';
import { dayToText, parseDay, parseTime, planDay, type TextContext } from './dayText';

const role = (id: string, name: string): WorkType => ({ id, storeId: 's', name, description: null, displayOrder: 0, archived: false });
const tea = role('tea', 'Teamaker'), cash = role('cash', 'Cashier');
const shift = (id: string, name: string, start: string, end: string, workTypeIds: string[]): ShiftType =>
  ({ id, storeId: 's', name, description: null, archived: false, workTypeIds, dayTimes: [{ dayOfWeek: 'MONDAY', startTime: start, endTime: end }] });
const morning = shift('m', 'Morning', '07:00', '13:00', ['tea', 'cash']), close = shift('c', 'Close', '16:00', '22:00', ['tea']);
const person = (userId: string, name: string, roles: WorkType[]) =>
  ({ storeId: 's', userId, userType: 'EMPLOYEE', joinedAt: '', archivedAt: null, user: { id: userId, name, email: `${userId}@x`, phoneNumber: null }, workTypes: roles }) as unknown as Member;
const ctx: TextContext = { people: [person('tom', 'Tom Reyes', [tea]), person('ana', 'Ana Ortiz', [tea, cash]), person('lee', 'Lee Park', [cash])], shifts: [morning, close], roles: [tea, cash] };
const { workTypeIds: _m, dayTimes: _d, ...plainMorning } = morning;
const { workTypeIds: _c, dayTimes: _e, ...plainClose } = close;
const slot = (id: string, userId: string | null, s: typeof plainMorning | null, w: WorkType, start: string, end: string): Assignment =>
  ({ id, userId, workType: w, shiftType: s ? { ...s, dayTimes: [] } : null, startTime: start, endTime: end, assignedBy: null, createdAt: '', updatedAt: `v-${id}` }) as Assignment;
const day = (assignments: Assignment[]): Day => ({ id: 'day', date: '2027-01-04', dayOfWeek: 'MONDAY', adminNotes: null, employeeNotes: null, assignments });

const monday = () => day([
  slot('a1', 'tom', plainMorning, tea, '07:00', '13:00'),
  slot('a2', null, plainMorning, cash, '07:00', '13:00'),
  slot('a3', 'ana', plainClose, tea, '16:00', '22:00'),
]);

it('reads times in the forms people type', () => {
  expect(['7:00 AM', '7am', '12 pm', '12:30am', '19:30', '7'].map(parseTime)).toEqual(['07:00', '07:00', '12:00', '00:30', '19:30', '07:00']);
  expect(['13 pm', '7:75', 'noon'].map(parseTime)).toEqual([undefined, undefined, undefined]);
});

it('writes a day as text, shifts earliest first', () => {
  expect(dayToText(monday(), ctx)).toBe('Morning:\n    Empty - 7:00 AM to 1:00 PM (Cashier)\n    Tom Reyes - 7:00 AM to 1:00 PM (Teamaker)\nClose:\n    Ana Ortiz - 4:00 PM to 10:00 PM (Teamaker)');
});

it('plans nothing for unchanged text', () => {
  const p = planDay(monday(), dayToText(monday(), ctx), ctx);
  expect(p).toMatchObject({ deletes: [], updates: [], creates: [], errors: [], warnings: [] });
});

it('fills an empty slot and moves someone to an extra shift', () => {
  const text = 'Morning:\n  Tom - 7 AM to 1 PM\n  Lee Park - 7:00 AM to 1:00 PM (Cashier)\nExtra:\n  ana - 11:00 AM to 3:00 PM (Cashier)\nClose:\n';
  const p = planDay(monday(), text, ctx);
  expect(p.errors).toEqual([]);
  expect(p.updates).toEqual([
    { assignmentId: 'a3', expectedUpdatedAt: 'v-a3', shiftTypeId: null, workTypeId: 'cash', startTime: '11:00', endTime: '15:00' },
    { assignmentId: 'a2', expectedUpdatedAt: 'v-a2', userId: 'lee' },
  ]);
  expect(p.creates).toEqual([]);
  expect(p.summary).toEqual(['Move Ana from Close to Extra, 11:00 AM to 3:00 PM', 'Put Lee on the empty Morning Cashier slot']);
});

it("keeps a deleted person's slot as an empty one, and adds new empty slots", () => {
  const text = 'Morning:\n  Empty - 7 AM to 1 PM (Cashier)\nClose:\n  Ana Ortiz - 4 PM to 10 PM\n  Empty - 5 PM to 10 PM (Teamaker)';
  const p = planDay(monday(), text, ctx);
  expect(p.creates).toEqual([{ scheduleDayId: 'day', userId: null, workTypeId: 'tea', shiftTypeId: 'c', startTime: '17:00', endTime: '22:00' }]);
  expect(p.updates).toEqual([{ assignmentId: 'a1', expectedUpdatedAt: 'v-a1', userId: null }]);
  expect(p.summary).toEqual(['Add an empty slot to Close, 5:00 PM to 10:00 PM (new slot)', 'Take Tom off Morning (the slot stays, empty)']);
});

it('moves and re-times people, deletes a removed empty slot, and warns about long days and roles', () => {
  const text = 'Morning:\n  Tom Reyes - 8:00 AM to 1:00 PM (Teamaker)\n  Ana Ortiz - 7:00 AM to 1:00 PM (Teamaker)\nClose:\n  Ana Ortiz - 4:00 PM to 10:00 PM\n  Lee Park - 4:00 PM to 10:00 PM (Teamaker)';
  const p = planDay(monday(), text, ctx);
  expect(p.updates).toEqual([{ assignmentId: 'a1', expectedUpdatedAt: 'v-a1', startTime: '08:00' }]);
  expect(p.creates.map((c) => [c.userId, c.shiftTypeId, c.workTypeId])).toEqual([['ana', 'm', 'tea'], ['lee', 'c', 'tea']]);
  expect(p.deletes).toEqual([{ assignmentId: 'a2', expectedUpdatedAt: 'v-a2' }]);
  expect(p.warnings).toEqual(['Ana works Morning and Close, a 15-hour day', "Lee isn't qualified as a Teamaker"]);
});

it('flags anything unclear instead of guessing', () => {
  const { errors } = parseDay('Tom - 7 AM to 1 PM\nBrunch:\nMorning:\n  Zed - 7 AM to 1 PM\n  Tom - 1 PM to 7 AM\n  Tom - 7 AM to 1 PM (Baker)\n  Tom at seven', ctx);
  expect(errors).toEqual([
    'Line 1: put it under a shift heading such as "Morning:".',
    'Line 2: there\'s no shift called "Brunch" (use "Extra:" for one outside the shifts).',
    'Line 4: nobody on the team is called "Zed".',
    "Line 5: the end must be after the start (shifts can't run past midnight).",
    'Line 6: there\'s no role called "Baker".',
    'Line 7: write it as "Name - 9:00 AM to 1:00 PM (Role)".',
  ]);
});
