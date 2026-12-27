import { datesBetween, formatDay, formatRange, weekdayOf, formatMonth, monthGrid, monthsBetween } from './dates';

describe('dates', () => {
  it('formats ranges, adding years only across a year boundary', () => {
    expect(formatRange('2027-01-04', '2027-01-31')).toBe('4 Jan – 31 Jan');
    expect(formatRange('2026-12-28', '2027-01-03')).toBe('28 Dec 2026 – 3 Jan 2027');
  });
  it('lists dates inclusively and names weekdays without the browser zone shifting them', () => {
    expect(datesBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(weekdayOf('2027-01-04')).toBe('MONDAY');
    expect(formatDay('2027-01-04')).toBe('Mon 4 Jan');
  });
});

describe('months', () => {
  it('lists every month a range touches, across a year end', () => {
    expect(monthsBetween('2026-11-20', '2027-02-03')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(monthsBetween('2027-01-04', '2027-01-31')).toEqual(['2027-01']);
    expect(formatMonth('2027-01')).toBe('January 2027');
  });

  it('lays a month out Monday first, with blanks outside it', () => {
    const feb = monthGrid('2027-02'); // 1 Feb 2027 is a Monday; 28 days
    expect(feb).toHaveLength(4);
    expect(feb[0][0]).toBe('2027-02-01');
    expect(feb[3][6]).toBe('2027-02-28');
    const dec = monthGrid('2026-12'); // 1 Dec 2026 is a Tuesday; 31 days
    expect(dec[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(dec.flat().filter(Boolean)).toHaveLength(31);
    expect(dec.at(-1)!.at(-1)).toBeNull();
  });
});

describe('builder formats', () => {
  it('writes long days and 12-hour times', async () => {
    const { formatLongDay, format12 } = await import('./dates');
    expect(formatLongDay('2027-01-04')).toBe('Monday 4 Jan');
    expect(['00:30', '09:05', '12:00', '16:30'].map(format12)).toEqual(['12:30 AM', '9:05 AM', '12:00 PM', '4:30 PM']);
  });
});
