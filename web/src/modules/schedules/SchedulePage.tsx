import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useStore } from '@/app/store';
import { sortShiftTypes, useMembers, useShiftTypes, useTemplates, useWorkTypes, type Member, type ShiftType, type WorkType } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { addDays, formatDay, formatRange } from '@/lib/dates';
import { Badge, Banner, Button, Card, Loader, PageHeader, TextArea } from '@/ui';
import { DAYS } from '../setup/api';
import { scheduleRange, unfilled, useBuilderActions, useRevisions, useSchedule, useValidation, type Assignment, type Day, type Issue, type Schedule } from './api';
import { SlotPanel } from './SlotPanel';
import { ReviewTab } from './ReviewTab';
import { tileColor } from '../setup/tiles';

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
type Gate = 'review' | 'publish';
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
  const actions = useBuilderActions(schedule.id, () => setSaved(`Saved ${clock()}`));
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
    else actions.publish.mutate(note || null, { onSuccess: (s) => { lastNote.current = ''; setNote(''); setPublished(s.revision?.number); } });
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

  return (
    <div className="stack">
      <Link to={`/stores/${storeId}/schedules`} className="small">← Schedules</Link>
      <PageHeader title={scheduleRange(schedule)}
        subtitle={`${status} · ${schedule.weeks.length} ${schedule.weeks.length === 1 ? 'week' : 'weeks'} · ${unfilled(schedule)} unfilled`}
        actions={!readOnly && <>
          <span className="muted small" aria-live="polite">{actions.saveNote.isPending ? 'Saving…' : saved}</span>
          {issues.length > 0 && <Badge tone="warn">{issues.length} {issues.length === 1 ? 'issue' : 'issues'}</Badge>}
          <Button onClick={saveNow}>Save</Button>
          <Button variant="primary" disabled={actions.publish.isPending} onClick={() => request('publish')}>Publish revision {next}</Button>
        </>} />
      {readOnly && <Banner>Archived schedules are read-only. Unarchive it from the Schedules list to edit it.</Banner>}
      {published && <Banner>Revision {published} published. Employees now see it.</Banner>}
      {!published && schedule.revision && schedule.hasUnpublishedChanges && (
        <Banner tone="warn">Revision {schedule.revision.number} is live. Employees keep seeing it until you publish revision {next}. Your edits are saved but not released yet.</Banner>
      )}
      {error && <Banner tone="error">{errorMessage(error)}</Banner>}
      {gate && <IssueGate gate={gate} where={where} people={people} onGo={() => proceed(gate.kind)} onStay={() => setGate(undefined)} onJump={jump} />}

      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'build'} onClick={() => setTab('build')}>Build</button>
        <button type="button" role="tab" aria-selected={tab === 'review'} onClick={() => tab !== 'review' && request('review')}>Review</button>
      </div>

      <div className="row" role="group" aria-label="Weeks">
        {schedule.weeks.map((w) => (
          <Button key={w.id} aria-pressed={w.id === week?.id} variant={w.id === week?.id ? 'primary' : 'default'} onClick={() => setWeekId(w.id)}
            aria-label={`Week of ${formatRange(w.weekStartDate, addDays(w.weekStartDate, 6))}`}>{formatDay(w.weekStartDate).slice(4)}</Button>
        ))}
        {!readOnly && <Button variant="link" onClick={addWeek} disabled={!schedule.weeks.length || actions.addWeek.isPending}>+ Add a week</Button>}
      </div>

      <div role="tabpanel" aria-label={tab === 'build' ? 'Build' : 'Review'}>
        {!week ? <p className="muted">This schedule has no weeks.</p> : tab === 'build' ? (
          <div className="builder">
            <WeekGrid days={week.days} shifts={shifts} roles={roles} people={people} issues={issues} selectedId={selectedId} onSelect={setSelectedId}
              readOnly={readOnly} onAdd={(day, shift) => {
                const hours = shift.dayTimes.find((d) => d.dayOfWeek === day.dayOfWeek)!;
                const role = roles.find((r) => !r.archived && shift.workTypeIds.includes(r.id)) ?? roles.find((r) => !r.archived);
                if (role) actions.add.mutate({ scheduleDayId: day.id, workTypeId: role.id, shiftTypeId: shift.id, startTime: hours.startTime, endTime: hours.endTime }, { onSuccess: (a) => setSelectedId(a.id) });
              }} />
            {selected
              ? <SlotPanel key={selected.slot.id} slot={selected.slot} day={selected.day} people={people} shifts={shifts} roles={roles} actions={actions} readOnly={readOnly}
                  issues={issues.filter((i) => i.assignmentId === selected.slot.id)} onClose={() => setSelectedId(undefined)} />
              : <Card><p className="muted">Choose a slot to see who can take it. Every change saves straight away; employees only see changes once you publish.</p></Card>}
          </div>
        ) : <ReviewTab week={week} people={people} />}
      </div>

      <Notes scheduleId={schedule.id} next={next} note={note} setNote={setNote} readOnly={readOnly} />
    </div>
  );
}

