import { useEffect, useState, type FormEvent } from 'react';
import { useShiftTypes, useWorkTypes, type ShiftType, type WorkType, sortShiftTypes } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { Badge, Banner, Button, Card, Field, Loader, Select, TextInput } from '@/ui';
import { DAYS, useSetupActions, useTemplates, type DayOfWeek, type Requirement, type Template } from './api';
import { tileColor } from './tiles';

const key = (r: { dayOfWeek: string; shiftTypeId: string; workTypeId: string }) => `${r.dayOfWeek}|${r.shiftTypeId}|${r.workTypeId}`;
type Counts = Map<string, Requirement>;
const toCounts = (t: Template): Counts => new Map(t.requirements.filter((r) => r.requiredCount > 0).map(({ id: _id, ...r }) => [key(r), r]));
const same = (a: Counts, b: Counts) => a.size === b.size && [...a].every(([k, r]) => b.get(k)?.requiredCount === r.requiredCount);

/** Who a normal week needs: one tile per person, by day and shift. Generating a schedule week turns tiles into empty slots. */
export function TemplatesTab() {
  const templates = useTemplates();
  const shiftTypes = useShiftTypes();
  const workTypes = useWorkTypes(true);
  const [selectedId, setSelectedId] = useState<string>();

  return (
    <Loader query={templates}>
      {(list) => (
        <Loader query={shiftTypes}>
          {(shifts) => (
            <Loader query={workTypes}>
              {(roles) => {
                const selected = list.find((t) => t.id === selectedId) ?? list[0];
                return (
                  <div className="stack">
                    <div className="row">
                      {list.length > 0 && (
                        <Field label="Template">
                          <Select value={selected?.id} onChange={(e) => setSelectedId(e.target.value)}>
                            {list.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? ' (default)' : ''}</option>)}
                          </Select>
                        </Field>
                      )}
                      <NewTemplate onCreated={setSelectedId} first={list.length === 0} />
                    </div>
                    {selected
                      ? <TemplateEditor key={selected.id} template={selected} shifts={sortShiftTypes(shifts)} roles={roles} />
                      : <p className="muted">No templates yet. A template is a normal week: how many people each shift needs, by role.</p>}
                  </div>
                );
              }}
            </Loader>
          )}
        </Loader>
      )}
    </Loader>
  );
}

function NewTemplate({ onCreated, first }: { onCreated: (id: string) => void; first: boolean }) {
  const { createTemplate } = useSetupActions();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  if (!open) return <Button onClick={() => setOpen(true)} style={{ alignSelf: 'flex-end' }}>New template</Button>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    createTemplate.mutate({ name: name.trim(), isDefault: first }, { onSuccess: (t) => { onCreated(t.id); setOpen(false); setName(''); } });
  };
  return (
    <form className="row" onSubmit={submit} style={{ alignItems: 'flex-end' }}>
      <Field label="New template name"><TextInput required autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Button type="submit" variant="primary" disabled={createTemplate.isPending}>Create</Button>
      <Button variant="link" onClick={() => setOpen(false)}>Cancel</Button>
      {createTemplate.error && <Banner tone="error">{errorMessage(createTemplate.error)}</Banner>}
    </form>
  );
}

