import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useStore } from '@/app/store';
import { sortShiftTypes, useMembers, useShiftTypes, useTemplates, useWorkTypes, type Member, type ShiftType, type WorkType } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { addDays, formatDay, formatRange } from '@/lib/dates';
import { Banner, Button, Loader, TextArea } from '@/ui';
import { DAYS } from '../setup/api';
import { scheduleRange, unfilled, useBuilderActions, useRevisions, useSchedule, useValidation, type Assignment, type Day, type Issue, type Schedule } from './api';
import { describeIssue, personName, slotLabel } from './issues';
import { SlotPanel } from './SlotPanel';
import { ReviewTab } from './ReviewTab';

/** Screens 11 and 12: the builder (Build tab) and the week as text (Review tab). */
export function SchedulePage() {
  const { scheduleId = '' } = useParams();
  const schedule = useSchedule(scheduleId);
  const members = useMembers(true);
  const shiftTypes = useShiftTypes();
  const workTypes = useWorkTypes(true);
  return (
    <Loader query={schedule}>
      {(s) => (
        <Loader query={members}>
          {(people) => (
            <Loader query={shiftTypes}>
              {(shifts) => (
                <Loader query={workTypes}>
                  {(roles) => <Builder schedule={s} people={people} shifts={shifts} roles={roles} />}
                </Loader>
              )}
            </Loader>
          )}
        </Loader>
      )}
    </Loader>
  );
}

