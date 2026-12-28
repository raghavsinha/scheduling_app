import { useState } from 'react';
import { shiftsAWeek } from '@/lib/shifts';
import type { Member, ShiftType, WorkType } from '@/app/data';
import { Banner, Button, Field, Select, TextInput } from '@/ui';
import { personName } from './issues';
import { useEligibility, type Assignment, type Candidate, type Day, type Issue } from './api';
import { describeIssue, slotLabel } from './issues';

const REASONS: Record<Candidate['reasons'][number], string> = {
  NOT_ACTIVE_MEMBER: 'Not on the team',
  NOT_QUALIFIED: 'Not qualified for this role',
  OVERLAPPING_ASSIGNMENT: 'Already on a shift then',
  OUTSIDE_AVAILABILITY: "Said they can't work then",
};

/** One slot: hours, role, who can take it (best fits starred) and who can't and why. Anyone can still be assigned. */
export function SlotPanel({ slot, day, weekDays, people, shifts, roles, issues, readOnly, saved, onChange, onDelete, onClose }: {
  slot: Assignment; day: Day; weekDays: Day[]; people: Member[]; shifts: ShiftType[]; roles: WorkType[]; issues: Issue[]; readOnly: boolean;
  /** Whether the server has the slot yet: a brand-new one is saved a moment later, then who can take it loads. */
  saved: boolean; onChange: (fields: Partial<Assignment>, label: string) => void; onDelete: () => void; onClose: () => void;
}) {
  const eligibility = useEligibility(saved ? slot.id : undefined);
  const [hoursError, setHoursError] = useState('');
  const [editHours, setEditHours] = useState(false);
  const [start, setStart] = useState(slot.startTime);
  const [end, setEnd] = useState(slot.endTime);
  const shift = shifts.find((s) => s.id === slot.shiftType?.id);
  const assigned = slot.userId ? people.find((p) => p.userId === slot.userId)?.user.name ?? 'Someone' : undefined;
  const others = (eligibility.data ?? []).filter((c) => c.userId !== slot.userId)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const can = others.filter((c) => c.eligible), cannot = others.filter((c) => !c.eligible);
  const where = slotLabel(slot, day);
  const assign = (userId: string | null) => onChange({ userId }, userId ? `Assign ${personName(people, userId)} to ${where}` : `Unassign ${assigned} from ${where}`);
  const load = (userId: string) => weekDays.flatMap((d) => d.assignments).filter((a) => a.userId === userId && a.id !== slot.id).length;
  /** Workload: how many shifts a week they asked for in their availability answer. */
  const wants = (c: Candidate) => { const r = shiftsAWeek(c.preferredMinShifts, c.preferredMaxShifts); return <span className="muted small">{r ? `Prefers ${r}` : 'No preferred number of shifts'}</span>; };
  const note = (c: Candidate) => !c.available ? { text: REASONS.OUTSIDE_AVAILABILITY, tone: 'warn' }
    : !c.preferred ? { text: "Didn't pick this shift", tone: 'warn' } : c.score > 0 ? { text: 'Best fit', tone: 'good' } : undefined;
  const saveHours = () => {
    if (end <= start) { setHoursError('The end has to be after the start.'); return; }
    onChange({ startTime: start, endTime: end }, `Change the hours of ${where}`);
    setEditHours(false); setHoursError('');
  };

  return (
    <>
      <section className="side-section" aria-label="Selected slot">
        <div className="spread">
          <p className="muted small">Selected slot</p>
          <Button variant="link" onClick={onClose}>Close</Button>
        </div>
        <h2 className="side-title">{slotLabel(slot, day)}</h2>
        {editHours ? (
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <Field label="Start"><TextInput type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Field label="End"><TextInput type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            <Button disabled={start === slot.startTime && end === slot.endTime} onClick={saveHours}>Save hours</Button>
            <Button variant="link" onClick={() => { setEditHours(false); setStart(slot.startTime); setEnd(slot.endTime); }}>Cancel</Button>
          </div>
        ) : (
          <p className="muted small">{slot.startTime} – {slot.endTime}{!readOnly && <> · <Button variant="link" onClick={() => setEditHours(true)}>Edit hours</Button></>}</p>
        )}
        {hoursError && <Banner tone="error">{hoursError}</Banner>}
        {!readOnly && (
          <Field label="Role">
            <Select value={slot.workType.id} onChange={(e) => onChange({ workType: roles.find((r) => r.id === e.target.value)! }, `Change the role of ${where}`)}>
              {roles.filter((r) => !r.archived || r.id === slot.workType.id).map((r) => (
                <option key={r.id} value={r.id}>{r.name}{shift && !shift.workTypeIds.includes(r.id) ? ' (not usual for this shift)' : ''}</option>
              ))}
            </Select>
          </Field>
        )}
        {issues.length > 0 && (
          <ul className="plain-list" aria-label="Issues with this slot">
            {issues.map((i) => <li key={i.code} className="warn-box">{describeIssue(i, slot, people)}</li>)}
          </ul>
        )}
        {assigned && (
          <div className="assigned">
            <span>Assigned: <strong>{assigned}</strong></span>
            {!readOnly && <Button variant="link" onClick={() => assign(null)}>Unassign</Button>}
          </div>
        )}

        {!saved || eligibility.isPending ? <p className="muted">Loading…</p> : (
          <>
            <section aria-label="Can take it" className="cands">
              <div className="spread"><p className="small"><strong>Can take it · {can.length}</strong></p><span className="muted small">★ best fit</span></div>
              {can.length === 0 && <p className="muted small">Nobody else is qualified and free.</p>}
              <ul className="plain-list">
                {can.map((c) => {
                  const n = note(c);
                  return (
                    <li key={c.userId}>
                      <button type="button" className={`cand ${c.score > 0 ? 'best' : ''}`} disabled={readOnly} onClick={() => assign(c.userId)} aria-label={`Assign ${c.name}`}>
                        <span className="spread"><strong>{c.score > 0 && <span className="star" aria-label={`${c.score} ${c.score === 1 ? 'star' : 'stars'}`}>{'★'.repeat(c.score)} </span>}{c.name}</strong>
                          <span className="muted small">{load(c.userId)} this week</span></span>
                        {wants(c)}
                        {n && <span className={`small ${n.tone === 'good' ? 'good-text' : 'warn-text'}`}>{n.text}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
            <section aria-label="Can't take it" className="cands blocked">
              <p className="small"><strong>Can't take it · {cannot.length}</strong></p>
              <ul className="plain-list">
                {cannot.map((c) => (
                  <li key={c.userId}>
                    <button type="button" className="cand off" disabled={readOnly} onClick={() => assign(c.userId)} aria-label={`Assign ${c.name} anyway`}>
                      <span className="spread"><strong>{c.name}</strong>{!readOnly && <span className="small link-text">Assign anyway</span>}</span>
                      <span className="small">{c.reasons.map((r) => REASONS[r]).join(', ')}</span>
                      {wants(c)}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <p className="muted small">Stars come from availability picks, who usually works this shift, and who is still under the shifts they asked for. Anyone can be assigned; rule breaks show up as issues.</p>
          </>
        )}
        {!readOnly && <Button variant="link" className="danger-text" onClick={onDelete}>Delete slot</Button>}
      </section>
    </>
  );
}
