import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useStore } from '@/app/store';
import { sortShiftTypes, useMembers, useShiftTypes, useTemplates, useWorkTypes, type Member, type ShiftType, type WorkType } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { addDays, formatDay, formatLongDay, formatRange } from '@/lib/dates';
import { Banner, Button, Loader, Modal, TextArea } from '@/ui';
import { DAYS } from '../setup/api';
import { scheduleRange, unfilled, useBuilderActions, useRevisions, useSchedule, useValidation, type Assignment, type Day, type Issue, type Schedule } from './api';
import { describeIssue, personName, slotLabel } from './issues';
import { SlotPanel } from './SlotPanel';
import { ReviewTab } from './ReviewTab';
import { newSlot, planToPuts, useScheduleEditor } from './editor';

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
const clock = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

function Builder({ schedule: server, people, shifts, roles }: BuilderData) {
  const { storeId } = useStore();
  const editor = useScheduleEditor(server);
  const schedule = editor.doc; // the local copy: edits show at once and save in the background
  const [tab, setTab] = useState<'build' | 'review'>('build');
  const [weekId, setWeekId] = useState<string | undefined>(schedule.weeks[0]?.id);
  const [picked, setPicked] = useState<string[]>([]);
  const anchor = useRef<string>(undefined), focus = useRef<string>(undefined);
  const [clip, setClip] = useState<{ userId: string | null }>();
  const [notice, setNotice] = useState('');
  const [gate, setGate] = useState<{ kind: Gate; issues: Issue[] }>();
  const [removing, setRemoving] = useState<Schedule['weeks'][number]>();
  const [published, setPublished] = useState<number>();
  const validation = useValidation(schedule.id);
  const actions = useBuilderActions(schedule.id);
  const templates = useTemplates();
  const [note, setNote] = useState(schedule.draftNote ?? '');

  const week = schedule.weeks.find((w) => w.id === weekId) ?? schedule.weeks[0];
  const readOnly = schedule.status === 'ARCHIVED';
  const next = (schedule.revision?.number ?? 0) + 1;
  const issues = validation.data ? [...validation.data.errors, ...validation.data.warnings] : [];
  const where = locate(schedule);
  const selection = picked.filter((id) => where.has(id)); // undo can remove a selected slot
  const selected = selection.length === 1 ? where.get(selection[0]) : undefined;
  const rows = week ? gridRows(week.days, shifts) : { rows: [], extra: false };
  const name = (userId: string | null) => (userId ? personName(people, userId) : 'nobody');

  // Autosave the note a moment after typing stops.
  const lastNote = useRef(schedule.draftNote ?? '');
  useEffect(() => {
    if (note === lastNote.current || readOnly) return;
    const t = setTimeout(() => { lastNote.current = note; actions.saveNote.mutate(note || null); }, 800);
    return () => clearTimeout(t);
  }, [note]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveNow = () => { lastNote.current = note; actions.saveNote.mutate(note || null); void editor.flush(); };

  // Edits, each one undo step.
  const change = (slot: Assignment, fields: Partial<Assignment>, label: string) =>
    editor.commit(label, [{ id: slot.id, dayId: where.get(slot.id)!.day.id, slot: { ...slot, ...fields } }]);
  const unassign = (ids: string[]) => {
    const filled = ids.map((id) => where.get(id)!).filter((at) => at.slot.userId);
    editor.commit(filled.length === 1 ? `Unassign ${name(filled[0].slot.userId)}` : `Unassign ${filled.length} slots`,
      filled.map((at) => ({ id: at.slot.id, dayId: at.day.id, slot: { ...at.slot, userId: null } })));
  };
  const select = (ids: string[], from?: string) => { setPicked(ids); anchor.current = from ?? ids[ids.length - 1]; focus.current = anchor.current; };

  const proceed = (kind: Gate) => {
    setGate(undefined);
    if (kind === 'review') setTab('review');
    if (kind === 'publish') actions.publish.mutate(note || null, { onSuccess: (s) => { lastNote.current = ''; setNote(''); setPublished(s.revision?.number); } });
  };
  // Rules never block: issues are shown on the way to Review and to publishing, and the admin may go on anyway.
  const request = async (kind: Gate) => {
    await editor.flush();
    const { data } = await validation.refetch();
    const found = data ? [...data.errors, ...data.warnings] : [];
    if (found.length) setGate({ kind, issues: found }); else proceed(kind);
  };
  const jump = (assignmentId: string) => {
    const at = where.get(assignmentId);
    if (!at) return;
    setGate(undefined); setTab('build'); setWeekId(at.weekId); select([assignmentId]);
  };
  const addWeek = async () => {
    const last = schedule.weeks[schedule.weeks.length - 1];
    const monday = last ? addDays(last.weekStartDate, 7) : undefined;
    const template = templates.data?.find((t) => t.isDefault);
    if (!monday) return;
    await editor.flush();
    actions.addWeek.mutate({ weekStartDate: monday, weeklyTemplateId: template?.id ?? null }, { onSuccess: (s) => setWeekId(s.weeks.find((w) => w.weekStartDate === monday)?.id) });
  };
  const removeWeek = async (w: Schedule['weeks'][number]) => {
    setRemoving(undefined);
    await editor.flush();
    actions.removeWeek.mutate(w.id, { onSuccess: (s) => {
      editor.clearHistory(); // its slots are gone, so earlier steps can't be replayed
      setPicked([]);
      if (w.id === week?.id) setWeekId(s.weeks[0]?.id);
    } });
  };

  // Keyboard: undo and redo, copy and paste one slot's person, Backspace empties, Shift+arrows and Ctrl+click select.
  const onKey = (e: KeyboardEvent) => {
    if (tab !== 'build' || gate || removing || typing(e.target)) return;
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (mod && key === 'z' && !readOnly) { e.preventDefault(); if (e.shiftKey) editor.redo(); else editor.undo(); return; }
    if (mod && key === 'y' && !readOnly) { e.preventDefault(); editor.redo(); return; }
    if (mod && key === 'c' && selected) { setClip({ userId: selected.slot.userId }); setNotice(`Copied ${selected.slot.userId ? name(selected.slot.userId) : 'an empty slot'}`); return; }
    if (mod && key === 'v' && selected && clip && !readOnly) {
      e.preventDefault();
      if (clip.userId !== selected.slot.userId) change(selected.slot, { userId: clip.userId }, clip.userId ? `Paste ${name(clip.userId)}` : 'Paste an empty slot');
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && selection.length && !readOnly) { e.preventDefault(); unassign(selection); return; }
    if (e.key === 'Escape' && selection.length) { setPicked([]); return; }
    if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && anchor.current && week) {
      const at = where.get(anchor.current);
      if (!at) return;
      e.preventDefault();
      const column = dayColumn(at.day, rows).map((a) => a.id);
      const from = column.indexOf(anchor.current), to = Math.max(0, Math.min(column.length - 1, column.indexOf(focus.current ?? anchor.current) + (e.key === 'ArrowUp' ? -1 : 1)));
      focus.current = column[to];
      setPicked(column.slice(Math.min(from, to), Math.max(from, to) + 1));
    }
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  useEffect(() => {
    const handler = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  const clickSlot = (id: string, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey) {
      if (selection.includes(id)) { const rest = selection.filter((x) => x !== id); setPicked(rest); anchor.current = focus.current = rest[rest.length - 1]; }
      else select([...selection, id], id);
    } else select([id]);
  };

  const error = actions.saveNote.error ?? actions.publish.error ?? actions.addWeek.error ?? actions.removeWeek.error;
  const status = schedule.status === 'DRAFT' ? 'Draft' : schedule.status === 'ARCHIVED' ? 'Archived' : `Published · revision ${schedule.revision?.number} live`;
  const busy = editor.saving || actions.saveNote.isPending;
  const range = (w: Schedule['weeks'][number]) => formatRange(w.weekStartDate, addDays(w.weekStartDate, 6));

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
              <span key={w.id} className={`week-tab ${w.id === week?.id ? 'on' : ''}`}>
                {schedule.weeks.length > 1 && !readOnly && <button type="button" className="week-x" aria-label={`Remove week of ${range(w)}`} title="Remove this week" onClick={() => setRemoving(w)}>×</button>}
                <button type="button" aria-pressed={w.id === week?.id} onClick={() => setWeekId(w.id)} aria-label={`Week of ${range(w)}`}>{formatDay(w.weekStartDate).slice(4)}</button>
              </span>
            ))}
            {!readOnly && <button type="button" aria-label="Add a week" onClick={addWeek} disabled={!schedule.weeks.length || actions.addWeek.isPending}>+</button>}
          </div>
        )}
        {!readOnly && (
          <div className="bactions">
            <span className="muted small" aria-live="polite">
              {busy ? 'Saving…' : editor.savedAt ? <><span className="ok-tick" aria-hidden="true">✓</span> Saved {clock(editor.savedAt)} · autosave on</> : 'Autosave on'}
            </span>
            <span className="seg undo-seg">
              <button type="button" disabled={!editor.canUndo} onClick={editor.undo} aria-label="Undo" title={editor.undoLabel ? `Undo: ${editor.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}>↶</button>
              <button type="button" disabled={!editor.canRedo} onClick={editor.redo} aria-label="Redo" title={editor.redoLabel ? `Redo: ${editor.redoLabel} (Ctrl+Shift+Z)` : 'Redo (Ctrl+Shift+Z)'}>↷</button>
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
      {editor.error && <Banner tone="error">{editor.error}</Banner>}
      {gate && <IssueGate gate={gate} where={where} people={people} onGo={() => proceed(gate.kind)} onStay={() => setGate(undefined)} onJump={jump} />}
      {removing && (
        <Modal label="Remove this week?" alert onClose={() => setRemoving(undefined)}>
          <div className="stack">
            <h2>Remove the week of {range(removing)}?</h2>
            <p>Its {removing.days.flatMap((d) => d.assignments).length} slots go with it. Undo can't bring a week back.</p>
            <div className="row">
              <Button variant="danger" onClick={() => removeWeek(removing)}>Remove week</Button>
              <Button data-autofocus onClick={() => setRemoving(undefined)}>Keep it</Button>
            </div>
          </div>
        </Modal>
      )}

      <div role="tabpanel" aria-label={tab === 'build' ? 'Build' : 'Review'}>
        {!week ? <p className="muted">This schedule has no weeks.</p> : tab === 'build' ? (
          <div className="bbody">
            <div className="bmain">
              <WeekGrid days={week.days} rows={rows} people={people} issues={issues} selection={selection} onSelect={clickSlot}
                readOnly={readOnly} onAdd={(day, shift) => {
                  const hours = shift.dayTimes.find((d) => d.dayOfWeek === day.dayOfWeek)!;
                  const role = roles.find((r) => !r.archived && shift.workTypeIds.includes(r.id)) ?? roles.find((r) => !r.archived);
                  if (!role) return;
                  const slot = newSlot({ userId: null, workType: role, shiftType: shift as unknown as Assignment['shiftType'], startTime: hours.startTime, endTime: hours.endTime });
                  editor.commit(`Add a ${shift.name} slot`, [{ id: slot.id, dayId: day.id, slot }]);
                  select([slot.id]);
                }} />
              <p className="muted small">Choose a slot, then a person in the panel. Ctrl+click or Shift+↑↓ picks several; Backspace empties them. Ctrl+C and Ctrl+V copy one slot's person to another; Ctrl+Z undoes. Changes save in the background; employees only see them once you publish.</p>
              <Notes scheduleId={schedule.id} next={next} note={note} setNote={setNote} readOnly={readOnly} people={people} />
            </div>
            <aside className="bside" aria-label="Slot details">
              {selected ? (
                <SlotPanel key={selected.slot.id} slot={selected.slot} day={selected.day} weekDays={week.days} people={people} shifts={shifts} roles={roles} readOnly={readOnly}
                  saved={editor.isSaved(selected.slot.id)} issues={issues.filter((i) => i.assignmentId === selected.slot.id)} onClose={() => setPicked([])}
                  onChange={(fields, label) => change(selected.slot, fields, label)}
                  onDelete={() => { editor.commit('Delete a slot', [{ id: selected.slot.id, dayId: selected.day.id, slot: null }]); setPicked([]); }} />
              ) : selection.length > 1 ? (
                <section className="side-section" aria-label="Selected slots">
                  <div className="spread"><p className="muted small">Selected</p><Button variant="link" onClick={() => setPicked([])}>Clear</Button></div>
                  <h2 className="side-title">Selected {selection.length} slots on {[...new Set(selection.map((id) => where.get(id)!.day.date))].sort().map(formatLongDay).join(', ')}</h2>
                  <p className="muted small">Backspace empties them; the slots stay. Ctrl+click adds or drops one; Shift+↑↓ grows or shrinks the range.</p>
                </section>
              ) : <section className="side-section"><p className="muted small">Selected slot</p><p className="muted">Choose a slot to see who can take it.</p></section>}
              <WeekIssues issues={issues} where={where} people={people} onJump={jump} />
            </aside>
          </div>
        ) : (
          <div className="review-page">
            <ReviewTab schedule={schedule} week={week} onWeek={setWeekId} people={people} shifts={shifts} roles={roles} readOnly={readOnly}
              onApply={(day, plan, label) => editor.commit(label, planToPuts(schedule, day.id, plan, roles, shifts))} />
            <Notes scheduleId={schedule.id} next={next} note={note} setNote={setNote} readOnly={readOnly} people={people} onReview />
          </div>
        )}
      </div>
      <span className="sr-only" aria-live="polite">{notice}</span>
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
    <Modal label="Before you go on" alert onClose={onStay}>
      <div className="stack gate">
        <h2>{gate.kind === 'publish' ? 'Publish with these issues?' : 'This schedule has issues'}</h2>
        <p className="muted">Rules never block saving or publishing. Fix what matters, or carry on anyway.</p>
        {list('Errors', errors)}
        {list('Warnings', warnings)}
        <div className="row">
          {gate.kind !== 'look' && <Button variant="primary" data-autofocus onClick={onGo}>{gate.kind === 'publish' ? 'Publish anyway' : 'Go to Review anyway'}</Button>}
          <Button onClick={onStay} data-autofocus={gate.kind === 'look' || undefined}>{gate.kind === 'look' ? 'Close' : 'Keep editing'}</Button>
        </div>
      </div>
    </Modal>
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

type Rows = ReturnType<typeof gridRows>;
/** The grid's rows: every active shift, plus any older shift this week still uses; slots without a shift go in "Extra". */
function gridRows(days: Day[], shifts: ShiftType[]) {
  const used = days.flatMap((d) => d.assignments);
  const rows = sortShiftTypes([...shifts, ...used.flatMap((a) => a.shiftType && !shifts.some((s) => s.id === a.shiftType!.id) ? [{ ...a.shiftType, workTypeIds: [], retired: true }] : [])]
    .filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i)) as Array<ShiftType & { retired?: boolean }>;
  return { rows, extra: used.some((a) => !a.shiftType) };
}
const slotsIn = (day: Day, shiftId: string | null) => day.assignments
  .filter((a) => (a.shiftType?.id ?? null) === shiftId)
  .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.workType.name.localeCompare(b.workType.name));
/** A day's slots top to bottom, as the grid shows them (for Shift+arrows). */
const dayColumn = (day: Day, { rows, extra }: Rows) => [...rows.map((r) => r.id), ...(extra ? [null] : [])].flatMap((id) => slotsIn(day, id));

function WeekGrid({ days, rows: { rows, extra }, people, issues, selection, onSelect, onAdd, readOnly }: {
  days: Day[]; rows: Rows; people: Member[]; issues: Issue[]; selection: string[]; readOnly: boolean;
  onSelect: (id: string, e: React.MouseEvent) => void; onAdd: (day: Day, shift: ShiftType) => void;
}) {
  const flagged = new Set(issues.map((i) => i.assignmentId));
  const long = (day: Day) => DAYS.find((d) => d.day === day.dayOfWeek)!.long;
  const slots = slotsIn;
  const tile = (day: Day, a: Assignment, rowName: string) => {
    const name = a.userId ? personName(people, a.userId) : 'Empty';
    return (
      <button key={a.id} type="button" className={`slot ${a.userId ? '' : 'empty'}`} aria-pressed={selection.includes(a.id)} onClick={(e) => onSelect(a.id, e)}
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
              const runs = s.dayTimes.some((t) => t.dayOfWeek === d.dayOfWeek) && !s.retired;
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
