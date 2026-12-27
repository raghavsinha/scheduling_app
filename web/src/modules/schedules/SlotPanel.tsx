import { useState } from 'react';
import type { Member, ShiftType, WorkType } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { formatDay } from '@/lib/dates';
import { Banner, Button, Card, Field, Select, TextInput } from '@/ui';
import { useEligibility, type Assignment, type Candidate, type Day, type Issue, useBuilderActions } from './api';
import { describeIssue } from './SchedulePage';

const REASONS: Record<Candidate['reasons'][number], string> = {
  NOT_ACTIVE_MEMBER: 'Not on the team',
  NOT_QUALIFIED: 'Not qualified for this role',
  OVERLAPPING_ASSIGNMENT: 'Already on a shift then',
  OUTSIDE_AVAILABILITY: "Said they can't work then",
};

/** One slot: its hours and role, who can take it (best fits starred), who can't and why. Anyone can still be assigned. */
export function SlotPanel({ slot, day, people, shifts, roles, actions, issues, readOnly, onClose }: {
  slot: Assignment; day: Day; people: Member[]; shifts: ShiftType[]; roles: WorkType[]; issues: Issue[]; readOnly: boolean;
  actions: ReturnType<typeof useBuilderActions>; onClose: () => void;
}) {
  const eligibility = useEligibility(slot.id);
  const [start, setStart] = useState(slot.startTime);
  const [end, setEnd] = useState(slot.endTime);
  const shift = shifts.find((s) => s.id === slot.shiftType?.id);
  const assigned = slot.userId ? people.find((p) => p.userId === slot.userId)?.user.name ?? 'Someone' : undefined;
  const others = (eligibility.data ?? []).filter((c) => c.userId !== slot.userId)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const can = others.filter((c) => c.eligible), cannot = others.filter((c) => !c.eligible);
  const error = actions.update.error ?? actions.remove.error ?? actions.add.error;
  const assign = (userId: string | null) => actions.update.mutate({ slot, userId });
  const title = `${formatDay(day.date)} · ${slot.shiftType?.name ?? 'Extra shift'} · ${slot.workType.name}`;

  return (
    <aside aria-label="Selected slot">
      <Card title={title} actions={<Button variant="link" onClick={onClose}>Close</Button>}>
        <div className="stack">
          {error && <Banner tone="error">{errorMessage(error)}</Banner>}
          {issues.length > 0 && (
            <ul className="plain-list small" aria-label="Issues with this slot">
              {issues.map((i) => <li key={i.code} className="warn-text">⚠ {describeIssue(i, slot, people)}</li>)}
            </ul>
          )}
          <p>{assigned ? <>Assigned: <strong>{assigned}</strong></> : <span className="muted">Nobody yet.</span>}
            {assigned && !readOnly && <> <Button variant="link" onClick={() => assign(null)}>Unassign</Button></>}</p>

          {!readOnly && (
            <>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <Field label="Start"><TextInput type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
                <Field label="End"><TextInput type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
                <Button disabled={start === slot.startTime && end === slot.endTime} onClick={() => actions.update.mutate({ slot, startTime: start, endTime: end })}>Save hours</Button>
              </div>
              <Field label="Role">
                <Select value={slot.workType.id} onChange={(e) => actions.update.mutate({ slot, workTypeId: e.target.value })}>
                  {roles.filter((r) => !r.archived || r.id === slot.workType.id).map((r) => (
                    <option key={r.id} value={r.id}>{r.name}{shift && !shift.workTypeIds.includes(r.id) ? ' (not usual for this shift)' : ''}</option>
                  ))}
                </Select>
              </Field>
            </>
          )}

          {eligibility.isPending ? <p className="muted">Loading…</p> : (
            <>
              <section aria-label="Can take it">
                <h3>Can take it · {can.length}</h3>
                {can.length === 0 && <p className="muted small">Nobody else is qualified and free.</p>}
                <ul className="plain-list">
                  {can.map((c) => (
                    <li key={c.userId} className="spread">
                      <span>
                        {c.score > 0 && <span className="star" aria-label={`${c.score} ${c.score === 1 ? 'star' : 'stars'}`}>{'★'.repeat(c.score)} </span>}
                        {c.name}
                        {(!c.available || !c.preferred) && <span className="muted small"> · {!c.available ? REASONS.OUTSIDE_AVAILABILITY : "Didn't pick this shift"}</span>}
                      </span>
                      {!readOnly && <Button onClick={() => assign(c.userId)} aria-label={`Assign ${c.name}`}>Assign</Button>}
                    </li>
                  ))}
                </ul>
              </section>
              <section aria-label="Can't take it">
                <h3>Can't take it · {cannot.length}</h3>
                <ul className="plain-list">
                  {cannot.map((c) => (
                    <li key={c.userId} className="spread">
                      <span>{c.name} <span className="muted small">· {c.reasons.map((r) => REASONS[r]).join(', ')}</span></span>
                      {!readOnly && <Button variant="link" onClick={() => assign(c.userId)} aria-label={`Assign ${c.name} anyway`}>Assign anyway</Button>}
                    </li>
                  ))}
                </ul>
              </section>
              <p className="muted small">Stars: picked this shift, usually works it, and still under the shifts they asked for. Anyone can be assigned; rule breaks show up as issues before you publish.</p>
            </>
          )}
          {!readOnly && <Button variant="danger" onClick={() => actions.remove.mutate(slot, { onSuccess: onClose })}>Delete slot</Button>}
        </div>
      </Card>
    </aside>
  );
}
