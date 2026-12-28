import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useStore } from '@/app/store';
import { sortShiftTypes, useMembers, usePeriods, useShiftTypes, useSubmissions, type Member, type Period, type ShiftType, type Submission } from '@/app/data';
import { WEEKDAYS } from '@/modules/availability/AvailabilityPage';
import { errorMessage } from '@/lib/api';
import { formatDay, formatRange } from '@/lib/dates';
import { shiftsAWeek } from '@/lib/shifts';
import { Badge, Banner, Button, Card, Field, Loader, PageHeader, TextInput } from '@/ui';
import { usePeriodActions } from './api';

const MODES = { SHIFT: 'Shifts per weekday', TIME: 'Time ranges per date' } as const;

/** Screen 9: create periods, open and close them, see who has answered and everyone's answers side by side. Clicking a period's row shows it. */
export function PeriodsPage() {
  const periods = usePeriods();
  const members = useMembers();
  const [selectedId, setSelectedId] = useState<string>();
  const [viewed, setViewed] = useState(0); // bumps on every row click, so the answers scroll into sight even if already shown
  const [editingId, setEditingId] = useState<string>();
  const actions = usePeriodActions();
  const error = actions.open.error ?? actions.close.error ?? actions.remove.error;

  return (
    <>
      <PageHeader title="Availability periods" subtitle="Open a period so employees can say when they can work. Opening it sends everyone an availability request." />
      <CreatePeriod onCreated={setSelectedId} />
      {error && <Banner tone="error">{errorMessage(error)}</Banner>}
      <Loader query={periods}>
        {(list) => (
          <Loader query={members}>
            {(people) => {
              const selected = list.find((p) => p.id === selectedId) ?? list.find((p) => p.isOpen) ?? list[0];
              const editing = list.find((p) => p.id === editingId);
              if (list.length === 0) return <p className="muted">No periods yet.</p>;
              return (
                <>
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>Period</th><th>Mode</th><th>Status</th><th>Submitted</th><th><span className="sr-only">Actions</span></th></tr></thead>
                      <tbody>
                        {list.map((p) => <PeriodRow key={p.id} period={p} people={people} selected={p.id === selected?.id} onSelect={() => { setSelectedId(p.id); setViewed((n) => n + 1); }} onEdit={() => setEditingId(p.id)} />)}
                      </tbody>
                    </table>
                  </div>
                  {editing && <EditPeriod key={`edit-${editing.id}`} period={editing} onDone={() => setEditingId(undefined)} />}
                  {selected && <Answers key={`answers-${selected.id}`} period={selected} people={people} viewed={viewed} />}
                  {selected && <Summary key={`summary-${selected.id}`} period={selected} people={people} />}
                </>
              );
            }}
          </Loader>
        )}
      </Loader>
    </>
  );
}

function PeriodRow({ period: p, people, selected, onSelect, onEdit }: { period: Period; people: Member[]; selected: boolean; onSelect: () => void; onEdit: () => void }) {
  const { open, close, remove } = usePeriodActions();
  const submissions = useSubmissions(p.id);
  const answered = submissions.data?.filter((s) => people.some((m) => m.userId === s.userId)).length;
  const range = formatRange(p.startDate, p.endDate);
  const none = submissions.data?.length === 0;
  return (
    <tr aria-selected={selected} className={`clickable ${selected ? 'selected' : ''}`} onClick={onSelect}>
      <td><button type="button" className="btn link" aria-pressed={selected} onClick={(e) => { e.stopPropagation(); onSelect(); }}>{range}</button></td>
      <td>{MODES[p.entryMode]}</td>
      <td>{p.isOpen ? <Badge tone="ok">Open</Badge> : <Badge>Closed</Badge>}</td>
      <td>{answered === undefined ? '…' : `${answered} of ${people.length}`}</td>
      <td className="actions" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          {p.isOpen
            ? <Button aria-label={`Close ${range}`} disabled={close.isPending} onClick={() => close.mutate(p.id)}>Close</Button>
            : <Button aria-label={`Reopen ${range}`} disabled={open.isPending} onClick={() => open.mutate(p.id)}>Reopen</Button>}
          {none && <Button aria-label={`Edit ${range}`} onClick={onEdit}>Edit</Button>}
          {none && <Button variant="danger" aria-label={`Delete ${range}`} disabled={remove.isPending} onClick={() => remove.mutate(p.id)}>Delete</Button>}
        </div>
      </td>
    </tr>
  );
}

function PeriodFields({ start, end, mode, setStart, setEnd, setMode }: {
  start: string; end: string; mode: Period['entryMode']; setStart: (v: string) => void; setEnd: (v: string) => void; setMode: (v: Period['entryMode']) => void;
}) {
  return (
    <div className="form-row">
      <Field label="From"><TextInput type="date" required value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      <Field label="To"><TextInput type="date" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      <fieldset className="plain stack" style={{ gap: 4 }}>
        <legend className="field">Employees choose</legend>
        {(Object.keys(MODES) as Array<Period['entryMode']>).map((m) => (
          <label key={m} className="row"><input type="radio" name="entry-mode" checked={mode === m} onChange={() => setMode(m)} /> {MODES[m]}</label>
        ))}
      </fieldset>
    </div>
  );
}

