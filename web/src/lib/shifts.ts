/** A preferred range of shifts a week as words: "2–4 shifts a week", "3 shifts a week", "at least 2 shifts a week"; null for no preference. */
export function shiftsAWeek(min: number | null, max: number | null): string | null {
  const unit = (n: number) => `${n === 1 ? 'shift' : 'shifts'} a week`;
  if (min !== null && max !== null) return min === max ? `${max} ${unit(max)}` : `${min}–${max} ${unit(max)}`;
  if (min !== null) return `at least ${min} ${unit(min)}`;
  if (max !== null) return `at most ${max} ${unit(max)}`;
  return null;
}
