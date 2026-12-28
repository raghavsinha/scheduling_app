import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useStore } from '@/app/store';
import { useMembers, type Member } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { formatDay, formatLongDay, today } from '@/lib/dates';
import { Banner, Button, Empty, Field, Loader, Select } from '@/ui';
import { useCoverPreflight, useCoverRequest, useMyShifts, usePublishedSchedules, useSendCoverRequest, type CoverDraft, type MyShift, type PublishedSchedule } from './api';

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hours = (a: { startTime: string; endTime: string }) => `${a.startTime} – ${a.endTime}`;
const first = (name: string) => name.split(' ')[0];

/** Screen 4: one of your shifts, who else is on, and asking for a cover or a swap. */
export function ShiftPage() {
  const { assignmentId } = useParams();
  const { storeId } = useStore();
  const shifts = useMyShifts();
  const schedules = usePublishedSchedules();
  const members = useMembers();
  const back = <Link className="back-link" to={`/stores/${storeId}/shifts`}>← My shifts</Link>;
  return (
    <div className="shifts-page">
      <Loader query={shifts}>
        {(list) => {
          const shift = list.find((s) => s.assignmentId === assignmentId);
          if (!shift) return <>{back}<Empty>This isn't one of your upcoming shifts. It may have been given away or changed.</Empty></>;
          return (
            <>
              <div className="shift-head">{back}<h1>{formatLongDay(shift.date)}</h1></div>
              <ShiftSummary shift={shift} schedules={schedules.data ?? []} members={members.data ?? []} />
              {shift.coverRequest
                ? <RequestStatus id={shift.coverRequest.id} date={shift.date} />
                : <AskForCover shift={shift} schedules={schedules.data ?? []} members={members.data ?? []} />}
            </>
          );
        }}
      </Loader>
    </div>
  );
}

function ShiftSummary({ shift, schedules, members }: { shift: MyShift; schedules: PublishedSchedule[]; members: Member[] }) {
  const { userId } = useStore();
  const length = (mins(shift.endTime) - mins(shift.startTime)) / 60;
  const day = schedules.find((s) => s.id === shift.scheduleId)?.weeks.flatMap((w) => w.days).find((d) => d.date === shift.date);
  const others = (day?.assignments ?? []).filter((a) => a.userId && a.userId !== userId)
    .map((a) => `${first(members.find((m) => m.userId === a.userId)?.user.name ?? 'Someone')} (${a.workType.name})`);
  return (
    <section className="shift-summary" aria-label="Shift">
      <p className="shift-hours">{hours(shift)}</p>
      <p className="muted">{[shift.shiftType?.name, shift.workType.name, `${length} ${length === 1 ? 'hour' : 'hours'}`].filter(Boolean).join(' · ')}</p>
      {shift.employeeNotes && <p className="small">{shift.employeeNotes}</p>}
      <p className="muted small">{others.length ? `Also on: ${others.join(', ')}` : 'Nobody else is on that day.'}</p>
    </section>
  );
}

const STATUS: Record<string, string> = {
  OPEN: 'Open to everyone qualified. The first to accept takes it.',
  PENDING_USER: 'Waiting for {name} to answer.',
  PENDING_ADMIN: '{name} accepted. Waiting for an admin to approve.',
  DECLINED: '{name} declined. Ask someone else, or open it to everyone.',
};

function RequestStatus({ id, date }: { id: string; date: string }) {
  const { storeId } = useStore();
  const request = useCoverRequest(id);
  return (
    <section className="ask" aria-label="Your request">
      <h2>{request.data?.requestType === 'SWAP' ? 'You asked for a swap' : 'You asked for a cover'}</h2>
      <Loader query={request}>
        {(r) => <p>{STATUS[r.status]?.replace('{name}', first(r.coveringUser?.name ?? 'They')) ?? r.status}</p>}
      </Loader>
      <p className="muted small">The shift stays yours until someone takes it. If nobody does, the request expires at the end of {formatLongDay(date)}.</p>
      <Link to={`/stores/${storeId}/covers?tab=mine`}>Change or cancel it on Covers</Link>
    </section>
  );
}

