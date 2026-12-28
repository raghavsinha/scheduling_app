import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useStore } from '@/app/store';
import { useMembers } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { formatLongDay } from '@/lib/dates';
import { Banner, Button, Card, Field, Modal, PageHeader, Select, TextInput } from '@/ui';
import { scheduleSpan, useSchedules } from '@/modules/schedules/api';
import { useProfileActions, useSettingsActions } from './api';
import { useMe } from '@/app/me';

/** Every zone the browser knows, with the store's own first if it's somehow missing. */
const zones = (current: string) => {
  const all = Intl.supportedValuesOf('timeZone');
  return all.includes(current) ? all : [current, ...all];
};

/** Screen 13: your own name, then for admins the store's name and time zone, cover approval, archiving old schedules, deleting the store. */
export function SettingsPage() {
  const { isAdmin } = useStore();
  return (
    <div className="stack settings-page">
      <PageHeader title="Settings" />
      <YourName />
      {isAdmin && <>
        <StoreDetails />
        <CoverApproval />
        <ArchiveOld />
        <DeleteStore />
      </>}
    </div>
  );
}

/** Only the person themselves can change their name. It's one account, so it changes in every store. */
function YourName() {
  const me = useMe();
  const { rename } = useProfileActions();
  const current = me.data?.user.name ?? '';
  const [name, setName] = useState(current);
  const [saved, setSaved] = useState(false);
  useEffect(() => setName(current), [current]);
  const changed = name.trim() !== '' && name.trim() !== current;
  return (
    <Card title="Your name">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); rename.mutate(name.trim(), { onSuccess: () => setSaved(true) }); }}>
        <Field label="Name" hint="This changes your name in every store you belong to, not just this one.">
          <TextInput value={name} maxLength={200} onChange={(e) => { setName(e.target.value); setSaved(false); }} />
        </Field>
        {rename.error && <Banner tone="error">{errorMessage(rename.error)}</Banner>}
        <div className="row">
          <Button type="submit" variant="primary" disabled={!changed || rename.isPending}>Save name</Button>
          {saved && !changed && <span role="status" className="small">Saved. Everyone sees the new name in all your stores.</span>}
        </div>
      </form>
    </Card>
  );
}

function StoreDetails() {
  const { store, isOwner } = useStore();
  const { update } = useSettingsActions();
  const owner = useMembers().data?.find((m) => m.userId === store.ownerUserId)?.user.name;
  const [name, setName] = useState(store.name);
  const [timeZone, setTimeZone] = useState(store.timeZone);
  const [saved, setSaved] = useState(false);
  const changes = { ...(isOwner && name.trim() !== store.name ? { name } : {}), ...(timeZone !== store.timeZone ? { timeZone } : {}) };
  const save = () => update.mutate(changes, { onSuccess: () => setSaved(true) });
  return (
    <Card title="Store">
      <div className="stack">
        <Field label="Name" hint={isOwner ? undefined : `Only the store's owner${owner ? `, ${owner},` : ''} can rename it.`}>
          <TextInput value={name} disabled={!isOwner} onChange={(e) => { setName(e.target.value); setSaved(false); }} />
        </Field>
        <Field label="Time zone" hint={'Used for "today", shift days and when cover requests expire.'}>
          <Select value={timeZone} onChange={(e) => { setTimeZone(e.target.value); setSaved(false); }}>
            {zones(store.timeZone).map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}
          </Select>
        </Field>
        {update.error && <Banner tone="error">{errorMessage(update.error)}</Banner>}
        <div className="row">
          <Button variant="primary" disabled={!Object.keys(changes).length || update.isPending} onClick={save}>Save</Button>
          {saved && !Object.keys(changes).length && <span className="muted small" role="status">Saved.</span>}
        </div>
      </div>
    </Card>
  );
}

