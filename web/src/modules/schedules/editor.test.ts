import type { WorkType } from '@/app/data';
import type { Assignment, Schedule } from './api';
import { applyPuts, diff, findSlot, newSlot, overlay } from './editor';

const tea: WorkType = { id: 'tea', storeId: 's', name: 'Teamaker', description: null, displayOrder: 0, archived: false };
const cash: WorkType = { ...tea, id: 'cash', name: 'Cashier' };
const slot = (id: string, userId: string | null, updatedAt = 'v1'): Assignment => ({ ...newSlot({ id, userId, workType: tea, shiftType: null, startTime: '10:00', endTime: '14:00' }), updatedAt });
const day = (id: string, assignments: Assignment[]) => ({ id, date: '2027-01-04', dayOfWeek: 'MONDAY' as const, adminNotes: null, employeeNotes: null, assignments });
const base = { id: 'sch', weeks: [{ id: 'w', weekStartDate: '2027-01-04', weeklyTemplateId: null, days: [day('mon', [slot('a', null), slot('b', 'bob')]), day('tue', [slot('c', null)])] }] } as unknown as Schedule;

describe('the editing session', () => {
  it('applies puts: change, delete, create and move, leaving untouched days as they were', () => {
    const next = applyPuts(base, [
      { id: 'a', dayId: 'mon', slot: { ...slot('a', 'ann') } },
      { id: 'b', dayId: 'mon', slot: null },
      { id: 'n', dayId: 'mon', slot: slot('n', null) },
    ]);
    expect(next.weeks[0].days[0].assignments.map((a) => [a.id, a.userId])).toEqual([['a', 'ann'], ['n', null]]);
    expect(next.weeks[0].days[1]).toBe(base.weeks[0].days[1]);
    const moved = applyPuts(base, [{ id: 'c', dayId: 'mon', slot: slot('c', null) }]);
    expect(findSlot(moved, 'c')?.dayId).toBe('mon');
  });

  it('undoes by putting the old states back', () => {
    const before = [findSlot(base, 'a')!, findSlot(base, 'b')!, { id: 'n', dayId: 'mon', slot: null }];
    const after = applyPuts(base, [{ id: 'a', dayId: 'mon', slot: slot('a', 'ann') }, { id: 'b', dayId: 'mon', slot: null }, { id: 'n', dayId: 'tue', slot: slot('n', null) }]);
    expect(applyPuts(after, before).weeks[0].days.map((d) => d.assignments.map((a) => [a.id, a.userId]))).toEqual([[['a', null], ['b', 'bob']], [['c', null]]]);
  });

  it('saves only the difference: changed fields with the server version, deletes, creates with their own id', () => {
    const doc = applyPuts(base, [
      { id: 'a', dayId: 'mon', slot: { ...slot('a', 'ann'), workType: cash } },
      { id: 'b', dayId: 'mon', slot: null },
      { id: 'n', dayId: 'tue', slot: slot('n', 'dee') },
      { id: 'c', dayId: 'tue', slot: slot('c', null) }, // unchanged
    ]);
    expect(diff(base, doc, ['a', 'b', 'n', 'c'])).toEqual({
      deletes: [{ assignmentId: 'b', expectedUpdatedAt: 'v1' }],
      updates: [{ assignmentId: 'a', expectedUpdatedAt: 'v1', userId: 'ann', workTypeId: 'cash' }],
      creates: [{ id: 'n', scheduleDayId: 'tue', userId: 'dee', workTypeId: 'tea', shiftTypeId: null, startTime: '10:00', endTime: '14:00' }],
    });
    // Created then deleted before saving: nothing to send.
    expect(diff(base, applyPuts(doc, [{ id: 'n', dayId: 'tue', slot: null }]), ['n'])).toEqual({ deletes: [], updates: [], creates: [] });
    // Moving a day is a delete and a create with the same id (the batch runs deletes first).
    const moved = diff(base, applyPuts(base, [{ id: 'c', dayId: 'mon', slot: slot('c', null) }]), ['c']);
    expect([moved.deletes.length, moved.creates[0]?.scheduleDayId]).toEqual([1, 'mon']);
  });

  it('keeps unsaved local changes on top of a fresh copy from the server', () => {
    const doc = applyPuts(base, [{ id: 'a', dayId: 'mon', slot: slot('a', 'ann') }]);
    const server = applyPuts(base, [{ id: 'b', dayId: 'mon', slot: slot('b', 'bob', 'v2') }]);
    const merged = overlay(server, doc, ['a']);
    expect(findSlot(merged, 'a')?.slot?.userId).toBe('ann');
    expect(findSlot(merged, 'b')?.slot?.updatedAt).toBe('v2');
  });
});
