import { useEffect, useState } from 'react';
import { useStore } from '@/app/store';
import { useMembers, type Member } from '@/app/data';
import { addDays, formatRange, today, weekdayOf } from '@/lib/dates';
import { Button, Empty, Loader, Modal } from '@/ui';
import type { Week } from './api';

/** Black or white, whichever reads better on the colour. */
const ink = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
};
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** "9–9:30", "12:30–1", like the spreadsheet's time column. */
const short = (m: number) => `${Math.floor(m / 60) % 12 || 12}${m % 60 ? `:${String(m % 60).padStart(2, '0')}` : ''}`;
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
const weekday = (date: string) => WEEKDAY.format(new Date(`${date}T00:00:00Z`));
const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const mondayOf = (date: string) => addDays(date, -DAYS.indexOf(weekdayOf(date)));

/**
 * The published weeks in the store's old spreadsheet layout, in a popup. Opens on this week; the arrows (or the
 * arrow keys) step a week at a time, back to the oldest published schedule and on to the latest. Everyone can open it.
 */
export function LegacyWeekPopup({ weeks, onClose }: { weeks: Week[]; onClose: () => void }) {
  const members = useMembers(true); // removed people still show on the weeks they worked
  const { userId } = useStore();
  const current = mondayOf(today());
  const starts = weeks.map((w) => w.weekStartDate).sort();
  const oldest = starts[0] < current ? starts[0] : current;
  const newest = starts[starts.length - 1] > current ? starts[starts.length - 1] : current;
  const [monday, setMonday] = useState(current);
  const canBack = monday > oldest, canOn = monday < newest;
  const step = (n: number) => setMonday((m) => addDays(m, 7 * n));

  useEffect(() => {
    // Left and right step through the weeks, except inside the grid, where they scroll it.
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('.legacy-scroll, input, select, textarea')) return;
      if (e.key === 'ArrowLeft' && canBack) { e.preventDefault(); step(-1); }
      if (e.key === 'ArrowRight' && canOn) { e.preventDefault(); step(1); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [canBack, canOn]);

  // Every published schedule covering this week counts: their days merge into one sheet.
  const same = weeks.filter((w) => w.weekStartDate === monday);
  const week: Week | undefined = same[0] && {
    ...same[0],
    days: same[0].days.map((d) => {
      const all = same.flatMap((w) => w.days.filter((x) => x.date === d.date));
      return { ...d, assignments: all.flatMap((x) => x.assignments), employeeNotes: [...new Set(all.map((x) => x.employeeNotes).filter(Boolean))].join(' · ') || null };
    }),
  };
  const range = formatRange(monday, addDays(monday, 6));
  return (
    <Modal label="Week in the spreadsheet layout" onClose={onClose} wide>
      <div className="stack">
        <div className="spread">
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <Button aria-label="Previous week" disabled={!canBack} onClick={() => step(-1)}>←</Button>
            <h2 aria-live="polite">{monday === current ? `This week · ${range}` : range}</h2>
            <Button aria-label="Next week" disabled={!canOn} onClick={() => step(1)}>→</Button>
          </div>
          <Button variant="link" onClick={onClose}>Close</Button>
        </div>
        <Loader query={members}>
          {(people) => week ? <LegacyGrid week={week} me={userId} people={people} /> : <Empty>Nothing published for this week.</Empty>}
        </Loader>
      </div>
    </Modal>
  );
}

function LegacyGrid({ week, me, people }: { week: Week; me: string; people: Member[] }) {
  const person = (id: string) => people.find((m) => m.userId === id);
  const name = (id: string) => person(id)?.user.name ?? 'Someone';
  const colour = (id: string) => person(id)?.color ?? '#808080';
  const days = [...week.days].sort((a, b) => a.date.localeCompare(b.date));
  const all = days.flatMap((d) => d.assignments);
  if (!all.length) return <Empty>Nobody is scheduled this week.</Empty>;
  // The same people in the same order every day, so a person's column is easy to follow across the week.
  const workers = [...new Set(all.flatMap((a) => (a.userId ? [a.userId] : [])))].sort((a, b) => name(a).localeCompare(name(b)));
  const cols: Array<string | null> = all.some((a) => !a.userId) ? [...workers, null] : workers; // null: empty slots
  const first = Math.floor(Math.min(...all.map((a) => minutes(a.startTime))) / 30) * 30;
  const last = Math.ceil(Math.max(...all.map((a) => minutes(a.endTime))) / 30) * 30;
  const slots = Array.from({ length: (last - first) / 30 }, (_, i) => first + i * 30);
  const shifts = (d: Week['days'][number], who: string | null) => d.assignments.filter((a) => a.userId === who);
  const notes = days.some((d) => d.employeeNotes);

  return (
    <div className="legacy-scroll" tabIndex={0} aria-label="Week grid, scrolls sideways">
      <table className="legacy">
        <thead>
          <tr>
            <th className="lg-time" rowSpan={2} />
            {days.map((d) => <th key={d.id} colSpan={cols.length} className="lg-day lg-start">{weekday(d.date)} {Number(d.date.slice(8))}</th>)}
          </tr>
          <tr>
            {days.flatMap((d) => cols.map((who, i) => {
              const theirs = shifts(d, who);
              const label = `${who ? name(who) : 'Empty slots'}, ${weekday(d.date)}: ${theirs.length ? theirs.map((a) => `${a.startTime}–${a.endTime} ${a.workType.name}`).join(', ') : 'off'}`;
              const bg = who ? colour(who) : undefined;
              return (
                <th key={`${d.id}-${who}`} scope="col" aria-label={label} title={label}
                  className={`lg-who ${i === 0 ? 'lg-start' : ''} ${who === me ? 'lg-me' : ''} ${who ? '' : 'lg-open'}`}
                  style={bg ? { background: bg, color: ink(bg) } : undefined}>
                  <span>{who ? name(who) : 'Open'}</span>
                </th>
              );
            }))}
          </tr>
        </thead>
        <tbody>
          {slots.map((s) => (
            <tr key={s}>
              <th scope="row" className="lg-time">{short(s)}–{short(s + 30)}</th>
              {days.flatMap((d) => cols.map((who, i) => {
                const on = shifts(d, who).some((a) => minutes(a.startTime) < s + 30 && minutes(a.endTime) > s);
                return <td key={`${d.id}-${who}`} className={`lg-cell ${i === 0 ? 'lg-start' : ''} ${on && !who ? 'lg-open' : ''}`}
                  style={on && who ? { background: colour(who) } : undefined} data-on={on || undefined} />;
              }))}
            </tr>
          ))}
          {notes && (
            <tr className="lg-notes">
              <th scope="row" className="lg-time">Notes</th>
              {days.map((d) => <td key={d.id} colSpan={cols.length} className="lg-start">{d.employeeNotes}</td>)}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
