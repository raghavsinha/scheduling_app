import { useEffect, useRef, useState } from 'react';
import type { Member, ShiftType, WorkType } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { addDays, format12, formatLongDay, formatRange } from '@/lib/dates';
import { Badge, Banner, Button, TextInput } from '@/ui';
import type { Assignment, Day, Schedule, useBuilderActions } from './api';
import { changeCount, dayToText, EXTRA, groups, lineText, planDay, type Plan, type TextContext } from './dayText';

type Week = Schedule['weeks'][number];
type Actions = ReturnType<typeof useBuilderActions>;

/** Screen 12: the week as text, by day, shift and person. Edit a line, or a whole day as text; it doesn't have to fit the template. */
export function ReviewTab({ schedule, week, onWeek, people, shifts, roles, actions, readOnly }: {
  schedule: Schedule; week: Week; onWeek: (id: string) => void; people: Member[]; shifts: ShiftType[]; roles: WorkType[]; actions: Actions; readOnly: boolean;
}) {
  const ctx: TextContext = { people, shifts, roles };
  const range = (w: Week) => formatRange(w.weekStartDate, addDays(w.weekStartDate, 6));
  return (
    <div className="stack review">
      <div className="spread">
        <p className="muted review-intro">The whole week as text, the way it gets read out or posted. Edit a line, or switch a day to text and type changes; they don't have to fit the template.</p>
        <label className="row">Week
          <select className="input" value={week.id} onChange={(e) => onWeek(e.target.value)} aria-label="Week">
            {schedule.weeks.map((w) => <option key={w.id} value={w.id}>{range(w)}</option>)}
          </select>
        </label>
      </div>
      {week.days.map((d) => <DayCard key={d.id} day={d} ctx={ctx} shifts={shifts} actions={actions} readOnly={readOnly} />)}
    </div>
  );
}

/** A slot is "outside the template" when it has no shift, or hours that differ from the shift's that day. */
function outside(a: Assignment, day: Day, shifts: ShiftType[]) {
  if (!a.shiftType) return true;
  const hours = shifts.find((s) => s.id === a.shiftType!.id)?.dayTimes.find((t) => t.dayOfWeek === day.dayOfWeek);
  return !hours || hours.startTime !== a.startTime || hours.endTime !== a.endTime;
}