export interface BuilderData { schedule: Schedule; people: Member[]; shifts: ShiftType[]; roles: WorkType[] }
type Gate = 'review' | 'publish' | 'look';
const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function Builder({ schedule, people, shifts, roles }: BuilderData) {
  const { storeId } = useStore();
  const [tab, setTab] = useState<'build' | 'review'>('build');
  const [weekId, setWeekId] = useState<string | undefined>(schedule.weeks[0]?.id);
  const [selectedId, setSelectedId] = useState<string>();
  const [gate, setGate] = useState<{ kind: Gate; issues: Issue[] }>();
  const [saved, setSaved] = useState('');
  const [published, setPublished] = useState<number>();
  const validation = useValidation(schedule.id);
  const actions = useBuilderActions(schedule.id, () => setSaved(clock()));
  const templates = useTemplates();
  const [note, setNote] = useState(schedule.draftNote ?? '');

  const week = schedule.weeks.find((w) => w.id === weekId) ?? schedule.weeks[0];
  const readOnly = schedule.status === 'ARCHIVED';
  const next = (schedule.revision?.number ?? 0) + 1;
  const issues = validation.data ? [...validation.data.errors, ...validation.data.warnings] : [];
  const where = locate(schedule);
  const selected = selectedId ? where.get(selectedId) : undefined;

  // Autosave the note a moment after typing stops.
  const lastNote = useRef(schedule.draftNote ?? '');
  useEffect(() => {
    if (note === lastNote.current || readOnly) return;
    const t = setTimeout(() => { lastNote.current = note; actions.saveNote.mutate(note || null); }, 800);
    return () => clearTimeout(t);
  }, [note]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveNow = () => { lastNote.current = note; actions.saveNote.mutate(note || null); };

  const proceed = (kind: Gate) => {
    setGate(undefined);
    if (kind === 'review') setTab('review');
    if (kind === 'publish') actions.publish.mutate(note || null, { onSuccess: (s) => { lastNote.current = ''; setNote(''); setPublished(s.revision?.number); } });
  };
  // Rules never block: issues are shown on the way to Review and to publishing, and the admin may go on anyway.
  const request = async (kind: Gate) => {
    const { data } = await validation.refetch();
    const found = data ? [...data.errors, ...data.warnings] : [];
    if (found.length) setGate({ kind, issues: found }); else proceed(kind);
  };
  const jump = (assignmentId: string) => {
    const at = where.get(assignmentId);
    if (!at) return;
    setGate(undefined); setTab('build'); setWeekId(at.weekId); setSelectedId(assignmentId);
  };
  const addWeek = () => {
    const last = schedule.weeks[schedule.weeks.length - 1];
    const monday = last ? addDays(last.weekStartDate, 7) : undefined;
    const template = templates.data?.find((t) => t.isDefault);
    if (monday) actions.addWeek.mutate({ weekStartDate: monday, weeklyTemplateId: template?.id ?? null }, { onSuccess: (s) => setWeekId(s.weeks.find((w) => w.weekStartDate === monday)?.id) });
  };
  const error = actions.saveNote.error ?? actions.publish.error ?? actions.addWeek.error;
  const status = schedule.status === 'DRAFT' ? 'Draft' : schedule.status === 'ARCHIVED' ? 'Archived' : `Published · revision ${schedule.revision?.number} live`;
  const busy = actions.saveNote.isPending || actions.update.isPending || actions.add.isPending || actions.remove.isPending || actions.batch.isPending;

  return (
    <div className="builder-page">
      <div className="bhead">
        <Link to={`/stores/${storeId}/schedules`} className="small">← Schedules</Link>
        <div className="btitle">
          <h1>{scheduleRange(schedule)}</h1>
          <span className="muted small">{status} · {schedule.weeks.length} {schedule.weeks.length === 1 ? 'week' : 'weeks'} · {unfilled(schedule)} unfilled</span>
        </div>
        <div className="seg tabs-seg" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'build'} onClick={() => setTab('build')}>Build</button>
          <button type="button" role="tab" aria-selected={tab === 'review'} onClick={() => tab !== 'review' && request('review')}>Review</button>
        </div>
        {tab === 'build' && (
          <div className="seg weeks-seg" role="group" aria-label="Weeks">
            {schedule.weeks.map((w) => (
              <button type="button" key={w.id} aria-pressed={w.id === week?.id} onClick={() => setWeekId(w.id)}
                aria-label={`Week of ${formatRange(w.weekStartDate, addDays(w.weekStartDate, 6))}`}>{formatDay(w.weekStartDate).slice(4)}</button>
            ))}
            {!readOnly && <button type="button" aria-label="Add a week" onClick={addWeek} disabled={!schedule.weeks.length || actions.addWeek.isPending}>+</button>}
          </div>
        )}
        {!readOnly && (
          <div className="bactions">
            <span className="muted small" aria-live="polite">
              {busy ? 'Saving…' : saved ? <><span className="ok-tick" aria-hidden="true">✓</span> Saved {saved} · autosave on</> : 'Autosave on'}
            </span>
            {issues.length > 0 && <Button variant="link" onClick={() => setGate({ kind: 'look', issues })}>{issues.length} {issues.length === 1 ? 'issue' : 'issues'}</Button>}
            <Button onClick={saveNow}>Save</Button>
            <Button variant="primary" disabled={actions.publish.isPending} onClick={() => request('publish')}>Publish revision {next}</Button>
          </div>
        )}
      </div>

      {readOnly && <div className="bstrip">Archived schedules are read-only. Unarchive it from the Schedules list to edit it.</div>}
      {published && <div className="bstrip" role="status"><strong>Revision {published} published.</strong> Employees now see it.</div>}
      {!published && schedule.revision && schedule.hasUnpublishedChanges && (
        <div className="bstrip"><strong>Revision {schedule.revision.number} is live.</strong> Employees keep seeing it until you publish revision {next}. Your edits below are saved but not released yet.</div>
      )}
      {error && <Banner tone="error">{errorMessage(error)}</Banner>}
      {gate && <IssueGate gate={gate} where={where} people={people} onGo={() => proceed(gate.kind)} onStay={() => setGate(undefined)} onJump={jump} />}

      <div role="tabpanel" aria-label={tab === 'build' ? 'Build' : 'Review'}>
        {!week ? <p className="muted">This schedule has no weeks.</p> : tab === 'build' ? (
          <div className="bbody">
            <div className="bmain">
              <WeekGrid days={week.days} shifts={shifts} people={people} issues={issues} selectedId={selectedId} onSelect={setSelectedId}
                readOnly={readOnly} onAdd={(day, shift) => {
                  const hours = shift.dayTimes.find((d) => d.dayOfWeek === day.dayOfWeek)!;
                  const role = roles.find((r) => !r.archived && shift.workTypeIds.includes(r.id)) ?? roles.find((r) => !r.archived);
                  if (role) actions.add.mutate({ scheduleDayId: day.id, workTypeId: role.id, shiftTypeId: shift.id, startTime: hours.startTime, endTime: hours.endTime }, { onSuccess: (a) => setSelectedId(a.id) });
                }} />
              <p className="muted small">Choose a slot, then a person in the panel. Every change saves straight away; Save forces the notes now. Employees only see changes once you publish.</p>
              <Notes scheduleId={schedule.id} next={next} note={note} setNote={setNote} readOnly={readOnly} people={people} />
            </div>
            <aside className="bside" aria-label="Slot details">
              {selected
                ? <SlotPanel key={selected.slot.id} slot={selected.slot} day={selected.day} weekDays={week.days} people={people} shifts={shifts} roles={roles} actions={actions} readOnly={readOnly}
                    issues={issues.filter((i) => i.assignmentId === selected.slot.id)} onClose={() => setSelectedId(undefined)} />
                : <section className="side-section"><p className="muted small">Selected slot</p><p className="muted">Choose a slot to see who can take it.</p></section>}
              <WeekIssues issues={issues} where={where} people={people} onJump={jump} />
            </aside>
          </div>
        ) : (
          <div className="review-page">
            <ReviewTab schedule={schedule} week={week} onWeek={setWeekId} people={people} shifts={shifts} roles={roles} actions={actions} readOnly={readOnly} />
            <Notes scheduleId={schedule.id} next={next} note={note} setNote={setNote} readOnly={readOnly} people={people} onReview />
          </div>
        )}
      </div>
    </div>
  );
}