function CoverApproval() {
  const { store } = useStore();
  const { update } = useSettingsActions();
  // Shown as asked until /me comes back with it.
  const [wanted, setWanted] = useState<boolean>();
  const on = update.isPending && wanted !== undefined ? wanted : store.coverApprovalRequired;
  return (
    <Card title="Covers and swaps">
      <div className="stack">
        <label className="row">
          <input type="checkbox" checked={on} disabled={update.isPending}
            onChange={(e) => { setWanted(e.target.checked); update.mutate({ coverApprovalRequired: e.target.checked }); }} />
          Admins approve covers and swaps
        </label>
        <p className="muted small">
          When on, an accepted request waits for an admin before the shift changes hands. When off, it changes as soon as someone accepts.
          If an admin rejects one, it counts as declined and the employee can send it to someone else.
          Unanswered requests expire at the end of the shift's day, in the store's time zone. Admins are told about every request either way.
        </p>
        {update.error && <Banner tone="error">{errorMessage(update.error)}</Banner>}
      </div>
    </Card>
  );
}

function ArchiveOld() {
  const schedules = useSchedules();
  const { archiveBefore } = useSettingsActions();
  const [before, setBefore] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<number>();
  // The same rule as the API: published, and the last day falls before the date. Drafts never count.
  const count = before ? (schedules.data ?? []).filter((s) => { const span = scheduleSpan(s); return s.status === 'PUBLISHED' && span && span.end < before; }).length : 0;
  const plural = (n: number) => `${n} schedule${n === 1 ? '' : 's'}`;
  return (
    <Card title="Archive old schedules">
      <div className="stack">
        <p className="muted small">Hides every published schedule that ends before this date from the schedule list. They stay in history, and Show archived brings them back.</p>
        <Field label="Archive schedules ending before">
          <TextInput type="date" value={before} onChange={(e) => { setBefore(e.target.value); setDone(undefined); }} />
        </Field>
        <div className="row">
          <Button disabled={!count} onClick={() => setConfirming(true)}>{before ? `Archive ${plural(count)}` : 'Archive'}</Button>
          {done !== undefined && <span className="muted small" role="status">Archived {plural(done)}.</span>}
        </div>
        <p className="muted small">Drafts are never included.</p>
        {archiveBefore.error && <Banner tone="error">{errorMessage(archiveBefore.error)}</Banner>}
      </div>
      {confirming && (
        <Modal label="Archive schedules?" alert onClose={() => setConfirming(false)}>
          <div className="gate">
            <h3>Archive {plural(count)} ending before {formatLongDay(before)}?</h3>
            <p>Employees stop seeing them. You can unarchive any of them from the schedule list.</p>
            <div className="row">
              <Button variant="primary" disabled={archiveBefore.isPending}
                onClick={() => archiveBefore.mutate(before, { onSuccess: (r) => { setDone(r.archived); setConfirming(false); } })}>Archive</Button>
              <Button data-autofocus onClick={() => setConfirming(false)}>Cancel</Button>
            </div>
          </div>
        </Modal>
      )}
    </Card>
  );
}

function DeleteStore() {
  const { store, isOwner } = useStore();
  const { remove } = useSettingsActions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const gone = async () => { await queryClient.invalidateQueries({ queryKey: ['me'] }); navigate('/', { replace: true }); };
  return (
    <Card title="Delete store">
      <div className="stack">
        <p className="muted small">Owner only, and only while the store has no setup, schedules, members or history. A store in use can't be deleted.</p>
        {remove.error && <Banner tone="error">{errorMessage(remove.error)}</Banner>}
        {isOwner && <div><Button variant="danger" onClick={() => { remove.reset(); setConfirming(true); }}>Delete this store</Button></div>}
      </div>
      {confirming && (
        <Modal label="Delete this store?" alert onClose={() => setConfirming(false)}>
          <div className="gate">
            <h3>Delete {store.name}?</h3>
            <p>This can't be undone.</p>
            <div className="row">
              <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: gone, onSettled: () => setConfirming(false) })}>Delete store</Button>
              <Button data-autofocus onClick={() => setConfirming(false)}>Keep it</Button>
            </div>
          </div>
        </Modal>
      )}
    </Card>
  );
}
