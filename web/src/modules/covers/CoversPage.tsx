import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useStore } from '@/app/store';
import { useMembers, type Member } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { formatDay, formatLongDay, today } from '@/lib/dates';
import { Badge, Banner, Button, Empty, Field, Loader, PageHeader, Select } from '@/ui';
import { useCoverCandidates } from '@/modules/shifts/api';
import { useCoverActions, useCoverList, useRedirectCheck, useReleasedSchedules, type CoverRequest, type Redirect, type Released } from './api';

type Tab = 'for-you' | 'mine' | 'open' | 'all';
const UNRESOLVED = ['OPEN', 'PENDING_USER', 'PENDING_ADMIN', 'DECLINED'];
const EVENTS: Record<string, string> = {
  CREATED: 'Asked', ACCEPTED: 'Accepted', ACCEPTED_PENDING_APPROVAL: 'Accepted, waiting for an admin', DECLINED: 'Declined',
  REDIRECTED: 'Sent to someone else', MADE_OPEN: 'Opened to everyone', CANCELLED: 'Cancelled', APPROVED: 'Approved', REJECTED: 'Rejected',
  CLOSED_BY_ADMIN_EDIT: 'Closed by a schedule change',
};
const first = (name: string | undefined) => (name ?? 'Someone').split(' ')[0];

/** A shift as employees see it, found in the published schedules. */
function shiftOf(released: Released, id: string | null) {
  if (!id) return undefined;
  for (const s of released) for (const w of s.weeks) for (const d of w.days) {
    const a = d.assignments.find((x) => x.id === id);
    if (a) return { ...a, date: d.date };
  }
  return undefined;
}
type Shift = NonNullable<ReturnType<typeof shiftOf>>;
const when = (s: Shift) => `${formatDay(s.date)} · ${s.startTime} – ${s.endTime}`;
const what = (s: Shift) => [s.shiftType?.name, s.workType.name].filter(Boolean).join(' · ');

/** Screen 5: requests for you, your own, open ones to claim, and (admins) every request with approvals. */
export function CoversPage() {
  const { userId, isAdmin } = useStore();
  const mine = useCoverList('MY_REQUESTS');
  const open = useCoverList('AVAILABLE');
  const all = useCoverList('ADMIN', isAdmin);
  const released = useReleasedSchedules();
  const members = useMembers();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab | null) ?? 'for-you');

  const forYou = (mine.data ?? []).filter((r) => r.coveringUserId === userId && r.status === 'PENDING_USER');
  const sent = (mine.data ?? []).filter((r) => r.requestingUserId === userId);
  const waiting = (all.data ?? []).filter((r) => r.status === 'PENDING_ADMIN');
  const tabs: Array<[Tab, string, number | undefined]> = [
    ['for-you', 'For you', forYou.length], ['mine', 'Mine', sent.filter((r) => UNRESOLVED.includes(r.status)).length],
    ['open', 'Open', open.data?.length], ...(isAdmin ? [['all', 'All', waiting.length || undefined] as [Tab, string, number | undefined]] : []),
  ];

  return (
    <div className="shifts-page">
      <PageHeader title="Covers and swaps" />
      <div className="seg tabs-seg shifts-tabs" role="tablist" aria-label="Requests">
        {tabs.map(([id, label, n]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}{n ? ` · ${n}` : ''}</button>
        ))}
      </div>
      <div role="tabpanel" aria-label={tabs.find((t) => t[0] === tab)![1]}>
        <Loader query={released}>
          {(schedules) => {
            const ctx = { schedules, members: members.data ?? [], me: userId };
            if (tab === 'for-you') return <Loader query={mine}>{() => <List items={forYou} empty="Nobody has asked you to cover or swap right now." render={(r) => <ForYouCard key={r.id} r={r} ctx={ctx} />} />}</Loader>;
            if (tab === 'mine') return <Loader query={mine}>{() => <List items={sent} empty="You haven't asked for a cover. Open one of your shifts to ask." render={(r) => <MineCard key={r.id} r={r} ctx={ctx} />} />}</Loader>;
            if (tab === 'open') return <Loader query={open}>{(list) => <List items={list} empty="No open shifts to pick up right now." render={(r) => <OpenCard key={r.id} r={r} ctx={ctx} />} />}</Loader>;
            return <Loader query={all}>{(list) => <AllRequests list={list} ctx={ctx} />}</Loader>;
          }}
        </Loader>
      </div>
    </div>
  );
}

