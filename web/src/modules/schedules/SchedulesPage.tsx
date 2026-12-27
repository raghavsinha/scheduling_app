import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useStore } from '@/app/store';
import { useMembers, usePeriods, useSubmissions, useTemplates, type Member } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { addDays, formatRange, today, weekdayOf } from '@/lib/dates';
import { Badge, Banner, Button, Card, Field, Loader, PageHeader, Select, TextInput } from '@/ui';
import { scheduleRange, scheduleSpan, unfilled, useScheduleActions, useSchedules, type Schedule, type WeekRequest } from './api';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const publishedOn = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(iso));

/** Screen 10: drafts and published schedules, archiving old ones, and starting a new one. Admins' home. */
export function SchedulesPage() {
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const schedules = useSchedules(archived);
  const current = useSchedules();
  const members = useMembers(true);
  const actions = useScheduleActions();
  const error = actions.remove.error ?? actions.archive.error ?? actions.unarchive.error;

  return (
    <>
      <PageHeader title="Schedules" subtitle="Drafts are only seen by admins until they're published."
        actions={!creating && <Button variant="primary" onClick={() => setCreating(true)}>New schedule</Button>} />
      {creating && current.data && <NewSchedule schedules={current.data} onDone={() => setCreating(false)} />}
      <Summary schedules={current.data} />
      {error && <Banner tone="error">{errorMessage(error)}</Banner>}
      <label className="row small"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived</label>
      <Loader query={schedules}>
        {(list) => list.length === 0
          ? <p className="muted">{archived ? 'No archived schedules.' : 'No schedules yet. Start one with New schedule.'}</p>
          : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Weeks</th><th>Status</th><th>Details</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{list.map((s) => <ScheduleRow key={s.id} schedule={s} people={members.data ?? []} />)}</tbody>
              </table>
            </div>
          )}
      </Loader>
    </>
  );
}

/** What needs attention: availability still coming in, and empty slots in drafts. */
function Summary({ schedules }: { schedules?: Schedule[] }) {
  const periods = usePeriods();
  const open = periods.data?.find((p) => p.isOpen);
  const answers = useSubmissions(open?.id);
  const members = useMembers();
  const empty = schedules?.filter((s) => s.status === 'DRAFT').reduce((n, s) => n + unfilled(s), 0);
  return (
    <div className="stats">
      {open && answers.data && members.data && <div className="stat"><span className="muted small">Availability answers in</span><strong>{answers.data.length} of {members.data.length}</strong></div>}
      {empty !== undefined && <div className="stat"><span className="muted small">Unfilled slots in drafts</span><strong>{empty}</strong></div>}
    </div>
  );
}

function ScheduleRow({ schedule: s, people }: { schedule: Schedule; people: Member[] }) {
  const { storeId } = useStore();
  const { remove, archive, unarchive } = useScheduleActions();
  const [confirming, setConfirming] = useState(false);
  const span = scheduleSpan(s);
  const range = scheduleRange(s);
  const name = (userId: string | null) => people.find((m) => m.userId === userId)?.user.name ?? 'someone';
  const empty = unfilled(s);
  const details = [plural(s.weeks.length, 'week')];
  if (s.revision) details.push(`Revision ${s.revision.number} live · published ${publishedOn(s.revision.publishedAt)} by ${name(s.revision.publishedBy)}`);
  else if (s.publishedAt) details.push(`Published ${publishedOn(s.publishedAt)} by ${name(s.publishedBy)}`);
  if (empty) details.push(`${empty} unfilled`);
  const builder = `/stores/${storeId}/schedules/${s.id}`;
  return (
    <tr>
      <td>{range}</td>
      <td>
        {s.status === 'DRAFT' && <Badge>Draft</Badge>}
        {s.status === 'PUBLISHED' && <Badge tone="ok">Published</Badge>}
        {s.status === 'ARCHIVED' && <Badge>Archived</Badge>}
        {s.status === 'PUBLISHED' && s.hasUnpublishedChanges && <div className="muted small">Unpublished changes</div>}
      </td>
      <td className="small">{details.join(' · ')}</td>
      <td className="actions">
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          {s.status !== 'ARCHIVED' && <Link className="btn" to={builder} aria-label={`${s.status === 'DRAFT' ? 'Open builder for' : 'Edit'} ${range}`}>{s.status === 'DRAFT' ? 'Open builder' : 'Edit'}</Link>}
          {s.status === 'PUBLISHED' && (!span || span.end < today()) && <Button aria-label={`Archive ${range}`} disabled={archive.isPending} onClick={() => archive.mutate(s.id)}>Archive</Button>}
          {s.status === 'ARCHIVED' && <Button aria-label={`Unarchive ${range}`} disabled={unarchive.isPending} onClick={() => unarchive.mutate(s.id)}>Unarchive</Button>}
          {s.status === 'DRAFT' && !confirming && <Button variant="danger" aria-label={`Delete ${range}`} onClick={() => setConfirming(true)}>Delete</Button>}
          {confirming && <>
            <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(s.id)}>Yes, delete</Button>
            <Button variant="link" onClick={() => setConfirming(false)}>Keep</Button>
          </>}
        </div>
      </td>
    </tr>
  );
}

