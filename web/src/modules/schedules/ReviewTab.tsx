import { sortShiftTypes, type Member } from '@/app/data';
import { format12, formatLongDay } from '@/lib/dates';
import type { Day, Schedule } from './api';

/** The week as text, the way it gets read out or posted: "Bob Martinez - 10:00 AM to 2:00 PM (Teamaker)". */
export function ReviewTab({ week, people }: { week: Schedule['weeks'][number]; people: Member[] }) {
  const name = (userId: string | null) => (userId ? people.find((p) => p.userId === userId)?.user.name ?? 'Someone' : 'Empty slot');
  const groups = (day: Day) => {
    const shifts = sortShiftTypes(day.assignments.flatMap((a) => (a.shiftType ? [a.shiftType] : [])).filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i), day.dayOfWeek);
    const byShift = shifts.map((s) => ({ title: s.name, items: day.assignments.filter((a) => a.shiftType?.id === s.id) }));
    const extra = day.assignments.filter((a) => !a.shiftType);
    return [...byShift, ...(extra.length ? [{ title: 'Extra', items: extra }] : [])];
  };
  return (
    <div className="card stack review">
      <p className="muted small">The whole week as text. Editing it as text comes next; for now, change slots on the Build tab.</p>
      {week.days.map((d) => (
        <section key={d.id} aria-label={formatLongDay(d.date)}>
          <h3>{formatLongDay(d.date)}:</h3>
          {d.assignments.length === 0 ? <p className="muted small">Nobody scheduled.</p> : groups(d).map((g) => (
            <div key={g.title}>
              <p><strong>{g.title}:</strong></p>
              <ul className="plain-list">
                {[...g.items].sort((a, b) => a.startTime.localeCompare(b.startTime)).map((a) => (
                  <li key={a.id} className={a.userId ? '' : 'muted'}>{name(a.userId)} - {format12(a.startTime)} to {format12(a.endTime)} ({a.workType.name})</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