/** Where each slot lives, for the panel and for jumping to an issue. */
function locate(schedule: Schedule) {
  const map = new Map<string, { slot: Assignment; day: Day; weekId: string }>();
  for (const w of schedule.weeks) for (const d of w.days) for (const a of d.assignments) map.set(a.id, { slot: a, day: d, weekId: w.id });
  return map;
}

function IssueGate({ gate, where, people, onGo, onStay, onJump }: {
  gate: { kind: Gate; issues: Issue[] }; where: ReturnType<typeof locate>; people: Member[];
  onGo: () => void; onStay: () => void; onJump: (assignmentId: string) => void;
}) {
  const errors = gate.issues.filter((i) => i.level === 'ERROR'), warnings = gate.issues.filter((i) => i.level === 'WARNING');
  const list = (title: string, items: Issue[]) => items.length > 0 && (
    <section aria-label={title}>
      <h3>{title} · {items.length}</h3>
      <ul className="plain-list">
        {items.map((i) => {
          const at = where.get(i.assignmentId);
          return (
            <li key={`${i.code}-${i.assignmentId}`}>
              <Button variant="link" onClick={() => onJump(i.assignmentId)}>{at ? slotLabel(at.slot, at.day) : 'A shift'}</Button>{' '}
              <span>{describeIssue(i, at?.slot, people)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
  return (
    <div className="card gate" role="alertdialog" aria-label="Before you go on">
      <div className="stack">
        <h2>{gate.kind === 'publish' ? 'Publish with these issues?' : 'This schedule has issues'}</h2>
        <p className="muted">Rules never block saving or publishing. Fix what matters, or carry on anyway.</p>
        {list('Errors', errors)}
        {list('Warnings', warnings)}
        <div className="row">
          {gate.kind !== 'look' && <Button variant="primary" onClick={onGo}>{gate.kind === 'publish' ? 'Publish anyway' : 'Go to Review anyway'}</Button>}
          <Button onClick={onStay}>{gate.kind === 'look' ? 'Close' : 'Keep editing'}</Button>
        </div>
      </div>
    </div>
  );
}

/** The panel's lower half: every issue in the schedule, each a link to its slot. */
function WeekIssues({ issues, where, people, onJump }: { issues: Issue[]; where: ReturnType<typeof locate>; people: Member[]; onJump: (id: string) => void }) {
  const shown = issues.slice(0, 8);
  return (
    <section className="side-section" aria-label="Issues">
      <h2 className="side-h">Issues · {issues.length}</h2>
      {issues.length === 0 && <p className="muted small">None. Nice.</p>}
      {shown.map((i) => {
        const at = where.get(i.assignmentId);
        return (
          <button type="button" key={`${i.code}-${i.assignmentId}`} className="warn-box" onClick={() => onJump(i.assignmentId)}>
            {at && <strong>{slotLabel(at.slot, at.day)}: </strong>}{describeIssue(i, at?.slot, people)}
          </button>
        );
      })}
      {issues.length > shown.length && <p className="muted small">And {issues.length - shown.length} more.</p>}
      <p className="muted small">Issues never block publishing. Publishing saves your changes and releases them to employees as the next revision. A published schedule can always be edited again.</p>
    </section>
  );
}

function rowHours(s: ShiftType) {
  const all = new Set(s.dayTimes.map((d) => `${d.startTime}–${d.endTime}`));
  return all.size === 1 ? [...all][0] : all.size ? 'Hours vary by day' : '';
}

function WeekGrid({ days, shifts, people, issues, selectedId, onSelect, onAdd, readOnly }: {
  days: Day[]; shifts: ShiftType[]; people: Member[]; issues: Issue[]; selectedId?: string; readOnly: boolean;
  onSelect: (id: string) => void; onAdd: (day: Day, shift: ShiftType) => void;
}) {
  const used = days.flatMap((d) => d.assignments);
  // Every active shift, plus any older shift this week still uses; slots without a shift go in "Extra".
  const rows = sortShiftTypes([...shifts, ...used.flatMap((a) => a.shiftType && !shifts.some((s) => s.id === a.shiftType!.id) ? [{ ...a.shiftType, workTypeIds: [] }] : [])]
    .filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i));
  const extra = used.some((a) => !a.shiftType);
  const flagged = new Set(issues.map((i) => i.assignmentId));
  const long = (day: Day) => DAYS.find((d) => d.day === day.dayOfWeek)!.long;
  const slots = (day: Day, shiftId: string | null) => day.assignments
    .filter((a) => (a.shiftType?.id ?? null) === shiftId)
    .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.workType.name.localeCompare(b.workType.name));
  const tile = (day: Day, a: Assignment, rowName: string) => {
    const name = a.userId ? personName(people, a.userId) : 'Empty';
    return (
      <button key={a.id} type="button" className={`slot ${a.userId ? '' : 'empty'}`} aria-pressed={a.id === selectedId} onClick={() => onSelect(a.id)}
        aria-label={`${long(day)} ${rowName} ${a.workType.name}: ${a.userId ? name : 'empty'}${flagged.has(a.id) ? ' (has issues)' : ''}`}>
        <strong>{flagged.has(a.id) && <span className="warn-text" aria-hidden="true">⚠ </span>}{name}</strong>
        <span>{a.workType.name}</span>
      </button>
    );
  };
  return (
    <div className="wgrid-scroll">
      <div className="wgrid" role="table" aria-label="Week">
        <div role="row" className="wrow">
          <span role="columnheader" />
          {days.map((d) => (
            <div role="columnheader" key={d.id} className="wday" aria-label={formatDay(d.date)}>
              <span className="wdow">{DAYS.find((x) => x.day === d.dayOfWeek)!.short.toUpperCase()}</span>
              <span className="wdate">{Number(d.date.slice(8))}</span>
            </div>
          ))}
        </div>
        {rows.map((s) => (
          <div role="row" className="wrow" key={s.id}>
            <div role="rowheader" className="wshift"><strong>{s.name}</strong><span className="muted small">{rowHours(s)}</span></div>
            {days.map((d) => {
              const runs = s.dayTimes.some((t) => t.dayOfWeek === d.dayOfWeek) && shifts.some((x) => x.id === s.id);
              const here = slots(d, s.id);
              return (
                <div role="cell" key={d.id} className="wcell" aria-label={`${long(d)} ${s.name}`}>
                  {here.map((a) => tile(d, a, s.name))}
                  {!runs && !here.length && <span className="muted small">Doesn't run</span>}
                  {runs && !readOnly && <button type="button" className="add-slot-btn" aria-label={`Add a slot to ${long(d)} ${s.name}`} onClick={() => onAdd(d, s)}>+ slot</button>}
                </div>
              );
            })}
          </div>
        ))}
        {extra && (
          <div role="row" className="wrow">
            <div role="rowheader" className="wshift"><strong>Extra</strong><span className="muted small">Outside the shifts</span></div>
            {days.map((d) => <div role="cell" key={d.id} className="wcell" aria-label={`${long(d)} Extra`}>{slots(d, null).map((a) => tile(d, a, 'Extra'))}</div>)}
          </div>
        )}
      </div>
    </div>
  );
}

function Notes({ scheduleId, next, note, setNote, readOnly, people, onReview }: {
  scheduleId: string; next: number; note: string; setNote: (n: string) => void; readOnly: boolean; people: Member[]; onReview?: boolean;
}) {
  const revisions = useRevisions(scheduleId);
  const [showOld, setShowOld] = useState(!onReview);
  const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const list = revisions.data ?? [];
  return (
    <section className="notes">
      <h2>Revision notes</h2>
      {!readOnly && (
        <label className="field">
          <span>Notes for revision {next}{onReview && <span className="muted" style={{ fontWeight: 400 }}> (the same notes as on the Build tab)</span>}</span>
          <TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed, for the people who read the publish email." />
        </label>
      )}
      {!onReview && <p className="muted small">Each revision keeps its own note when it's published. They stack below, newest first, and go out in the admins' publish email.</p>}
      {onReview && list.length > 0 && <Button variant="link" onClick={() => setShowOld(!showOld)}>{showOld ? 'Hide' : 'Show'} {list.length} earlier {list.length === 1 ? 'revision' : 'revisions'}</Button>}
      {showOld && list.map((r) => (
        <div key={r.number} className="rev">
          <strong className="small">Revision {r.number} · published {when(r.publishedAt)} by {personName(people, r.publishedBy).split(' ')[0]}</strong>
          <span className="muted">{r.note ?? 'No note.'}</span>
        </div>
      ))}
    </section>
  );
}