/** Where each slot lives, for the panel and for jumping to an issue. */
function locate(schedule: Schedule) {
  const map = new Map<string, { slot: Assignment; day: Day; weekId: string }>();
  for (const w of schedule.weeks) for (const d of w.days) for (const a of d.assignments) map.set(a.id, { slot: a, day: d, weekId: w.id });
  return map;
}

const personName = (people: Member[], userId: string | null) => (userId && people.find((p) => p.userId === userId)?.user.name) || 'Someone';
export function describeIssue(issue: Issue, slot: Assignment | undefined, people: Member[]) {
  const name = personName(people, issue.userId);
  const role = slot?.workType.name ?? 'this role';
  switch (issue.code) {
    case 'UNFILLED_ASSIGNMENT': return 'Nobody is assigned.';
    case 'WORK_TYPE_NOT_ALLOWED': return `${slot?.shiftType?.name ?? 'This shift'} doesn't normally take a ${role}.`;
    case 'EMPLOYEE_NOT_ACTIVE': return `${name} is no longer on the team.`;
    case 'EMPLOYEE_NOT_QUALIFIED': return `${name} isn't qualified as a ${role}.`;
    case 'OVERLAPPING_ASSIGNMENTS': return `${name} has another shift at the same time.`;
    case 'OUTSIDE_AVAILABILITY': return `${name} said they can't work then.`;
    case 'EMPLOYEE_NOT_PREFERRED': return `${name} didn't pick this shift.`;
  }
}
const slotLabel = (slot: Assignment, day: Day) => `${formatDay(day.date)} · ${slot.shiftType?.name ?? 'Extra shift'} · ${slot.workType.name}`;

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
          <Button variant="primary" onClick={onGo}>{gate.kind === 'publish' ? 'Publish anyway' : 'Go to Review anyway'}</Button>
          <Button onClick={onStay}>Keep editing</Button>
        </div>
      </div>
    </div>
  );
}

function WeekGrid({ days, shifts, roles, people, issues, selectedId, onSelect, onAdd, readOnly }: {
  days: Day[]; shifts: ShiftType[]; roles: WorkType[]; people: Member[]; issues: Issue[]; selectedId?: string; readOnly: boolean;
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
        style={{ background: a.userId ? tileColor(roles, a.workType.id) : undefined }}
        aria-label={`${long(day)} ${rowName} ${a.workType.name}: ${a.userId ? name : 'empty'}${flagged.has(a.id) ? ' (has issues)' : ''}`}>
        <span>{flagged.has(a.id) && <span aria-hidden="true">⚠ </span>}{name}</span>
        <span className="muted">{a.workType.name} · {a.startTime}–{a.endTime}</span>
      </button>
    );
  };
  return (
    <div className="template-grid" role="table" aria-label="Week">
      <div role="row" className="template-row">
        <div role="columnheader" />
        {days.map((d) => <div role="columnheader" key={d.id} className="small"><strong>{formatDay(d.date)}</strong></div>)}
      </div>
      {rows.map((s) => (
        <div role="row" className="template-row" key={s.id}>
          <div role="rowheader" className="small"><strong>{s.name}</strong></div>
          {days.map((d) => {
            const runs = s.dayTimes.some((t) => t.dayOfWeek === d.dayOfWeek) && shifts.some((x) => x.id === s.id);
            const here = slots(d, s.id);
            return (
              <div role="cell" key={d.id} className={`template-cell ${runs || here.length ? '' : 'off'}`} aria-label={`${long(d)} ${s.name}`}>
                {here.map((a) => tile(d, a, s.name))}
                {!runs && !here.length && <span className="muted small">Doesn't run</span>}
                {runs && !readOnly && <button type="button" className="add-slot" aria-label={`Add a slot to ${long(d)} ${s.name}`} onClick={() => onAdd(d, s)}>+ slot</button>}
              </div>
            );
          })}
        </div>
      ))}
      {extra && (
        <div role="row" className="template-row">
          <div role="rowheader" className="small"><strong>Extra</strong></div>
          {days.map((d) => <div role="cell" key={d.id} className="template-cell" aria-label={`${long(d)} Extra`}>{slots(d, null).map((a) => tile(d, a, 'Extra'))}</div>)}
        </div>
      )}
    </div>
  );
}

function Notes({ scheduleId, next, note, setNote, readOnly }: { scheduleId: string; next: number; note: string; setNote: (n: string) => void; readOnly: boolean }) {
  const revisions = useRevisions(scheduleId);
  const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <Card title="Revision notes">
      <div className="stack">
        {!readOnly && (
          <label className="field">Notes for revision {next}
            <TextArea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed, for the people who read the publish email." />
          </label>
        )}
        <p className="muted small">Each revision keeps its own note when it's published. They stack below, newest first.</p>
        {revisions.data?.map((r) => (
          <div key={r.number}>
            <strong className="small">Revision {r.number} · published {when(r.publishedAt)}</strong>
            <p className="small">{r.note ?? 'No note.'}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}
