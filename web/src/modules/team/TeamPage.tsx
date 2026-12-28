import { useState, type FormEvent } from 'react';
import { useStore } from '@/app/store';
import { useMembers, useWorkTypes, type Member, type WorkType } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { Badge, Banner, Button, Card, Field, Loader, PageHeader, Select, TextInput } from '@/ui';
import { ColorPicker } from '@/ui/ColorPicker';
import { useTeamActions } from './api';

/** Screen 7: members and roles, invite by email, qualifications, removing someone (kept in history). */
export function TeamPage() {
  const [showRemoved, setShowRemoved] = useState(false);
  const members = useMembers(true);
  const workTypes = useWorkTypes();
  const [editing, setEditing] = useState<string>();

  return (
    <Loader query={members}>
      {(all) => {
        const active = all.filter((m) => !m.archivedAt);
        const removed = all.filter((m) => m.archivedAt);
        const shown = showRemoved ? all : active;
        const selected = active.find((m) => m.userId === editing);
        return (
          <>
            <PageHeader title="Team" subtitle={`${active.length} active ${active.length === 1 ? 'member' : 'members'}${removed.length ? ` · ${removed.length} removed` : ''}`} />
            <InviteForm />
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th><th>Role</th><th>Qualified for</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {shown.map((m) => <MemberRow key={m.userId} member={m} editing={m.userId === editing} onEdit={() => setEditing(m.userId === editing ? undefined : m.userId)} />)}
                </tbody>
              </table>
            </div>
            {removed.length > 0 && (
              <label className="row small"><input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Show removed members</label>
            )}
            {selected && <Loader query={workTypes}>{(types) => <EditPanel key={selected.userId} member={selected} workTypes={types} onDone={() => setEditing(undefined)} />}</Loader>}
            <p className="muted small">Removing keeps their past shifts and history, and you can restore them later (or invite their email again). Invites are by email: we send them a link to join, and they sign up with that address to land in this store. Until they do, they show as Invited, and you can resend it.</p>
          </>
        );
      }}
    </Loader>
  );
}

/** For someone who hasn't signed up yet: sends the invite email again (lost, or in spam). */
function ResendInvite({ member: m }: { member: Member }) {
  const { resendInvite } = useTeamActions();
  const result = resendInvite.isSuccess ? <span role="status" className="small">Invite sent</span>
    : resendInvite.error ? <span role="alert" className="small">{errorMessage(resendInvite.error)}</span> : null;
  return (
    <>
      {result}
      <Button aria-label={`Resend invite to ${m.user.name}`} disabled={resendInvite.isPending || resendInvite.isSuccess} onClick={() => resendInvite.mutate(m.userId)}>Resend invite</Button>
    </>
  );
}

/** Brings a removed member back with their old role and qualifications; they're emailed like an invite. */
function Restore({ member: m }: { member: Member }) {
  const { restore } = useTeamActions();
  return (
    <div className="row">
      {restore.error && <span role="alert" className="small">{errorMessage(restore.error)}</span>}
      <Button aria-label={`Restore ${m.user.name}`} disabled={restore.isPending} onClick={() => restore.mutate(m.userId)}>Restore</Button>
    </div>
  );
}

function MemberRow({ member: m, editing, onEdit }: { member: Member; editing: boolean; onEdit: () => void }) {
  const { store } = useStore();
  const owner = m.userId === store.ownerUserId;
  return (
    <tr className={m.archivedAt ? 'muted' : undefined}>
      <td>
        <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          {!m.archivedAt && <Swatch member={m} />}
          <div>
            <div>{m.user.name}</div>
            <div className="muted small">{m.user.email}{owner && ' · owner'}</div>
          </div>
        </div>
      </td>
      <td><div className="row">
        {m.archivedAt ? <Badge>Removed</Badge> : <Badge tone={m.userType === 'ADMIN' ? 'accent' : undefined}>{m.userType === 'ADMIN' ? 'Admin' : 'Employee'}</Badge>}
        {!m.archivedAt && !m.signedUp && <Badge>Invited</Badge>}
      </div></td>
      <td><div className="row">{m.workTypes.length ? m.workTypes.map((w) => <Badge key={w.id}>{w.name}</Badge>) : <span className="muted small">None yet</span>}</div></td>
      <td className="actions">{m.archivedAt ? <Restore member={m} /> : <div className="row">
        {!m.signedUp && <ResendInvite member={m} />}
        <Button aria-label={`Edit ${m.user.name}`} aria-expanded={editing} onClick={onEdit}>Edit</Button>
      </div>}</td>
    </tr>
  );
}