function AskForCover({ shift, schedules, members }: { shift: MyShift; schedules: PublishedSchedule[]; members: Member[] }) {
  const { userId } = useStore();
  const [type, setType] = useState<'COVER' | 'SWAP'>('COVER');
  const [who, setWho] = useState('');
  const [swapId, setSwapId] = useState('');
  const send = useSendCoverRequest();
  const coworkers = members.filter((m) => m.userId !== userId && !m.archivedAt && m.workTypes.some((w) => w.id === shift.workType.id));
  // Their upcoming released shifts, for a swap.
  const theirs = schedules.flatMap((s) => s.weeks.flatMap((w) => w.days)).filter((d) => d.date >= today())
    .flatMap((d) => d.assignments.filter((a) => who && a.userId === who).map((a) => ({ ...a, date: d.date })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  const draft: CoverDraft | null = type === 'SWAP' && (!who || !swapId) ? null
    : { shiftAssignmentId: shift.assignmentId, requestType: type, ...(who ? { coveringUserId: who } : {}), ...(type === 'SWAP' ? { swapAssignmentId: swapId } : {}) };
  const check = useCoverPreflight(draft);
  const name = (id: string) => first(members.find((m) => m.userId === id)?.user.name ?? 'They');
  const pick = (t: 'COVER' | 'SWAP') => { setType(t); setSwapId(''); if (t === 'SWAP' && !who) setWho(coworkers[0]?.userId ?? ''); };

  return (
    <form className="ask" aria-label="Can't make it?" onSubmit={(e) => { e.preventDefault(); if (draft) send.mutate(draft); }}>
      <h2>Can't make it?</h2>
      <fieldset className="choice">
        <legend>I'd like to</legend>
        <label className={type === 'COVER' ? 'picked' : ''}>
          <input type="radio" name="type" checked={type === 'COVER'} onChange={() => pick('COVER')} />
          <span><strong>Give it away</strong><span className="muted small">Someone takes the shift (cover)</span></span>
        </label>
        <label className={type === 'SWAP' ? 'picked' : ''}>
          <input type="radio" name="type" checked={type === 'SWAP'} onChange={() => pick('SWAP')} />
          <span><strong>Swap it</strong><span className="muted small">Trade for one of their shifts</span></span>
        </label>
      </fieldset>
      <Field label="Ask">
        <Select value={who} onChange={(e) => { setWho(e.target.value); setSwapId(''); }}>
          {type === 'COVER' && <option value="">Anyone qualified (open request)</option>}
          {coworkers.map((m) => <option key={m.userId} value={m.userId}>{m.user.name}</option>)}
        </Select>
      </Field>
      {type === 'SWAP' && who && (
        <Field label="For their shift">
          <Select value={swapId} onChange={(e) => setSwapId(e.target.value)}>
            <option value="">Choose one of {name(who)}'s shifts</option>
            {theirs.map((a) => <option key={a.id} value={a.id}>{formatDay(a.date)} · {hours(a)} · {[a.shiftType?.name, a.workType.name].filter(Boolean).join(' · ')}</option>)}
          </Select>
        </Field>
      )}
      {type === 'SWAP' && who && !theirs.length && <p className="muted small">{name(who)} has no upcoming shifts to trade.</p>}

      {check.error && <Banner tone="error">{errorMessage(check.error)}</Banner>}
      {check.data?.requiresSwap ? (
        <div className="heads-up" role="status">
          <span><strong>{name(who)} already works that day</strong> ({check.data.sameDayAssignments.map((a) => `${a.startTime.slice(11, 16)} – ${a.endTime.slice(11, 16)}`).join(', ')}), so they can't take it as well. Swap shifts instead?</span>
          <Button type="button" onClick={() => { setType('SWAP'); setSwapId(check.data!.sameDayAssignments[0].id); }}>Swap instead</Button>
        </div>
      ) : check.data && !check.data.allowed && <Banner tone="error">{check.data.reasons.join(' ')}</Banner>}
      {check.data?.warnings.map((w) => <div key={w.code} className="heads-up" role="status"><span><strong>Heads up:</strong> {w.code === 'OUTSIDE_AVAILABILITY' ? `${name(who)} didn't say they can work then.` : `${name(who)} didn't pick this shift.`}</span></div>)}
      {send.error && <Banner tone="error">{errorMessage(send.error)}</Banner>}

      <Button variant="primary" type="submit" disabled={!check.data?.allowed || send.isPending}>{send.isPending ? 'Sending…' : 'Send request'}</Button>
      <p className="muted small">If nobody takes it, the request expires at the end of {formatLongDay(shift.date)} and the shift stays yours.</p>
    </form>
  );
}
