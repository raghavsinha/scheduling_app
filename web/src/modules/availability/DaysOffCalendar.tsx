import { useState } from 'react';
import { formatDay, formatMonth, monthGrid, monthsBetween } from '@/lib/dates';
import { Button } from '@/ui';

const PAGE = 3; // months shown at once; long periods page through them
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Whole months covering the period; tap a day to mark it as a day you can't work. Days outside the
 * period are greyed out and can't be chosen. Periods have no length limit, so months come in pages.
 */
export function DaysOffCalendar({ start, end, off, toggle, readOnly }: {
  start: string; end: string; off: Set<string>; toggle: (date: string) => void; readOnly: boolean;
}) {
  const months = monthsBetween(start, end);
  const pages = Math.ceil(months.length / PAGE);
  const [page, setPage] = useState(0);
  const shown = months.slice(page * PAGE, page * PAGE + PAGE);
  return (
    <fieldset className="plain stack" style={{ gap: 8 }}>
      <legend className="field">Days I can't work</legend>
      <p className="muted small" aria-live="polite">
        {off.size === 0 ? 'None marked.' : `${off.size} ${off.size === 1 ? 'day' : 'days'} marked.`}{!readOnly && ' Tap a day to mark it; tap again to clear it.'}
      </p>
      {pages > 1 && (
        <div className="row">
          <Button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>← Earlier months</Button>
          <span className="small muted">{formatMonth(shown[0])}{shown.length > 1 && ` – ${formatMonth(shown[shown.length - 1])}`} · {months.length} months</span>
          <Button disabled={page === pages - 1} onClick={() => setPage((p) => p + 1)}>Later months →</Button>
        </div>
      )}
      <div className="months">
        {shown.map((month) => (
          <table key={month} className="month" aria-label={formatMonth(month)}>
            <caption className="small"><strong>{formatMonth(month)}</strong></caption>
            <thead><tr>{WEEKDAYS.map((d) => <th key={d} scope="col" className="small muted">{d}</th>)}</tr></thead>
            <tbody>
              {monthGrid(month).map((week, i) => (
                <tr key={i}>
                  {week.map((date, j) => {
                    if (!date) return <td key={j} />;
                    const inPeriod = date >= start && date <= end;
                    return (
                      <td key={j}>
                        <button type="button" className="day" aria-pressed={off.has(date)} disabled={!inPeriod || readOnly}
                          aria-label={`Can't work ${formatDay(date)}`} onClick={() => toggle(date)}>
                          {Number(date.slice(8))}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </fieldset>
  );
}