/** Their colour in this store (the week's spreadsheet view); click to change it. */
function Swatch({ member: m }: { member: Member }) {
  const { setColour } = useTeamActions();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="swatch-btn" style={{ background: m.color }} title={m.color}
        aria-label={`Colour for ${m.user.name}: ${m.color}`} onClick={() => { setColour.reset(); setOpen(true); }} />
      {open && (
        <ColorPicker label={`Colour for ${m.user.name}`} value={m.color} saving={setColour.isPending}
          error={setColour.error ? errorMessage(setColour.error) : undefined}
          onCancel={() => setOpen(false)}
          onSave={(color) => setColour.mutate({ userId: m.userId, color }, { onSuccess: () => setOpen(false) })} />
      )}
    </>
  );
}

function InviteForm() {
  const { invite } = useTeamActions();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [userType, setUserType] = useState<'EMPLOYEE' | 'ADMIN'>('EMPLOYEE');
  const [added, setAdded] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAdded('');
    invite.mutate({ email: email.trim(), name: name.trim() || undefined, userType }, {
      onSuccess: (m) => { setAdded(`${m.user.email} was added, and we've emailed them an invite. They'll land in this store when they sign up or sign in with that email.`); setEmail(''); setName(''); },
    });
  };
  return (
    <Card title="Invite someone">
      <form className="stack" onSubmit={submit}>
        {invite.error && <Banner tone="error">{errorMessage(invite.error)}</Banner>}
        {added && <Banner>{added}</Banner>}
        <div className="form-row">
          <Field label="Email"><TextInput type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Name (optional)" hint="Until they sign in."><TextInput value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Role">
            <Select value={userType} onChange={(e) => setUserType(e.target.value as 'EMPLOYEE' | 'ADMIN')}>
              <option value="EMPLOYEE">Employee</option>
              <option value="ADMIN">Admin</option>
            </Select>
          </Field>
        </div>
        <div><Button type="submit" variant="primary" disabled={invite.isPending}>Invite</Button></div>
      </form>
    </Card>
  );
}

function EditPanel({ member: m, workTypes, onDone }: { member: Member; workTypes: WorkType[]; onDone: () => void }) {
  const { store, userId: me } = useStore();
  const { setRole, setWorkTypes, remove } = useTeamActions();
  // Archived work types they still hold stay ticked and listed, so saving doesn't silently drop them.
  const options = [...workTypes, ...m.workTypes.filter((w) => w.archived)];
  const [picked, setPicked] = useState(() => new Set(m.workTypes.map((w) => w.id)));
  const [confirmRemove, setConfirmRemove] = useState(false);
  const owner = m.userId === store.ownerUserId;
  const error = setRole.error ?? setWorkTypes.error ?? remove.error;
  const toggle = (id: string) => setPicked((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <Card title={`Edit ${m.user.name}`} actions={<Button variant="link" onClick={onDone}>Close</Button>}>
      <div className="stack">
        {error && <Banner tone="error">{errorMessage(error)}</Banner>}
        <fieldset className="stack plain">
          <legend className="field">Qualified for</legend>
          {options.length === 0 && <p className="muted small">No work types yet. Add them in Setup.</p>}
          {options.map((w) => (
            <label key={w.id} className="row"><input type="checkbox" checked={picked.has(w.id)} onChange={() => toggle(w.id)} /> {w.name}{w.archived && <span className="muted small">(archived)</span>}</label>
          ))}
          <div><Button variant="primary" disabled={setWorkTypes.isPending} onClick={() => setWorkTypes.mutate({ userId: m.userId, workTypeIds: [...picked] })}>Save</Button></div>
        </fieldset>
        {!owner && (
          <div className="row">
            <Button disabled={setRole.isPending} onClick={() => setRole.mutate({ userId: m.userId, userType: m.userType === 'ADMIN' ? 'EMPLOYEE' : 'ADMIN' })}>
              {m.userType === 'ADMIN' ? 'Make employee' : 'Make admin'}
            </Button>
            {confirmRemove ? (
              <>
                <span>Remove {m.user.name}{m.userId === me ? ' (you)' : ''} from {store.name}?</span>
                <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(m.userId, { onSuccess: onDone })}>Yes, remove</Button>
                <Button variant="link" onClick={() => setConfirmRemove(false)}>Cancel</Button>
              </>
            ) : <Button variant="danger" onClick={() => setConfirmRemove(true)}>Remove from store</Button>}
          </div>
        )}
        {owner && <p className="muted small">The owner always stays an admin and can't be removed.</p>}
      </div>
    </Card>
  );
}
