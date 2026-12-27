import { datesBetween, formatDay, formatRange, weekdayOf } from './dates';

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