function CreatePeriod({ onCreated }: { onCreated: (id: string) => void }) {
  const { create } = usePeriodActions();
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [mode, setMode] = useState<Period['entryMode']>('SHIFT');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ startDate: start, endDate: end, entryMode: mode }, { onSuccess: (p) => { onCreated(p.id); setStart(''); setEnd(''); } });
  };
  return (
    <Card title="New period">
      <form className="stack" onSubmit={submit}>
        {create.error && <Banner tone="error">{errorMessage(create.error)}</Banner>}
        <PeriodFields start={start} end={end} mode={mode} setStart={setStart} setEnd={setEnd} setMode={setMode} />
        <div><Button type="submit" variant="primary" disabled={create.isPending}>Create period</Button></div>
        <p className="muted small">The period opens straight away and everyone gets an availability request.</p>
      </form>
    </Card>
  );
}

function EditPeriod({ period: p, onDone }: { period: Period; onDone: () => void }) {
  const { update } = usePeriodActions();
  const [start, setStart] = useState(p.startDate);
  const [end, setEnd] = useState(p.endDate);
  const [mode, setMode] = useState(p.entryMode);
  return (
    <Card title={`Edit ${formatRange(p.startDate, p.endDate)}`}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); update.mutate({ id: p.id, startDate: start, endDate: end, entryMode: mode }, { onSuccess: onDone }); }}>
        {update.error && <Banner tone="error">{errorMessage(update.error)}</Banner>}
        <PeriodFields start={start} end={end} mode={mode} setStart={setStart} setEnd={setEnd} setMode={setMode} />
        <div className="row"><Button type="submit" variant="primary" disabled={update.isPending}>Save</Button><Button variant="link" onClick={onDone}>Cancel</Button></div>
        <p className="muted small">Dates and mode can only change until someone submits.</p>
      </form>
    </Card>
  );
}

/** Who has answered a period and who hasn't, with reminders and filling in for someone. */
function Answers({ period: p, people, viewed }: { period: Period; people: Member[]; viewed: number }) {
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!viewed) return;
    heading.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    heading.current?.focus({ preventScroll: true });
  }, [viewed]);
  const { storeId, userId: me } = useStore();
  const submissions = useSubmissions(p.id);
  const { remind } = usePeriodActions();
  const range = formatRange(p.startDate, p.endDate);
  const link = (userId: string) => `/stores/${storeId}/availability?period=${p.id}&for=${userId}`;
  return (
    <div ref={heading} tabIndex={-1} role="region" aria-label={`${range} · who has answered`} className="focus-target">
    <Card title={`${range} · who has answered`}>
      <Loader query={submissions}>
        {(list) => {
          const byUser = new Map(list.map((s) => [s.userId, s]));
          const answered = people.filter((m) => byUser.has(m.userId));
          const missing = people.filter((m) => !byUser.has(m.userId));
          const toRemind = missing.filter((m) => m.userId !== me).length; // reminders never go to the sender
          return (
            <div className="stack">
              {remind.data && <Banner>{remind.data.userIds.length === 0 ? 'Everyone has answered; no reminder sent.' : `Reminder sent to ${remind.data.userIds.length} ${remind.data.userIds.length === 1 ? 'person' : 'people'}.`}</Banner>}
              {remind.error && <Banner tone="error">{errorMessage(remind.error)}</Banner>}
              <div className="answers">
                <section aria-label="Submitted">
                  <h3>Submitted · {answered.length}</h3>
                  <ul className="plain-list">
                    {answered.map((m) => (
                      <li key={m.userId}>
                        <div>{m.user.name}</div>
                        <div className="muted small">{summary(byUser.get(m.userId)!)}{p.isOpen && <> · <Link to={link(m.userId)}>Change for them</Link></>}</div>
                      </li>
                    ))}
                    {answered.length === 0 && <li className="muted small">Nobody yet.</li>}
                  </ul>
                </section>
                <section aria-label="Not yet">
                  <h3>Not yet · {missing.length}</h3>
                  <ul className="plain-list">
                    {missing.map((m) => (
                      <li key={m.userId} className="spread">
                        <span>{m.user.name}</span>
                        {p.isOpen && <Link to={link(m.userId)} aria-label={`Fill in for ${m.user.name}`}>Fill in for them</Link>}
                      </li>
                    ))}
                    {missing.length === 0 && <li className="muted small">Everyone has answered.</li>}
                  </ul>
                </section>
              </div>
              {p.isOpen && toRemind > 0 && (
                <div><Button disabled={remind.isPending} onClick={() => remind.mutate(p.id)}>Send a reminder to {toRemind} {toRemind === 1 ? 'person' : 'people'}</Button></div>
              )}
              <p className="muted small">No answer counts as "unknown", not "unavailable": the builder still offers these people, with a note.</p>
            </div>
          );
        }}
      </Loader>
    </Card>
    </div>
  );
}

