import { ScheduleStatus } from '@prisma/client';
import { createMockDatabase, MockDatabaseClient } from '../../test/database.mock';
import { ValidationError } from '../../common/errors/validation.error';
import { getCoverCandidates } from './get-cover-candidates.handler';

const t = (s: string) => new Date(`1970-01-01T${s}:00.000Z`);
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const monday = d('2031-09-15');
const source = { id: 'source', storeId: 'store', userId: 'requester', workTypeId: 'work', shiftTypeId: 'morning', startTime: t('09:00'), endTime: t('13:00'),
  scheduleDay: { date: monday, dayOfWeek: 'MONDAY', scheduleWeek: { scheduleId: 'sched', weekStartDate: monday, schedule: { status: ScheduleStatus.PUBLISHED } } } };
const people = ['ann', 'ben', 'cat', 'dan', 'eve', 'fay', 'gus'];
const shift = (userId: string, date: string) => ({ userId, scheduleDay: { date: d(date) } });
const answer = (entryMode: 'TIME' | 'SHIFT', extra: Record<string, unknown>) => ({ unavailableDates: [], dayAvailability: [], shiftPreferences: [],
  preferredMinShifts: null, preferredMaxShifts: null, availabilityPeriod: { entryMode }, ...extra });
const answers: Record<string, unknown> = {
  ben: answer('TIME', { dayAvailability: [{ date: monday, startTime: t('14:00'), endTime: t('20:00') }] }), // only afternoons that day
  cat: answer('TIME', { dayAvailability: [{ date: monday, startTime: t('08:00'), endTime: t('16:00') }], preferredMaxShifts: 2 }), // and has 2 already
  dan: answer('TIME', { dayAvailability: [{ date: monday, startTime: t('08:00'), endTime: t('16:00') }], preferredMinShifts: 4 }), // has 1: 3 short
  fay: answer('SHIFT', { shiftPreferences: [{ dayOfWeek: 'TUESDAY', shiftTypeId: 'morning' }] }), // Tuesdays only
  gus: answer('SHIFT', { shiftPreferences: [{ dayOfWeek: 'MONDAY', shiftTypeId: 'morning' }], preferredMinShifts: 2, preferredMaxShifts: 5 }), // has 0: 2 short
};

describe('getCoverCandidates', () => {
  let db: MockDatabaseClient;
  beforeEach(() => {
    db = createMockDatabase();
    db.shiftAssignment.findFirst.mockResolvedValue(source as any);
    db.scheduleRevision.findFirst.mockResolvedValue(null);
    db.storeUser.findUnique.mockResolvedValue({ storeId: 'store', userId: 'requester', archivedAt: null } as any);
    db.storeUserWorkType.findMany.mockResolvedValue(people.map((userId) => ({ userId, user: { name: userId[0].toUpperCase() + userId.slice(1) } })) as any);
    db.shiftAssignment.findMany.mockResolvedValue([shift('ann', '2031-09-15'), shift('cat', '2031-09-16'), shift('cat', '2031-09-18'), shift('dan', '2031-09-17')] as any);
    db.userAvailability.findFirst.mockImplementation((async (args: any) => answers[args.where.userId] ?? null) as any);
  });

  it("lists only who can take the shift, suggested first, from that week's shifts and availability", async () => {
    const list = await getCoverCandidates(db, { storeId: 'store', shiftAssignmentId: 'source', requestingUserId: 'requester' });
    expect(list).toEqual([
      { userId: 'dan', name: 'Dan', suggested: true }, // 3 short of the 4 they asked for
      { userId: 'gus', name: 'Gus', suggested: true }, // picked Monday mornings; 2 short
      { userId: 'eve', name: 'Eve', suggested: false }, // didn't answer: nothing against them, nothing for them
    ]);
    // Left out entirely: Ann works that day; Ben is only free afternoons; Cat has the 2 she asked for; Fay picked only Tuesdays.
    // Only that week's published shifts, the shift's qualified coworkers (not the requester, not removed people).
    expect(db.shiftAssignment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      scheduleDay: { date: { gte: monday, lte: d('2031-09-21') }, scheduleWeek: { schedule: { status: ScheduleStatus.PUBLISHED } } } }) }));
    expect(db.storeUserWorkType.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      workTypeId: 'work', userId: { not: 'requester' }, membership: { archivedAt: null } }) }));
  });

  it("is only for the shift's owner", async () => {
    await expect(getCoverCandidates(db, { storeId: 'store', shiftAssignmentId: 'source', requestingUserId: 'ann' })).rejects.toBeInstanceOf(ValidationError);
  });
});