type Source = 'template' | 'copy' | 'empty';

/** The new-schedule form: first Monday, number of weeks, and where the slots come from. */
function NewSchedule({ schedules, onDone }: { schedules: Schedule[]; onDone: () => void }) {
  const navigate = useNavigate();
  const { storeId } = useStore();
  const templates = useTemplates();
  const { create } = useScheduleActions();
  const withWeeks = schedules.filter((s) => s.weeks.length);
  // Default: the Monday after the newest schedule ends, or the coming Monday.
  const latestEnd = withWeeks.map((s) => scheduleSpan(s)?.end ?? '').sort().pop();
  const fromToday = (7 - ((new Date(`${today()}T00:00:00Z`).getUTCDay() + 6) % 7)) % 7 || 7;
  const [monday, setMonday] = useState(latestEnd && latestEnd >= today() ? addDays(latestEnd, 1) : addDays(today(), fromToday));
  const [weeks, setWeeks] = useState(4);
  const defaultTemplate = templates.data?.find((t) => t.isDefault) ?? templates.data?.[0];
  const [source, setSource] = useState<Source>('template');
  const [templateId, setTemplateId] = useState<string>();
  const lastPublished = withWeeks.find((s) => s.status === 'PUBLISHED');
  const [copyScheduleId, setCopyScheduleId] = useState((lastPublished ?? withWeeks[0])?.id);
  const copySchedule = withWeeks.find((s) => s.id === copyScheduleId);
  const [copyWeekId, setCopyWeekId] = useState<string>();
  const chosenTemplate = templateId ?? defaultTemplate?.id;
  const chosenWeek = copyWeekId && copySchedule?.weeks.some((w) => w.id === copyWeekId) ? copyWeekId : copySchedule?.weeks[copySchedule.weeks.length - 1]?.id;
  const notMonday = monday !== '' && weekdayOf(monday) !== 'MONDAY';

  const submit = () => {
    const body: WeekRequest[] = Array.from({ length: weeks }, (_, i) => ({
      weekStartDate: addDays(monday, i * 7),
      ...(source === 'template' ? { weeklyTemplateId: chosenTemplate } : source === 'copy' ? { copyFromWeekId: chosenWeek } : {}),
    }));
    create.mutate(body, { onSuccess: (s) => { onDone(); navigate(`/stores/${storeId}/schedules/${s.id}`); } });
  };

  return (
    <Card title="New schedule">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {create.error && <Banner tone="error">{errorMessage(create.error)}</Banner>}
        <div className="form-row">
          <div className="stack" style={{ gap: 4 }}>
            <Field label="First Monday">
              <TextInput type="date" required value={monday} onChange={(e) => setMonday(e.target.value)} aria-invalid={notMonday} aria-describedby="first-monday-hint" />
            </Field>
            <span id="first-monday-hint" className="muted small">{notMonday ? 'Pick a Monday.' : monday && formatRange(monday, addDays(monday, weeks * 7 - 1))}</span>
          </div>
          <Field label="Weeks">
            <Select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </Field>
        </div>
        <fieldset className="plain stack" style={{ gap: 8 }}>
          <legend className="field">Start from</legend>
          <label className="row"><input type="radio" name="source" checked={source === 'template'} disabled={!defaultTemplate} onChange={() => setSource('template')} /> A weekly template · empty slots for every week</label>
          {source === 'template' && defaultTemplate && (
            <div className="indent"><Field label="Template">
              <Select value={chosenTemplate} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.data!.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? ' (default)' : ''}</option>)}
              </Select>
            </Field></div>
          )}
          <label className="row"><input type="radio" name="source" checked={source === 'copy'} disabled={!withWeeks.length} onChange={() => setSource('copy')} /> Copy an existing week · slots and people, into every week</label>
          {source === 'copy' && copySchedule && (
            <div className="indent form-row">
              <Field label="Schedule">
                <Select value={copySchedule.id} onChange={(e) => setCopyScheduleId(e.target.value)}>
                  {withWeeks.map((s) => { return <option key={s.id} value={s.id}>{scheduleRange(s)} · {s === lastPublished ? 'last published' : s.status === 'DRAFT' ? 'draft' : 'published'}</option>; })}
                </Select>
              </Field>
              <Field label="Week">
                <Select value={chosenWeek} onChange={(e) => setCopyWeekId(e.target.value)}>
                  {[...copySchedule.weeks].reverse().map((w) => <option key={w.id} value={w.id}>{formatRange(w.weekStartDate, addDays(w.weekStartDate, 6))}</option>)}
                </Select>
              </Field>
            </div>
          )}
          {source === 'copy' && <p className="muted small indent">People who've since left or lost a qualification come across as empty slots.</p>}
          <label className="row"><input type="radio" name="source" checked={source === 'empty'} onChange={() => setSource('empty')} /> Empty days · add every slot yourself</label>
        </fieldset>
        {!defaultTemplate && templates.data && <p className="muted small">No weekly templates yet; make one in Setup to start from it.</p>}
        <div className="row">
          <Button type="submit" variant="primary" disabled={create.isPending || notMonday || !monday}>Create draft</Button>
          <Button variant="link" onClick={onDone}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