/**
 * Everyone's answer for the period, one row each: what they can work (the shift picker in small, or
 * their hours for time-range periods), how many shifts they want and the days they can't work.
 * Every shift type shows, including ones the person isn't qualified for. The table scrolls sideways.
 */
function Summary({ period: p, people }: { period: Period; people: Member[] }) {
  const submissions = useSubmissions(p.id);
  const shiftTypes = useShiftTypes();
  const range = formatRange(p.startDate, p.endDate);
  const rows = [...people].sort((a, b) => a.user.name.localeCompare(b.user.name));
  return (
    <section role="region" aria-label={`${range} · everyone's availability`}>
      <Card title={`${range} · everyone's availability`}>
        <Loader query={submissions}>
          {(list) => (
            <Loader query={shiftTypes}>
              {(types) => {
                const byUser = new Map(list.map((s) => [s.userId, s]));
                return (
                  <div className="summary-scroll" tabIndex={0} aria-label="Availability table, scrolls sideways">
                    <table className={`table summary ${p.entryMode === 'SHIFT' ? 'by-shift' : 'by-time'}`}>
                      <thead><tr><th>Person</th><th>{p.entryMode === 'SHIFT' ? 'Shifts they can work' : 'Hours they can work'}</th><th>Preferred shifts</th><th>Can't work</th></tr></thead>
                      <tbody>
                        {rows.map((m) => {
                          const s = byUser.get(m.userId);
                          return (
                            <tr key={m.userId} aria-label={m.user.name}>
                              <td className="nowrap"><strong>{m.user.name}</strong></td>
                              {!s ? <td colSpan={3} className="muted">No answer yet</td> : <>
                                <td>{p.entryMode === 'SHIFT' ? <MiniWeek types={types} picks={s.preferredShifts} /> : <Hours days={s.days} />}</td>
                                <td className="nowrap">{shiftsAWeek(s.preferredMinShifts, s.preferredMaxShifts) ?? <span className="muted">No preference</span>}</td>
                                <td>{s.unavailableDates.length ? [...s.unavailableDates].sort().map(formatDay).join(', ') : <span className="muted">None</span>}</td>
                              </>}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              }}
            </Loader>
          )}
        </Loader>
      </Card>
    </section>
  );
}

/** The shift picker in small: each weekday's shift types in the usual order, picked ones filled in, the rest greyed. */
function MiniWeek({ types, picks }: { types: ShiftType[]; picks: Submission['preferredShifts'] }) {
  const picked = new Set(picks.map((x) => `${x.dayOfWeek}|${x.shiftTypeId}`));
  return (
    <div className="mini-week">
      {WEEKDAYS.map(([day, long]) => {
        const running = sortShiftTypes(types.filter((t) => t.dayTimes.some((d) => d.dayOfWeek === day)), day);
        return (
          <div key={day} className="mini-day" role="group" aria-label={long}>
            <span className="muted small">{long.slice(0, 3)}</span>
            {running.map((t) => {
              const on = picked.has(`${day}|${t.id}`);
              return <span key={t.id} className={`mini-tile ${on ? 'on' : ''}`} title={`${t.name}: ${on ? 'can work' : 'not picked'}`}><span className="sr-only">{on ? 'Can work ' : 'Not picked '}</span>{t.name}</span>;
            })}
          </div>
        );
      })}
    </div>
  );
}

/** Time-range answers as text: "Mon 5 Jan: 09:00–13:00, 17:00–21:00". */
function Hours({ days }: { days: Submission['days'] }) {
  if (!days.length) return <span className="muted">No hours given</span>;
  return (
    <ul className="plain-list hours-list">
      {[...days].sort((a, b) => a.date.localeCompare(b.date)).map((d) => (
        <li key={d.date} className="nowrap">{formatDay(d.date)}: {d.ranges.map((r) => `${r.startTime}–${r.endTime}`).join(', ')}</li>
      ))}
    </ul>
  );
}

/** "wants 3 a week · 8 shifts picked" or "· 5 days with times". */
function summary(s: Submission) {
  const range = shiftsAWeek(s.preferredMinShifts, s.preferredMaxShifts);
  const parts = [range ? `wants ${range}` : 'no preference on how many'];
  if (s.preferredShifts.length) parts.push(`${s.preferredShifts.length} ${s.preferredShifts.length === 1 ? 'shift' : 'shifts'} picked`);
  if (s.days.length) parts.push(`${s.days.length} ${s.days.length === 1 ? 'day' : 'days'} with times`);
  if (!s.preferredShifts.length && !s.days.length) parts.push('nothing picked');
  if (s.unavailableDates.length) parts.push(`${s.unavailableDates.length} ${s.unavailableDates.length === 1 ? 'day' : 'days'} off`);
  return parts.join(' · ');
}
