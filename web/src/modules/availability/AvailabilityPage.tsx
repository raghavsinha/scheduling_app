import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useStore } from '@/app/store';
import { shiftsAWeek } from '@/lib/shifts';
import { sortShiftTypes, useMembers, usePeriods, useShiftTypes, useSubmissions, type Period, type ShiftType, type Submission } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { datesBetween, formatDay, formatRange } from '@/lib/dates';
import { Banner, Button, Card, Empty, Field, Loader, PageHeader, Select, TextInput } from '@/ui';
import { useSubmissionActions, type SubmissionBody } from './api';
import { DaysOffCalendar } from './DaysOffCalendar';

export const WEEKDAYS = [
  ['MONDAY', 'Monday'], ['TUESDAY', 'Tuesday'], ['WEDNESDAY', 'Wednesday'], ['THURSDAY', 'Thursday'],
  ['FRIDAY', 'Friday'], ['SATURDAY', 'Saturday'], ['SUNDAY', 'Sunday'],
] as const;

/**
 * Screen 6: your availability for a period, in its mode (shifts per weekday, or time ranges per date).
 * ?period= picks a period; an admin adds ?for=<userId> to fill it in for someone else.
 */
export function AvailabilityPage() {
  const { userId: me, isAdmin, storeId } = useStore();
  const [params, setParams] = useSearchParams();
  const periods = usePeriods();
  const forUser = isAdmin ? params.get('for') ?? me : me;

  return (
    <Loader query={periods}>
      {(list) => {
        // Open periods first (soonest first), then closed ones, newest first.
        const ordered = [...list.filter((p) => p.isOpen).reverse(), ...list.filter((p) => !p.isOpen)];
        const period = ordered.find((p) => p.id === params.get('period')) ?? ordered[0];
        const pick = (id: string) => setParams((prev) => { const next = new URLSearchParams(prev); next.set('period', id); return next; });
        return (
          <>
            <PageHeader title="Availability" subtitle={period ? `${formatRange(period.startDate, period.endDate)} · ${period.isOpen ? 'open until an admin closes it' : 'closed'}` : undefined}
              actions={forUser !== me ? <Link to={`/stores/${storeId}/availability-periods`}>Back to availability periods</Link> : undefined} />
            {ordered.length > 1 && (
              <Field label="Period">
                <Select value={period.id} onChange={(e) => pick(e.target.value)}>
                  {ordered.map((p) => <option key={p.id} value={p.id}>{formatRange(p.startDate, p.endDate)}{p.isOpen ? '' : ' (closed)'}</option>)}
                </Select>
              </Field>
            )}
            {period ? <PeriodAnswer key={`${period.id}-${forUser}`} period={period} userId={forUser} />
              : <Empty>No availability period is open right now. You'll get a notification when your manager opens one.</Empty>}
          </>
        );
      }}
    </Loader>
  );
}

function PeriodAnswer({ period, userId }: { period: Period; userId: string }) {
  const { userId: me } = useStore();
  const submissions = useSubmissions(period.id);
  const shiftTypes = useShiftTypes();
  const members = useMembers();
  return (
    <Loader query={submissions}>
      {(list) => (
        <Loader query={shiftTypes}>
          {(types) => (
            <Loader query={members}>
              {(people) => {
                const person = people.find((m) => m.userId === userId);
                // Only shifts this person can staff: qualified for one of the shift's allowed work types.
                const mine = new Set(person?.workTypes.filter((w) => !w.archived).map((w) => w.id));
                const canWork = types.filter((t) => t.workTypeIds.some((id) => mine.has(id)));
                return (
                  <>
                    {userId !== me && <Banner tone="warn">You're filling this in for {person?.user.name ?? 'someone else'}.</Banner>}
                    <AnswerForm period={period} userId={userId} types={canWork} hidden={types.length - canWork.length} existing={list.find((s) => s.userId === userId)} />
                  </>
                );
              }}
            </Loader>
          )}
        </Loader>
      )}
    </Loader>
  );
}

function AnswerForm({ period, userId, types, hidden, existing }: { period: Period; userId: string; types: ShiftType[]; hidden: number; existing?: Submission }) {
  const { save, withdraw } = useSubmissionActions(period.id, userId);
  const [range, setRange] = useState<Range>(() => ({ min: existing?.preferredMinShifts ?? null, max: existing?.preferredMaxShifts ?? null }));
  const [picks, setPicks] = useState(() => new Set((existing?.preferredShifts ?? []).map((s) => `${s.dayOfWeek}|${s.shiftTypeId}`)));
  const [days, setDays] = useState<SubmissionBody['days']>(() => existing?.days ?? []);
  const [off, setOff] = useState(() => new Set(existing?.unavailableDates ?? []));
  // A day off has no times: marking one clears that date's ranges.
  const toggleOff = (date: string) => {
    setOff((o) => { const next = new Set(o); if (next.has(date)) next.delete(date); else next.add(date); return next; });
    setDays((list) => list.filter((d) => d.date !== date));
  };
  const [saved, setSaved] = useState('');
  const readOnly = !period.isOpen;
  const error = save.error ?? withdraw.error;

  const submit = () => {
    setSaved('');
    const unavailableDates = [...off].sort();
    const staffable = new Set(types.map((t) => t.id)); // drop picks for shifts the person can no longer work
    const body: SubmissionBody = period.entryMode === 'SHIFT'
      ? { preferredMinShifts: range.min, preferredMaxShifts: range.max, days: [], unavailableDates, preferredShifts: [...picks].map((k) => { const [dayOfWeek, shiftTypeId] = k.split('|'); return { dayOfWeek: dayOfWeek as SubmissionBody['preferredShifts'][number]['dayOfWeek'], shiftTypeId }; }).filter((p) => staffable.has(p.shiftTypeId)) }
      : { preferredMinShifts: range.min, preferredMaxShifts: range.max, days: days.filter((d) => d.ranges.length && !off.has(d.date)), unavailableDates, preferredShifts: [] };
    save.mutate(body, { onSuccess: () => setSaved('Availability saved.') });
  };

  return (
    <Card>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {readOnly && <Banner>This period is closed. {existing ? "Here's what was sent." : 'Nothing was sent for it.'}</Banner>}
        {error && <Banner tone="error">{errorMessage(error)}</Banner>}
        {saved && <Banner>{saved}</Banner>}
        {period.entryMode === 'SHIFT'
          ? <ShiftPicker types={types} hidden={hidden} picks={picks} setPicks={setPicks} readOnly={readOnly} />
          : <TimeRanges period={period} days={days} setDays={setDays} off={off} readOnly={readOnly} />}
        <DaysOffCalendar start={period.startDate} end={period.endDate} off={off} toggle={toggleOff} readOnly={readOnly} />
        <ShiftRange range={range} setRange={setRange} readOnly={readOnly} />
        {!readOnly && (
          <div className="row">
            <Button type="submit" variant="primary" disabled={save.isPending}>Save availability</Button>
            {existing && <Button variant="danger" disabled={withdraw.isPending} onClick={() => withdraw.mutate(undefined, { onSuccess: () => { setPicks(new Set()); setDays([]); setOff(new Set()); setRange({ min: null, max: null }); setSaved('Availability withdrawn.'); } })}>Withdraw</Button>}
          </div>
        )}
        <p className="muted small">{period.entryMode === 'SHIFT' ? "Tap the shifts you'd like to work. Leaving a day empty means you'd rather not." : 'Add the times you can work on each date. Leave a date empty if you can’t.'} You can change your answer until the period closes.</p>
      </form>
    </Card>
  );
}

type Range = { min: number | null; max: number | null };

/**
 * Shifts a week as a range: "at least" and "at most", each with its own stepper. Either end can be left open.
 * Moving one end past the other drags the other along, so the range never runs backwards.
 */
function ShiftRange({ range, setRange, readOnly }: { range: Range; setRange: (f: (r: Range) => Range) => void; readOnly: boolean }) {
  const clamp = (n: number) => Math.min(31, Math.max(0, n));
  const setMin = (n: number) => setRange((r) => ({ min: clamp(n), max: r.max !== null && r.max < n ? clamp(n) : r.max }));
  const setMax = (n: number) => setRange((r) => ({ max: clamp(n), min: r.min !== null && r.min > n ? clamp(n) : r.min }));
  const summary = shiftsAWeek(range.min, range.max);
  const side = (label: string, value: number | null, set: (n: number) => void, start: number, clear: () => void) => (
    <div className="row" role="group" aria-label={label}>
      <span className="small" style={{ minWidth: 64 }}>{label}</span>
      <Button aria-label={`${label}: fewer`} disabled={readOnly || !value} onClick={() => set((value ?? 0) - 1)}>−</Button>
      <output aria-live="polite" aria-label={label} style={{ minWidth: 48, textAlign: 'center' }}>{value ?? 'Any'}</output>
      <Button aria-label={`${label}: more`} disabled={readOnly || (value ?? 0) >= 31} onClick={() => set(value === null ? start : value + 1)}>+</Button>
      {value !== null && !readOnly && <Button variant="link" aria-label={`Clear ${label.toLowerCase()}`} onClick={clear}>Any</Button>}
    </div>
  );
  return (
    <fieldset className="plain">
      <legend className="field">Shifts I'd like per week</legend>
      <div className="stack" style={{ gap: 6 }}>
        {side('At least', range.min, setMin, 1, () => setRange((r) => ({ ...r, min: null })))}
        {side('At most', range.max, setMax, Math.max(range.min ?? 1, 1), () => setRange((r) => ({ ...r, max: null })))}
        <p className="muted small" role="status" aria-label="Shifts I'd like per week">
          {summary ? `${summary[0].toUpperCase()}${summary.slice(1)}` : 'No preference'}
          {summary && !readOnly && <> · <Button variant="link" onClick={() => setRange(() => ({ min: null, max: null }))}>No preference</Button></>}
        </p>
      </div>
    </fieldset>
  );
}

function ShiftPicker({ types, hidden, picks, setPicks, readOnly }: { types: ShiftType[]; hidden: number; picks: Set<string>; setPicks: (f: (s: Set<string>) => Set<string>) => void; readOnly: boolean }) {
  if (types.length === 0) return <p className="muted">{hidden ? "There are no shifts you're qualified to work yet. Your manager sets this on the Team page." : 'This store has no shift types yet.'}</p>;
  const toggle = (k: string) => setPicks((s) => { const next = new Set(s); if (next.has(k)) next.delete(k); else next.add(k); return next; });
  return (
    <div className="stack" style={{ gap: 6 }}>
    {hidden > 0 && <p className="muted small">Shifts that need a role you're not qualified for aren't shown.</p>}
    <div className="pick-grid">
      {WEEKDAYS.map(([day, long]) => {
        const running = sortShiftTypes(types.filter((t) => t.dayTimes.some((d) => d.dayOfWeek === day)), day);
        return (
          <div key={day} className="pick-day" role="group" aria-label={long}>
            <strong className="small">{long.slice(0, 3)}</strong>
            {running.length === 0 && <span className="muted small">No shifts</span>}
            {running.map((t) => {
              const k = `${day}|${t.id}`;
              const hours = t.dayTimes.find((d) => d.dayOfWeek === day)!;
              return (
                <button key={t.id} type="button" className="chip" aria-pressed={picks.has(k)} disabled={readOnly} onClick={() => toggle(k)}
                  aria-label={`${t.name} on ${long}, ${hours.startTime} to ${hours.endTime}`}>
                  {t.name}<span className="small muted"> {hours.startTime}–{hours.endTime}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
    </div>
  );
}

function TimeRanges({ period, days, setDays, off, readOnly }: { period: Period; days: SubmissionBody['days']; setDays: (f: (d: SubmissionBody['days']) => SubmissionBody['days']) => void; off: Set<string>; readOnly: boolean }) {
  const rangesFor = (date: string) => days.find((d) => d.date === date)?.ranges ?? [];
  const setRanges = (date: string, ranges: SubmissionBody['days'][number]['ranges']) =>
    setDays((list) => [...list.filter((d) => d.date !== date), { date, ranges }].sort((a, b) => a.date.localeCompare(b.date)));
  return (
    <ul className="plain-list">
      {datesBetween(period.startDate, period.endDate).map((date) => {
        const label = formatDay(date);
        const ranges = rangesFor(date);
        return (
          <li key={date} className="date-row" role="group" aria-label={label}>
            <strong className="small" style={{ minWidth: 90 }}>{label}</strong>
            <div className="stack" style={{ gap: 6, flex: 1 }}>
              {off.has(date) ? <span className="small">Day off</span> : ranges.length === 0 && <span className="muted small">Not available</span>}
              {ranges.map((r, i) => (
                <div key={i} className="row">
                  <TextInput type="time" aria-label={`${label} from`} disabled={readOnly} required value={r.startTime} style={{ width: 130 }}
                    onChange={(e) => setRanges(date, ranges.map((x, j) => (j === i ? { ...x, startTime: e.target.value } : x)))} />
                  <span>to</span>
                  <TextInput type="time" aria-label={`${label} to`} disabled={readOnly} required value={r.endTime} style={{ width: 130 }}
                    onChange={(e) => setRanges(date, ranges.map((x, j) => (j === i ? { ...x, endTime: e.target.value } : x)))} />
                  {!readOnly && <Button variant="link" aria-label={`Remove a time on ${label}`} onClick={() => setRanges(date, ranges.filter((_, j) => j !== i))}>Remove</Button>}
                </div>
              ))}
            </div>
            {!readOnly && !off.has(date) && <Button aria-label={`Add a time on ${label}`} onClick={() => setRanges(date, [...ranges, { startTime: '', endTime: '' }])}>+ Add time</Button>}
          </li>
        );
      })}
    </ul>
  );
}