type Ctx = { schedules: Released; members: Member[]; me: string };

function List({ items, empty, render }: { items: CoverRequest[]; empty: string; render: (r: CoverRequest) => ReactNode }) {
  return items.length ? <ul className="cover-list">{items.map(render)}</ul> : <Empty>{empty}</Empty>;
}

/** The parts every card shares: who's asking, the shift(s), the status line, expiry, actions, errors and history. */
function Card({ r, ctx, lead, badge, status, children, error }: {
  r: CoverRequest; ctx: Ctx; lead?: string; badge?: ReactNode; status?: string; children?: ReactNode; error?: unknown;
}) {
  const shift = shiftOf(ctx.schedules, r.shiftAssignmentId);
  const swap = r.requestType === 'SWAP' ? shiftOf(ctx.schedules, r.swapAssignmentId) : undefined;
  const name = (id: string) => first(ctx.members.find((m) => m.userId === id)?.user.name);
  return (
    <li className="cover-card" aria-label={`${lead ? `${lead}: ` : ''}${shift ? formatLongDay(shift.date) : 'a removed shift'}`}>
      {lead && <p className="muted small">{lead}</p>}
      <div className="spread">
        <strong className="cover-when">{shift ? when(shift) : 'A shift that was removed'}</strong>
        {badge}
      </div>
      {shift && <p className="muted small">{what(shift)}</p>}
      {swap && <p className="small">In exchange for {r.requestingUserId === ctx.me ? `${first(r.coveringUser?.name)}'s` : 'your'} {when(swap)} · {what(swap)}</p>}
      {status && <p className="small">{status}</p>}
      {shift && UNRESOLVED.includes(r.status) && <p className="muted small">Expires at the end of {formatLongDay(shift.date)}.</p>}
      {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
      {children}
      <details className="cover-history">
        <summary className="small">History</summary>
        <ol className="plain-list small">
          {r.events.map((e) => <li key={e.id}>{EVENTS[e.eventType] ?? e.eventType} by {name(e.actorUserId)} · {new Date(e.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</li>)}
        </ol>
      </details>
    </li>
  );
}

function useAct() {
  const actions = useCoverActions();
  const [error, setError] = useState<unknown>();
  const run = (m: { mutate: (id: string, o: { onError: (e: unknown) => void; onSuccess: () => void }) => void }, id: string) =>
    m.mutate(id, { onError: setError, onSuccess: () => setError(undefined) });
  const busy = Object.values(actions).some((m) => m.isPending);
  return { actions, error, setError, run, busy };
}

function ForYouCard({ r, ctx }: { r: CoverRequest; ctx: Ctx }) {
  const { actions, error, run, busy } = useAct();
  const who = first(r.requester.name);
  return (
    <Card r={r} ctx={ctx} lead={r.requestType === 'SWAP' ? `${who} wants to swap with you` : `${who} asks you to cover`} error={error}>
      <div className="row">
        <Button variant="primary" disabled={busy} onClick={() => run(actions.accept, r.id)}>Accept</Button>
        <Button disabled={busy} onClick={() => run(actions.decline, r.id)}>Decline</Button>
      </div>
    </Card>
  );
}

function OpenCard({ r, ctx }: { r: CoverRequest; ctx: Ctx }) {
  const { actions, error, run, busy } = useAct();
  return (
    <Card r={r} ctx={ctx} lead={`${first(r.requester.name)} offers this shift`} error={error}>
      <div className="row"><Button variant="primary" disabled={busy} onClick={() => run(actions.accept, r.id)}>Take it</Button></div>
      <p className="muted small">First to take it gets it.</p>
    </Card>
  );
}

const BADGES: Record<string, [string, 'accent' | 'warn' | 'ok' | undefined]> = {
  OPEN: ['Open', 'accent'], PENDING_USER: ['Waiting', 'accent'], PENDING_ADMIN: ['Waiting for admin', 'warn'], DECLINED: ['Declined', undefined],
  ACCEPTED: ['Done', 'ok'], CANCELLED: ['Cancelled', undefined], EXPIRED: ['Expired', undefined],
};
const badge = (r: CoverRequest) => { const [label, tone] = BADGES[r.status] ?? [r.status, undefined]; return <Badge tone={tone}>{label}</Badge>; };

/** What happened, from the requester's side. */
function statusLine(r: CoverRequest) {
  const them = first(r.coveringUser?.name);
  const last = r.events[r.events.length - 1]?.eventType;
  switch (r.status) {
    case 'OPEN': return 'Anyone qualified and free that day can take it.';
    case 'PENDING_USER': return `Waiting for ${them} to answer.`;
    case 'PENDING_ADMIN': return `${them} accepted. Waiting for an admin to approve.`;
    case 'DECLINED': return last === 'REJECTED' ? 'An admin rejected it. Send it to someone else, open it to everyone, or cancel it.' : `${them} declined. Send it to someone else, open it to everyone, or cancel it.`;
    case 'ACCEPTED': return r.requestType === 'SWAP' ? `Swapped with ${them}.` : `${them} took it.`;
    case 'CANCELLED': return last === 'CLOSED_BY_ADMIN_EDIT' ? 'Closed because an admin changed the shift.' : 'Cancelled.';
    case 'EXPIRED': return 'Expired: nobody took it in time. The shift stayed yours.';
    default: return r.status;
  }
}

function MineCard({ r, ctx }: { r: CoverRequest; ctx: Ctx }) {
  const { actions, error, run, busy } = useAct();
  const [redirecting, setRedirecting] = useState<'COVER' | 'SWAP' | null>(null);
  const directed = r.status === 'PENDING_USER' || r.status === 'DECLINED';
  return (
    <Card r={r} ctx={ctx} badge={badge(r)} status={statusLine(r)} error={error}>
      {UNRESOLVED.includes(r.status) && r.status !== 'PENDING_ADMIN' && !redirecting && (
        <div className="row small">
          {directed && <Button variant="link" onClick={() => setRedirecting('COVER')}>Send to someone else</Button>}
          {directed && <Button variant="link" onClick={() => setRedirecting('SWAP')}>Swap instead</Button>}
          {directed && <Button variant="link" disabled={busy} onClick={() => run(actions.open, r.id)}>Open to everyone</Button>}
          <Button variant="link" className="danger-text" disabled={busy} onClick={() => run(actions.cancel, r.id)}>Cancel request</Button>
        </div>
      )}
      {redirecting && <RedirectForm key={redirecting} kind={redirecting} r={r} ctx={ctx} onDone={() => setRedirecting(null)} />}
      {r.status === 'OPEN' && <p className="muted small">Found someone yourself? Cancel this, then ask them from the shift's page.</p>}
    </Card>
  );
}

/**
 * Pass a pending or declined request on. COVER ("Send to someone else"): only coworkers who can take the shift outright
 * (the shift page's list), not the person already asked. SWAP ("Swap instead"): any qualified coworker, for one of their upcoming shifts.
 */
function RedirectForm({ kind, r, ctx, onDone }: { kind: 'COVER' | 'SWAP'; r: CoverRequest; ctx: Ctx; onDone: () => void }) {
  const actions = useCoverActions();
  const shift = shiftOf(ctx.schedules, r.shiftAssignmentId);
  const candidates = useCoverCandidates(r.shiftAssignmentId ?? '');
  const qualified = ctx.members.filter((m) => m.userId !== ctx.me && !m.archivedAt && !!shift && m.workTypes.some((w) => w.id === shift.workType.id));
  const people = kind === 'COVER'
    ? (candidates.data ?? []).filter((c) => c.userId !== r.coveringUserId).map((c) => ({ userId: c.userId, label: c.suggested ? `★ ${c.name} (suggested)` : c.name }))
    : qualified.map((m) => ({ userId: m.userId, label: m.user.name }));
  const [who, setWho] = useState('');
  const [swapId, setSwapId] = useState('');
  // Their upcoming published shifts, for a swap.
  const theirs = ctx.schedules.flatMap((s) => s.weeks.flatMap((w) => w.days)).filter((d) => d.date >= today())
    .flatMap((d) => d.assignments.filter((a) => who && a.userId === who).map((a) => ({ ...a, date: d.date })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  const body: Redirect | null = !who || (kind === 'SWAP' && !swapId) ? null
    : { coveringUserId: who, requestType: kind, ...(kind === 'SWAP' ? { swapAssignmentId: swapId } : {}) };
  const check = useRedirectCheck(r.shiftAssignmentId, body);
  const name = first(ctx.members.find((m) => m.userId === who)?.user.name);
  return (
    <div className="redirect stack" role="group" aria-label={kind === 'COVER' ? 'Send to someone else' : 'Swap instead'}>
      <Field label={kind === 'COVER' ? 'Send to' : 'Swap with'}>
        <Select value={who} onChange={(e) => { setWho(e.target.value); setSwapId(''); }}>
          <option value="">Choose someone</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.label}</option>)}
        </Select>
      </Field>
      {kind === 'COVER' && candidates.data && (
        <p className="muted small">{people.length
          ? 'Only people free to take it are listed: qualified, not working that day, available by what they said for that week, and not already at the most shifts they asked for.'
          : 'Nobody else is free to take it that week. You can open it to everyone, or swap instead.'}</p>
      )}
      {kind === 'SWAP' && who && (
        <Field label="For their shift">
          <Select value={swapId} onChange={(e) => setSwapId(e.target.value)}>
            <option value="">Choose one of {name}'s shifts</option>
            {theirs.map((a) => <option key={a.id} value={a.id}>{when(a)} · {what(a)}</option>)}
          </Select>
        </Field>
      )}
      {kind === 'SWAP' && who && !theirs.length && <p className="muted small">{name} has no upcoming shifts to trade.</p>}
      {check.error && <Banner tone="error">{errorMessage(check.error)}</Banner>}
      {check.data && !check.data.allowed && <Banner tone="error">{check.data.reasons.join(' ')}</Banner>}
      {check.data?.warnings.map((w) => <div key={w.code} className="heads-up" role="status"><span><strong>Heads up:</strong> {w.code === 'OUTSIDE_AVAILABILITY' ? `${name} didn't say they can work then.` : `${name} didn't pick this shift.`}</span></div>)}
      {actions.redirect.error && <Banner tone="error">{errorMessage(actions.redirect.error)}</Banner>}
      <div className="row">
        <Button variant="primary" disabled={!check.data?.allowed || actions.redirect.isPending} onClick={() => body && actions.redirect.mutate({ id: r.id, body }, { onSuccess: onDone })}>Send</Button>
        <Button variant="link" onClick={onDone}>Never mind</Button>
      </div>
    </div>
  );
}

function AllRequests({ list, ctx }: { list: CoverRequest[]; ctx: Ctx }) {
  const [status, setStatus] = useState('UNRESOLVED');
  const shown = list.filter((r) => (status === 'UNRESOLVED' ? UNRESOLVED.includes(r.status) : status === 'ANY' || r.status === status))
    .sort((a, b) => Number(b.status === 'PENDING_ADMIN') - Number(a.status === 'PENDING_ADMIN'));
  return (
    <>
      <Field label="Show">
        <Select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="UNRESOLVED">Unresolved</option>
          <option value="PENDING_ADMIN">Waiting for approval</option>
          <option value="ACCEPTED">Done</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="EXPIRED">Expired</option>
          <option value="ANY">Everything</option>
        </Select>
      </Field>
      <List items={shown} empty="No requests here." render={(r) => <AdminCard key={r.id} r={r} ctx={ctx} />} />
    </>
  );
}

function AdminCard({ r, ctx }: { r: CoverRequest; ctx: Ctx }) {
  const { actions, error, run, busy } = useAct();
  const lead = `${r.requester.name} → ${r.coveringUser ? r.coveringUser.name : 'anyone qualified'} · ${r.requestType === 'SWAP' ? 'swap' : 'cover'}`;
  return (
    <Card r={r} ctx={ctx} lead={lead} badge={badge(r)} status={r.status === 'PENDING_ADMIN' ? `${first(r.coveringUser?.name)} accepted. The shift moves once you approve.` : undefined} error={error}>
      {r.status === 'PENDING_ADMIN' && (
        <div className="row">
          <Button variant="primary" disabled={busy} onClick={() => run(actions.approve, r.id)}>Approve</Button>
          <Button disabled={busy} onClick={() => run(actions.reject, r.id)}>Reject</Button>
        </div>
      )}
    </Card>
  );
}