function DayCard({ day, ctx, shifts, actions, readOnly }: { day: Day; ctx: TextContext; shifts: ShiftType[]; actions: Actions; readOnly: boolean }) {
  const [mode, setMode] = useState<'view' | 'text' | 'hidden'>('view');
  const [text, setText] = useState('');
  const [lineEdit, setLineEdit] = useState<{ id: string; value: string }>();
  const [error, setError] = useState<string>();
  const title = formatLongDay(day.date);
  const people = day.assignments.filter((a) => a.userId).length, empty = day.assignments.length - people;
  const summary = [people && `${people} ${people === 1 ? 'person' : 'people'}`, empty && `${empty} empty ${empty === 1 ? 'slot' : 'slots'}`].filter(Boolean).join(' · ');

  const apply = (plan: Plan, done: () => void) => {
    setError(undefined);
    if (!changeCount(plan)) { done(); return; }
    actions.batch.mutate({ deletes: plan.deletes, updates: plan.updates, creates: plan.creates }, { onSuccess: done, onError: (e) => setError(errorMessage(e)) });
  };
  const openText = (extra = '') => { setText(dayToText(day, ctx) + extra); setMode('text'); setLineEdit(undefined); setError(undefined); };
  const addLine = () => {
    const first = shifts.find((s) => s.dayTimes.some((t) => t.dayOfWeek === day.dayOfWeek));
    openText(day.assignments.length ? '\n    ' : `${first?.name ?? EXTRA}:\n    `);
  };

  if (mode === 'hidden') {
    return (
      <section className="day-card collapsed" aria-label={title}>
        <h2>{title}: <span className="muted day-sub">{day.assignments.length ? summary : 'Nobody scheduled'}</span></h2>
        <Button variant="link" onClick={() => setMode('view')} aria-label={`Show ${title}`}>Show</Button>
      </section>
    );
  }
  if (mode === 'text') return <TextEditor day={day} title={title} ctx={ctx} text={text} setText={setText} busy={actions.batch.isPending} error={error}
    onCancel={() => setMode('view')} onApply={(plan) => apply(plan, () => setMode('view'))} />;

  return (
    <section className="day-card" aria-label={title}>
      <div className="spread">
        <h2>{title}:</h2>
        <div className="row">
          {!readOnly && <Button onClick={() => openText()} aria-label={`Edit ${title} as text`}>Edit as text</Button>}
          <Button variant="link" onClick={() => setMode('hidden')} aria-label={`Hide ${title}`}>Hide</Button>
        </div>
      </div>
      {error && <Banner tone="error">{error}</Banner>}
      {day.assignments.length === 0 && <p className="muted shift-group">Nobody scheduled.</p>}
      {groups(day).map((g) => (
        <div key={g.id ?? EXTRA} className="shift-group">
          <h3>{g.title}:</h3>
          {g.items.map((a) => {
            const name = a.userId ? ctx.people.find((p) => p.userId === a.userId)?.user.name ?? 'Someone' : 'Empty';
            const line = `${name} - ${format12(a.startTime)} to ${format12(a.endTime)}`;
            if (lineEdit?.id === a.id) {
              const plan = planDay(day, dayToText(day, ctx).replace(lineText(ctx, a), lineEdit.value), ctx);
              return (
                <div key={a.id} className="person-line editing">
                  <TextInput aria-label={`Edit ${line}`} value={lineEdit.value} autoFocus className="input mono" onChange={(e) => setLineEdit({ id: a.id, value: e.target.value })} />
                  <Button variant="primary" disabled={plan.errors.length > 0 || actions.batch.isPending} onClick={() => apply(plan, () => setLineEdit(undefined))}>Save</Button>
                  <Button variant="link" onClick={() => setLineEdit(undefined)}>Cancel</Button>
                  {plan.errors.map((e) => <span key={e} className="small error-text">{e.replace(/^Line \d+: /, '')}</span>)}
                  {plan.warnings.map((w) => <span key={w} className="small warn-text">Warn: {w}</span>)}
                </div>
              );
            }
            return (
              <div key={a.id} className="person-line">
                <span className={a.userId ? '' : 'muted'}>{line}</span>
                <span className="muted small">{a.workType.name}</span>
                {outside(a, day, shifts) && <Badge tone="accent">Outside template</Badge>}
                {!readOnly && <Button variant="link" className="push" onClick={() => setLineEdit({ id: a.id, value: lineText(ctx, a) })} aria-label={`Edit ${line}`}>Edit</Button>}
              </div>
            );
          })}
        </div>
      ))}
      {!readOnly && <Button variant="link" className="shift-group add-line" onClick={addLine} aria-label={`Add a person or a shift to ${title}`}>+ Add a person or a shift</Button>}
    </section>
  );
}

function TextEditor({ day, title, ctx, text, setText, busy, error, onCancel, onApply }: {
  day: Day; title: string; ctx: TextContext; text: string; setText: (t: string) => void; busy: boolean; error?: string;
  onCancel: () => void; onApply: (plan: Plan) => void;
}) {
  const plan = planDay(day, text, ctx);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = area.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  return (
    <section className="day-card editing" aria-label={title}>
      <div className="spread">
        <h2>{title}: <span className="muted day-sub">editing as text</span></h2>
        <div className="row">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={busy || plan.errors.length > 0 || changeCount(plan) === 0} onClick={() => onApply(plan)}>Apply</Button>
        </div>
      </div>
      <textarea ref={area} className="input mono" aria-label={`${title} as text`} rows={Math.max(6, text.split('\n').length + 1)} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      {error && <Banner tone="error">{error}</Banner>}
      <div className="apply-box" aria-label="Apply will" role="region">
        {plan.errors.length > 0 ? (
          <><strong>Fix these first:</strong>{plan.errors.map((e) => <span key={e} className="error-text">{e}</span>)}</>
        ) : changeCount(plan) === 0 ? <span className="muted">No changes yet.</span> : (
          <><strong>Apply will:</strong>{plan.summary.map((s) => <span key={s}>{s}</span>)}</>
        )}
        {plan.warnings.map((w) => <span key={w} className="warn-text">Warn: {w}</span>)}
      </div>
      <p className="muted small">One person per line: name - start to end, with an optional (role). Write "Empty" for an empty slot. Delete a line to remove that person; their slot stays as an empty slot. Use "{EXTRA}:" for a shift outside the usual ones. Names must match team members; anything unclear is flagged before applying.</p>
    </section>
  );
}
