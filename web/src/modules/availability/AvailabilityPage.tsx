import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useStore } from '@/app/store';
import { useMembers, usePeriods, useShiftTypes, useSubmissions, type Period, type ShiftType, type Submission } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { datesBetween, formatDay, formatRange } from '@/lib/dates';
import { Banner, Button, Card, Empty, Field, Loader, PageHeader, Select, TextInput } from '@/ui';
import { useSubmissionActions, type SubmissionBody } from './api';

const WEEKDAYS = [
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
  const name = members.data?.find((m) => m.userId === userId)?.user.name;
  return (
    <Loader query={submissions}>
      {(list) => (
        <Loader query={shiftTypes}>
          {(types) => (
            <>
              {userId !== me && <Banner tone="warn">You're filling this in for {name ?? 'someone else'}.</Banner>}
              <AnswerForm period={period} userId={userId} types={types} existing={list.find((s) => s.userId === userId)} />
            </>
          )}
        </Loader>
      )}
    </Loader>
  );
}

function AnswerForm({ period, userId, types, existing }: { period: Period; userId: string; types: ShiftType[]; existing?: Submission }) {
  const { save, withdraw } = useSubmissionActions(period.id, userId);
  const [count, setCount] = useState<number | null>(existing?.preferredNumShifts ?? null);
  const [picks, setPicks] = useState(() => new Set((existing?.preferredShifts ?? []).map((s) => `${s.dayOfWeek}|${s.shiftTypeId}`)));
  const [days, setDays] = useState<SubmissionBody['days']>(() => existing?.days ?? []);
  const [saved, setSaved] = useState('');
  const readOnly = !period.isOpen;
  const error = save.error ?? withdraw.error;

  const submit = () => {
    setSaved('');
    const body: SubmissionBody = period.entryMode === 'SHIFT'
      ? { preferredNumShifts: count, days: [], preferredShifts: [...picks].map((k) => { const [dayOfWeek, shiftTypeId] = k.split('|'); return { dayOfWeek: dayOfWeek as SubmissionBody['preferredShifts'][number]['dayOfWeek'], shiftTypeId }; }) }
      : { preferredNumShifts: count, days: days.filter((d) => d.ranges.length), preferredShifts: [] };
    save.mutate(body, { onSuccess: () => setSaved('Availability saved.') });
  };

  return (
    <Card>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {readOnly && <Banner>This period is closed. {existing ? "Here's what was sent." : 'Nothing was sent for it.'}</Banner>}
        {error && <Banner tone="error">{errorMessage(error)}</Banner>}
        {saved && <Banner>{saved}</Banner>}
        {period.entryMode === 'SHIFT'
          ? <ShiftPicker types={types} picks={picks} setPicks={setPicks} readOnly={readOnly} />
          : <TimeRanges period={period} days={days} setDays={setDays} readOnly={readOnly} />}
        <fieldset className="plain">
          <legend className="field">Shifts I'd like per week</legend>
          <div className="row">
            <Button aria-label="Fewer shifts" disabled={readOnly || !count} onClick={() => setCount((c) => Math.max(0, (c ?? 0) - 1))}>−</Button>
            <output aria-live="polite" aria-label="Shifts I'd like per week" style={{ minWidth: 90, textAlign: 'center' }}>{count ?? 'No preference'}</output>
            <Button aria-label="More shifts" disabled={readOnly || (count ?? 0) >= 31} onClick={() => setCount((c) => Math.min(31, (c ?? 0) + 1))}>+</Button>
            {count !== null && !readOnly && <Button variant="link" onClick={() => setCount(null)}>No preference</Button>}
          </div>
        </fieldset>
        {!readOnly && (
          <div className="row">
            <Button type="submit" variant="primary" disabled={save.isPending}>Save availability</Button>
            {existing && <Button variant="danger" disabled={withdraw.isPending} onClick={() => withdraw.mutate(undefined, { onSuccess: () => { setPicks(new Set()); setDays([]); setCount(null); setSaved('Availability withdrawn.'); } })}>Withdraw</Button>}
          </div>
        )}
        <p className="muted small">{period.entryMode === 'SHIFT' ? "Tap the shifts you'd like to work. Leaving a day empty means you'd rather not." : 'Add the times you can work on each date. Leave a date empty if you can’t.'} You can change your answer until the period closes.</p>
      </form>
    </Card>
  );
}

function ShiftPicker({ types, picks, setPicks, readOnly }: { types: ShiftType[]; picks: Set<string>; setPicks: (f: (s: Set<string>) => Set<string>) => void; readOnly: boolean }) {
  if (types.length === 0) return <p className="muted">This store has no shift types yet.</p>;
  const toggle = (k: string) => setPicks((s) => { const next = new Set(s); if (next.has(k)) next.delete(k); else next.add(k); return next; });
  return (
    <div className="pick-grid">
      {WEEKDAYS.map(([day, long]) => {
        const running = types.filter((t) => t.dayTimes.some((d) => d.dayOfWeek === day));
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
  );
}

function TimeRanges({ period, days, setDays, readOnly }: { period: Period; days: SubmissionBody['days']; setDays: (f: (d: SubmissionBody['days']) => SubmissionBody['days']) => void; readOnly: boolean }) {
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
              {ranges.length === 0 && <span className="muted small">Not available</span>}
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
            {!readOnly && <Button aria-label={`Add a time on ${label}`} onClick={() => setRanges(date, [...ranges, { startTime: '', endTime: '' }])}>+ Add time</Button>}
          </li>
        );
      })}
    </ul>
  );
}
