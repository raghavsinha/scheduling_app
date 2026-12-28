import { shiftsAWeek } from './shifts';

it('words every shape of preferred range', () => {
  expect(shiftsAWeek(2, 4)).toBe('2–4 shifts a week');
  expect(shiftsAWeek(3, 3)).toBe('3 shifts a week');
  expect(shiftsAWeek(1, 1)).toBe('1 shift a week');
  expect(shiftsAWeek(0, 1)).toBe('0–1 shift a week');
  expect(shiftsAWeek(2, null)).toBe('at least 2 shifts a week');
  expect(shiftsAWeek(null, 1)).toBe('at most 1 shift a week');
  expect(shiftsAWeek(null, null)).toBeNull();
});