function TemplateEditor({ template, shifts, roles }: { template: Template; shifts: ShiftType[]; roles: WorkType[] }) {
  const { updateTemplate, archiveTemplate } = useSetupActions();
  const [counts, setCounts] = useState<Counts>(() => toCounts(template));
  const [saved, setSaved] = useState('');
  useEffect(() => setCounts(toCounts(template)), [template]);
  const dirty = !same(counts, toCounts(template));
  const activeRoles = roles.filter((r) => !r.archived);
  const error = updateTemplate.error ?? archiveTemplate.error;

  const change = (r: Omit<Requirement, 'requiredCount'>, by: 1 | -1) => setCounts((c) => {
    const next = new Map(c);
    const count = (c.get(key(r))?.requiredCount ?? 0) + by;
    if (count > 0) next.set(key(r), { ...r, requiredCount: count }); else next.delete(key(r));
    return next;
  });
  const save = () => updateTemplate.mutate({ id: template.id, requirements: [...counts.values()] },
    { onSuccess: () => setSaved(`Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`) });
  const total = [...counts.values()].reduce((n, r) => n + r.requiredCount, 0);

  return (
    <Card title={<span className="row">{template.name}{template.isDefault && <Badge tone="accent">Default</Badge>}</span>}
      actions={<div className="row">
        <span className="muted small" aria-live="polite">{dirty ? 'Unsaved changes' : saved}</span>
        {!template.isDefault && <Button onClick={() => updateTemplate.mutate({ id: template.id, isDefault: true })}>Make default</Button>}
        {!template.isDefault && <Button variant="danger" onClick={() => archiveTemplate.mutate(template.id)}>Archive</Button>}
        <Button variant="primary" disabled={!dirty || updateTemplate.isPending} onClick={save}>Save</Button>
      </div>}>
      <div className="stack">
        {error && <Banner tone="error">{errorMessage(error)}</Banner>}
        {shifts.length === 0 || activeRoles.length === 0
          ? <p className="muted">Add at least one work type and one shift type first.</p>
          : (
            <div className="template-grid" role="table" aria-label={`${template.name}, ${total} people a week`}>
              <div role="row" className="template-row">
                <div role="columnheader" />
                {DAYS.map((d) => <div role="columnheader" key={d.day} className="small"><strong>{d.short}</strong></div>)}
              </div>
              {shifts.map((s) => (
                <div role="row" className="template-row" key={s.id}>
                  <div role="rowheader" className="small"><strong>{s.name}</strong></div>
                  {DAYS.map(({ day, long }) => {
                    const hours = s.dayTimes.find((d) => d.dayOfWeek === day);
                    return (
                      <div role="cell" key={day} className={`template-cell ${hours ? '' : 'off'}`} aria-label={`${long} ${s.name}`}>
                        {hours ? <Slot day={day} dayName={long} shift={s} roles={roles} activeRoles={activeRoles} counts={counts} change={change} hours={`${hours.startTime}–${hours.endTime}`} />
                          : <span className="muted small">Doesn't run</span>}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        <p className="muted small">Each tile is one person needed. Click × to remove a tile. Generating a schedule week from this template turns every tile into an empty slot in the builder.</p>
      </div>
    </Card>
  );
}

function Slot({ day, dayName, shift, roles, activeRoles, counts, change, hours }: {
  day: DayOfWeek; dayName: string; shift: ShiftType; roles: WorkType[]; activeRoles: WorkType[]; counts: Counts; hours: string;
  change: (r: Omit<Requirement, 'requiredCount'>, by: 1 | -1) => void;
}) {
  const tiles = roles.flatMap((role) => Array.from({ length: counts.get(key({ dayOfWeek: day, shiftTypeId: shift.id, workTypeId: role.id }))?.requiredCount ?? 0 }, (_, i) => ({ role, i })));
  return (
    <>
      <div className="muted small">{hours}</div>
      {tiles.map(({ role, i }) => (
        <span key={`${role.id}-${i}`} className="tile" style={{ background: tileColor(roles, role.id) }}>
          {role.name}
          <button type="button" aria-label={`Remove a ${role.name} from ${dayName} ${shift.name}`} onClick={() => change({ dayOfWeek: day, shiftTypeId: shift.id, workTypeId: role.id }, -1)}>×</button>
        </span>
      ))}
      <select className="add-slot" aria-label={`Add a role to ${dayName} ${shift.name}`} value=""
        onChange={(e) => e.target.value && change({ dayOfWeek: day, shiftTypeId: shift.id, workTypeId: e.target.value }, 1)}>
        <option value="">+ add slot</option>
        {activeRoles.filter((r) => shift.workTypeIds.includes(r.id)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
    </>
  );
}
