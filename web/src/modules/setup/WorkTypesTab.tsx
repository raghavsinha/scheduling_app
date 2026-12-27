import { useState, type FormEvent } from 'react';
import { useWorkTypes, type WorkType } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { Badge, Banner, Button, Card, Field, Loader, TextInput } from '@/ui';
import { useSetupActions } from './api';
import { tileColor } from './tiles';

/** The jobs people do: a reorderable list with optional descriptions. Archived ones stay on old schedules. */
export function WorkTypesTab() {
  const [showArchived, setShowArchived] = useState(false);
  const workTypes = useWorkTypes(true);
  const { createWorkType, updateWorkType, reorderWorkTypes } = useSetupActions();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [editing, setEditing] = useState<string>();
  const error = createWorkType.error ?? updateWorkType.error ?? reorderWorkTypes.error;

  return (
    <Loader query={workTypes}>
      {(all) => {
        const active = all.filter((w) => !w.archived);
        const shown = showArchived ? all : active;
        /** Moves a row and renumbers the active list 0..n, saving only the rows whose order changed. */
        const move = (index: number, by: -1 | 1) => {
          const order = [...active];
          [order[index], order[index + by]] = [order[index + by], order[index]];
          reorderWorkTypes.mutate(order.map((w, i) => ({ id: w.id, displayOrder: i })).filter((c, i) => order[i].displayOrder !== c.displayOrder));
        };
        const add = (e: FormEvent) => {
          e.preventDefault();
          createWorkType.mutate({ name: name.trim(), description: description.trim() || null, displayOrder: active.length },
            { onSuccess: () => { setName(''); setDescription(''); } });
        };
        return (
          <div className="stack">
            {error && <Banner tone="error">{errorMessage(error)}</Banner>}
            {shown.length === 0 ? <p className="muted">No work types yet. Add the jobs people do, like Cashier or Cook.</p> : (
              <ul className="list">
                {shown.map((w) => {
                  const i = active.indexOf(w);
                  return (
                    <li key={w.id} className="spread">
                      {editing === w.id ? <EditWorkType workType={w} onDone={() => setEditing(undefined)} /> : (
                        <>
                          <div className="row">
                            <span className="swatch" style={{ background: tileColor(all, w.id) }} aria-hidden />
                            <div><div>{w.name} {w.archived && <Badge>Archived</Badge>}</div>{w.description && <div className="muted small">{w.description}</div>}</div>
                          </div>
                          <div className="row">
                            {!w.archived && <>
                              <Button aria-label={`Move ${w.name} up`} disabled={i === 0 || reorderWorkTypes.isPending} onClick={() => move(i, -1)}>↑</Button>
                              <Button aria-label={`Move ${w.name} down`} disabled={i === active.length - 1 || reorderWorkTypes.isPending} onClick={() => move(i, 1)}>↓</Button>
                              <Button aria-label={`Edit ${w.name}`} onClick={() => setEditing(w.id)}>Edit</Button>
                            </>}
                            <Button aria-label={`${w.archived ? 'Restore' : 'Archive'} ${w.name}`} onClick={() => updateWorkType.mutate({ id: w.id, archived: !w.archived })}>
                              {w.archived ? 'Restore' : 'Archive'}
                            </Button>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {all.some((w) => w.archived) && <label className="row small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>}
            <Card title="Add a work type">
              <form className="stack" onSubmit={add}>
                <div className="form-row">
                  <Field label="Name"><TextInput required value={name} onChange={(e) => setName(e.target.value)} /></Field>
                  <Field label="Description (optional)"><TextInput value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
                </div>
                <div><Button type="submit" variant="primary" disabled={createWorkType.isPending}>Add work type</Button></div>
              </form>
            </Card>
            <p className="muted small">Archived work types stay on old schedules and qualifications but can't be used for new slots.</p>
          </div>
        );
      }}
    </Loader>
  );
}

function EditWorkType({ workType: w, onDone }: { workType: WorkType; onDone: () => void }) {
  const { updateWorkType } = useSetupActions();
  const [name, setName] = useState(w.name);
  const [description, setDescription] = useState(w.description ?? '');
  return (
    <form className="row" style={{ flex: 1 }} onSubmit={(e) => { e.preventDefault(); updateWorkType.mutate({ id: w.id, name: name.trim(), description: description.trim() || null }, { onSuccess: onDone }); }}>
      <TextInput aria-label="Name" required value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 140 }} />
      <TextInput aria-label="Description" placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} style={{ flex: 2, minWidth: 160 }} />
      <Button type="submit" variant="primary" disabled={updateWorkType.isPending}>Save</Button>
      <Button variant="link" onClick={onDone}>Cancel</Button>
    </form>
  );
}
