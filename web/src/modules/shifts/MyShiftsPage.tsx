import { useState } from 'react';
import { Link } from 'react-router';
import { useStore } from '@/app/store';
import { useMembers, usePeriods, useSubmissions } from '@/app/data';
import { addDays, formatDay, formatLongDay, formatRange, today, weekdayOf } from '@/lib/dates';
import { Badge, Button, Empty, Field, Loader, Select } from '@/ui';
import { useMyCoverRequests, useMyShifts, usePublishedSchedules, type MyShift, type Week } from './api';
import { LegacyWeekPopup } from './LegacyWeek';

const mondayOf = (date: string) => addDays(date, -((['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const).indexOf(weekdayOf(date) as 'MONDAY')));
const hours = (a: { startTime: string; endTime: string }) => `${a.startTime} – ${a.endTime}`;

/** Screen 3: your upcoming shifts, or the whole store's week. Everyone's home in a store, except admins'. */
export function MyShiftsPage() {
  const [tab, setTab] = useState<'mine' | 'store'>('mine');
  return (
    <div className="shifts-page">
      <div className="seg tabs-seg shifts-tabs" role="tablist" aria-label="Show">
        <button role="tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}>My shifts</button>
        <button role="tab" aria-selected={tab === 'store'} onClick={() => setTab('store')}>Whole store</button>
      </div>
      <AvailabilityNudge />
      <CoverNudge />
      <div role="tabpanel" aria-label={tab === 'mine' ? 'My shifts' : 'Whole store'}>
        {tab === 'mine' ? <Mine /> : <WholeStore />}
      </div>
    </div>
  );
}

/** A banner while an availability period is open and you haven't answered it. */
function AvailabilityNudge() {
  const { storeId, userId } = useStore();
  const open = usePeriods().data?.find((p) => p.isOpen);
  const submissions = useSubmissions(open?.id);
  if (!open || !submissions.data || submissions.data.some((s) => s.userId === userId)) return null;
  return (
    <Link className="nudge" to={`/stores/${storeId}/availability?period=${open.id}`}>
      <strong>Availability is open for {formatRange(open.startDate, open.endDate)}</strong>
      <span>You haven't sent yours yet. Tap to fill it in.</span>
    </Link>
  );
}

/** A banner while someone has asked you to cover or swap, leading to Covers. */
function CoverNudge() {
  const { storeId, userId } = useStore();
  const asks = (useMyCoverRequests().data ?? []).filter((r) => r.coveringUserId === userId && r.status === 'PENDING_USER');
  const schedules = usePublishedSchedules().data ?? [];
  if (!asks.length) return null;
  const r = asks[0];
  const day = schedules.flatMap((s) => s.weeks.flatMap((w) => w.days)).find((d) => d.assignments.some((a) => a.id === r.shiftAssignmentId));
  const a = day?.assignments.find((x) => x.id === r.shiftAssignmentId);
  return (
    <Link className="nudge plain" to={`/stores/${storeId}/covers`}>
      <strong>{r.requester.name.split(' ')[0]} asked you to {r.requestType === 'SWAP' ? 'swap' : 'cover'}{day ? ` ${formatDay(day.date)}` : ''}{asks.length > 1 ? ` (and ${asks.length - 1} more)` : ''}</strong>
      {a && <span>{[a.shiftType?.name, `${a.startTime}–${a.endTime}`, a.workType.name].filter(Boolean).join(' · ')}</span>}
    </Link>
  );
}

function weekTitle(monday: string) {
  const range = formatRange(monday, addDays(monday, 6));
  const now = mondayOf(today());
  return monday === now ? `This week · ${range}` : monday === addDays(now, 7) ? `Next week · ${range}` : range;
}

function Mine() {
  const shifts = useMyShifts();
  return (
    <Loader query={shifts}>
      {(list) => {
        if (!list.length) return <Empty>No upcoming shifts. They show up here once your manager publishes a schedule.</Empty>;
        const weeks = [...new Set(list.map((s) => mondayOf(s.date)))];
        return weeks.map((monday) => (
          <section key={monday} className="shift-week" aria-label={weekTitle(monday)}>
            <h2 className="eyebrow">{weekTitle(monday)}</h2>
            <ul className="shift-cards">
              {list.filter((s) => mondayOf(s.date) === monday).map((s) => <ShiftCard key={s.assignmentId} shift={s} />)}
            </ul>
          </section>
        ));
      }}
    </Loader>
  );
}

function ShiftCard({ shift: s }: { shift: MyShift }) {
  const [dow, day] = formatDay(s.date).split(' ');
  return (
    <li aria-label={`${formatLongDay(s.date)}, ${hours(s)}`}>
      <Link className="shift-card" to={s.assignmentId}>
      <span className="shift-date"><span>{dow.toUpperCase()}</span><strong>{day}</strong></span>
      <span className="shift-what">
        <strong>{hours(s)}</strong>
        <span className="muted">{[s.shiftType?.name, s.workType.name].filter(Boolean).join(' · ')}</span>
        {s.employeeNotes && <span className="muted small">{s.employeeNotes}</span>}
      </span>
      {s.coverRequest && <Badge>Cover asked</Badge>}
      </Link>
    </li>
  );
}

function WholeStore() {
  const schedules = usePublishedSchedules();
  const members = useMembers();
  const { userId } = useStore();
  const [picked, setPicked] = useState<string>();
  const [sheet, setSheet] = useState(false);
  return (
    <Loader query={schedules}>
      {(list) => {
        const weeks = list.flatMap((s) => s.weeks).sort((a, b) => a.weekStartDate.localeCompare(b.weekStartDate));
        if (!weeks.length) return <Empty>Nothing published yet.</Empty>;
        const now = today();
        const week = weeks.find((w) => w.id === picked)
          ?? weeks.find((w) => addDays(w.weekStartDate, 6) >= now) ?? weeks[weeks.length - 1];
        const name = (id: string) => members.data?.find((m) => m.userId === id)?.user.name ?? 'Someone';
        return (
          <>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              {weeks.length > 1 && (
                <Field label="Week">
                  <Select value={week.id} onChange={(e) => setPicked(e.target.value)}>
                    {weeks.map((w) => <option key={w.id} value={w.id}>{formatRange(w.weekStartDate, addDays(w.weekStartDate, 6))}</option>)}
                  </Select>
                </Field>
              )}
              {/* The weeks in the old spreadsheet layout, starting with this one. */}
              <Button onClick={() => setSheet(true)}>View this week</Button>
            </div>
            {sheet && <LegacyWeekPopup weeks={weeks} onClose={() => setSheet(false)} />}
            <StoreWeek week={week} me={userId} name={name} />
          </>
        );
      }}
    </Loader>
  );
}

function StoreWeek({ week, me, name }: { week: Week; me: string; name: (id: string) => string }) {
  return week.days.map((d) => (
    <section key={d.id} className="store-day" aria-label={formatLongDay(d.date)}>
      <h2>{formatLongDay(d.date)}</h2>
      {d.employeeNotes && <p className="muted small">{d.employeeNotes}</p>}
      {d.assignments.length ? (
        <ul>
          {[...d.assignments].sort((a, b) => a.startTime.localeCompare(b.startTime)).map((a) => (
            <li key={a.id} className={a.userId === me ? 'store-line mine' : a.userId ? 'store-line' : 'store-line open'}>
              <span className="store-hours">{hours(a)}</span>
              <span className="store-who">{a.userId === me ? 'You' : a.userId ? name(a.userId) : 'Empty slot'}</span>
              <span className="muted small">{[a.shiftType?.name, a.workType.name].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      ) : <p className="muted small">Nobody scheduled.</p>}
    </section>
  ));
}
