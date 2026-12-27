import { useState, type FormEvent } from 'react';
import { sortShiftTypes, useShiftTypes, useWorkTypes, type ShiftType, type WorkType } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { Badge, Banner, Button, Card, Field, Loader, TextInput } from '@/ui';
import { DAYS, useSetupActions, type DayOfWeek } from './api';

type Hours = Record<DayOfWeek, { start: string; end: string }>;
const blankHours = (): Hours => Object.fromEntries(DAYS.map(({ day }) => [day, { start: '', end: '' }])) as Hours;
const toHours = (s: ShiftType): Hours => ({ ...blankHours(), ...Object.fromEntries(s.dayTimes.map((d) => [d.dayOfWeek, { start: d.startTime, end: d.endTime }])) });

/** Named shifts with a start and end per weekday. A blank day means the shift doesn't run then. */
export function ShiftTypesTab() {
  const [showArchived, setShowArchived] = useState(false);
  const shiftTypes = useShiftTypes(true);
  const workTypes = useWorkTypes(true);
  const { updateShiftType } = useSetupActions();
  const [editing, setEditing] = useState<string | 'new'>();

  return (
    <Loader query={shiftTypes}>
      {(all) => {
        const shown = sortShiftTypes(showArchived ? all : all.filter((s) => !s.archived));
        const roleNames = (s: ShiftType) => s.workTypeIds.map((id) => workTypes.data?.find((w) => w.id === id)?.name).filter(Boolean).join(', ');
        const current = all.find((s) => s.id === editing);
        return (
          <div className="stack">
            {updateShiftType.error && !editing && <Banner tone="error">{errorMessage(updateShiftType.error)}</Banner>}
            {shown.length === 0 ? <p className="muted">No shift types yet. Add the shifts your store runs, like Morning or Close.</p> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Shift</th>{DAYS.map((d) => <th key={d.day}>{d.short}</th>)}<th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {shown.map((s) => {
                      const hours = toHours(s);
                      return (
                        <tr key={s.id} className={s.archived ? 'muted' : undefined}>
                          <td><div>{s.name} {s.archived && <Badge>Archived</Badge>}</div>{s.description && <div className="muted small">{s.description}</div>}<div className="muted small" aria-label={`Who can work ${s.name}`}>{roleNames(s)}</div></td>
                          {DAYS.map(({ day, long }) => (
                            <td key={day} className="small nowrap" aria-label={`${s.name} on ${long}`}>{hours[day].start ? `${hours[day].start}–${hours[day].end}` : <span className="muted">—</span>}</td>
                          ))}
                          <td className="actions">
                            {!s.archived && <Button aria-label={`Edit ${s.name}`} onClick={() => setEditing(s.id)}>Edit</Button>}{' '}
                            <Button aria-label={`${s.archived ? 'Restore' : 'Archive'} ${s.name}`} onClick={() => updateShiftType.mutate({ id: s.id, archived: !s.archived })}>{s.archived ? 'Restore' : 'Archive'}</Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {all.some((s) => s.archived) && <label className="row small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>}
            {editing ? <ShiftTypeForm key={editing} shiftType={current} workTypes={(workTypes.data ?? []).filter((w) => !w.archived)} onDone={() => setEditing(undefined)} />
              : <div><Button variant="primary" onClick={() => setEditing('new')}>Add a shift type</Button></div>}
            <p className="muted small">Shifts can't run past midnight. Changing hours here doesn't change schedules already made.</p>
          </div>
        );
      }}
    </Loader>
  );
}

function ShiftTypeForm({ shiftType, workTypes, onDone }: { shiftType?: ShiftType; workTypes: WorkType[]; onDone: () => void }) {
  const { createShiftType, updateShiftType } = useSetupActions();
  const [name, setName] = useState(shiftType?.name ?? '');
  const [description, setDescription] = useState(shiftType?.description ?? '');
  const [hours, setHours] = useState<Hours>(() => (shiftType ? toHours(shiftType) : blankHours()));
  const [roles, setRoles] = useState(() => new Set(shiftType?.workTypeIds ?? []));
  const [problem, setProblem] = useState('');
  const save = shiftType ? updateShiftType : createShiftType;
  const set = (day: DayOfWeek, key: 'start' | 'end', value: string) => setHours((h) => ({ ...h, [day]: { ...h[day], [key]: value } }));
  const copyMonday = () => setHours((h) => Object.fromEntries(DAYS.map(({ day }) => [day, { ...h.MONDAY }])) as Hours);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setProblem('');
    const half = DAYS.find(({ day }) => !hours[day].start !== !hours[day].end);
    if (half) return setProblem(`${half.long} needs both a start and an end, or neither.`);
    const late = DAYS.find(({ day }) => hours[day].start && hours[day].end <= hours[day].start);
    if (late) return setProblem(`${late.long} ends before it starts. Shifts can't run past midnight.`);
    // Only the store's current work types count; an archived one can't be kept on the list.
    const workTypeIds = workTypes.filter((w) => roles.has(w.id)).map((w) => w.id);
    if (!workTypeIds.length) return setProblem('Choose at least one work type that can work this shift.');
    const dayTimes = DAYS.filter(({ day }) => hours[day].start).map(({ day }) => ({ dayOfWeek: day, startTime: hours[day].start, endTime: hours[day].end }));
    const body = { name: name.trim(), description: description.trim() || null, dayTimes, workTypeIds };
    if (shiftType) updateShiftType.mutate({ id: shiftType.id, ...body }, { onSuccess: onDone });
    else createShiftType.mutate(body, { onSuccess: onDone });
  };

  return (
    <Card title={shiftType ? `Edit ${shiftType.name}` : 'Add a shift type'}>
      <form className="stack" onSubmit={submit}>
        {(problem || save.error) && <Banner tone="error">{problem || errorMessage(save.error)}</Banner>}
        <div className="form-row">
          <Field label="Name"><TextInput required value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Description (optional)"><TextInput value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        </div>
        <fieldset className="plain">
          <legend className="field">Who can work it</legend>
          {workTypes.length === 0 ? <p className="muted small">Add a work type first, on the Work types tab.</p> : (
            <div className="row" style={{ flexWrap: 'wrap', gap: 16 }}>
              {workTypes.map((w) => (
                <label key={w.id} className="row">
                  <input type="checkbox" checked={roles.has(w.id)} onChange={(e) => setRoles((r) => { const next = new Set(r); if (e.target.checked) next.add(w.id); else next.delete(w.id); return next; })} /> {w.name}
                </label>
              ))}
            </div>
          )}
          <p className="muted small">Only people qualified for one of these can pick this shift in their availability or fill its slots.</p>
        </fieldset>
        <div className="hours-grid">
          {DAYS.map(({ day, long }) => (
            <fieldset key={day} className="plain hours-day">
              <legend className="small">{long}</legend>
              <TextInput type="time" aria-label={`${long} start`} value={hours[day].start} onChange={(e) => set(day, 'start', e.target.value)} />
              <TextInput type="time" aria-label={`${long} end`} value={hours[day].end} onChange={(e) => set(day, 'end', e.target.value)} />
            </fieldset>
          ))}
        </div>
        <div className="row">
          <Button type="submit" variant="primary" disabled={save.isPending}>Save</Button>
          <Button onClick={copyMonday} disabled={!hours.MONDAY.start}>Copy Monday to every day</Button>
          <Button variant="link" onClick={onDone}>Cancel</Button>
        </div>
        <p className="muted small">Leave a day blank if this shift doesn't run then.</p>
      </form>
    </Card>
  );
}
