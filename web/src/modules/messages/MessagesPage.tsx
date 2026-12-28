import { useState } from 'react';
import { useStore } from '@/app/store';
import { useMembers, useWorkTypes, type Member } from '@/app/data';
import { errorMessage } from '@/lib/api';
import { formatDay } from '@/lib/dates';
import { Banner, Button, Card, Empty, Field, Loader, PageHeader, Select, TextArea, TextInput } from '@/ui';
import { useMessages, useSendMessage, type Audience, type Message } from './api';

const AUDIENCES: Array<[Audience, string]> = [['ALL', 'Everyone'], ['ADMINS', 'Admins'], ['EMPLOYEES', 'Employees'], ['WORK_TYPES', 'Work types'], ['USERS', 'Choose people']];
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
const first = (m: Member | undefined) => m?.user.name.split(' ')[0] ?? 'Someone';

/** Who an audience reaches among active members, leaving out the sender (the API does the same). */
function reach(members: Member[], me: string, audience: Audience, userIds: string[], workTypeIds: string[]) {
  return members.filter((m) => m.userId !== me && (audience === 'ALL' || (audience === 'ADMINS' && m.userType === 'ADMIN') || (audience === 'EMPLOYEES' && m.userType === 'EMPLOYEE')
    || (audience === 'USERS' && userIds.includes(m.userId)) || (audience === 'WORK_TYPES' && m.workTypes.some((w) => workTypeIds.includes(w.id)))));
}

/** Screen 15: admins write to everyone, the admins, the employees, whoever holds chosen work types, or chosen people. */
export function MessagesPage() {
  return (
    <div className="stack messages-page">
      <PageHeader title="Messages" subtitle="Send your own message to the team. It arrives as a notification in the app and as an email." />
      <Compose />
      <Automatic />
      <Sent />
    </div>
  );
}

function Compose() {
  const { userId } = useStore();
  const members = useMembers().data ?? [];
  const workTypes = useWorkTypes().data ?? [];
  const send = useSendMessage();
  const [audience, setAudience] = useState<Audience>('ALL');
  const [userIds, setUserIds] = useState<string[]>([]);
  const [workTypeIds, setWorkTypeIds] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [copy, setCopy] = useState(false);
  const [sent, setSent] = useState<{ count: number; copy: boolean }>();
  const to = reach(members, userId, audience, userIds, workTypeIds);
  const toggle = (id: string) => setWorkTypeIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  const submit = () => send.mutate(
    { subject, body, audience, copyToSender: copy, ...(audience === 'USERS' ? { userIds } : {}), ...(audience === 'WORK_TYPES' ? { workTypeIds } : {}) },
    { onSuccess: (m) => { setSent({ count: m.recipients, copy }); setSubject(''); setBody(''); } },
  );
  // People and work types still have to be picked; a copy alone is enough for the whole-store choices.
  const picked = audience === 'USERS' ? userIds.length > 0 : audience === 'WORK_TYPES' ? workTypeIds.length > 0 : true;
  const label = !to.length && copy ? 'Send to just me' : `Send to ${people(to.length)}${copy ? ' and me' : ''}`;
  const touch = () => { setSent(undefined); send.reset(); };
  return (
    <Card title="New message">
      <div className="stack">
        <fieldset className="plain-fieldset">
          <legend>To</legend>
          <div className="row wrap">
            {AUDIENCES.map(([value, label]) => (
              <label key={value} className="row small">
                <input type="radio" name="audience" checked={audience === value} onChange={() => { setAudience(value); touch(); }} /> {label}
              </label>
            ))}
          </div>
        </fieldset>
        {audience === 'WORK_TYPES' && (
          <fieldset className="plain-fieldset">
            <legend className="sr-only">Work types</legend>
            {workTypes.length ? (
              <div className="row wrap">
                {workTypes.map((w) => (
                  <label key={w.id} className="row small">
                    <input type="checkbox" checked={workTypeIds.includes(w.id)} onChange={() => { toggle(w.id); touch(); }} />
                    {w.name} ({members.filter((m) => m.userId !== userId && m.workTypes.some((x) => x.id === w.id)).length})
                  </label>
                ))}
              </div>
            ) : <p className="muted small">No work types yet. Add them in Setup.</p>}
            <p className="muted small">Everyone qualified for any of the ticked work types gets it.</p>
          </fieldset>
        )}
        {audience === 'USERS' && (
          <div className="stack">
            {userIds.length > 0 && (
              <ul className="chips" aria-label="Chosen people">
                {userIds.map((id) => {
                  const m = members.find((x) => x.userId === id);
                  return (
                    <li key={id} className="chip">
                      {m?.user.name ?? 'Someone'}
                      <button type="button" className="chip-x" aria-label={`Remove ${m?.user.name ?? 'person'}`} onClick={() => { setUserIds((ids) => ids.filter((x) => x !== id)); touch(); }}>×</button>
                    </li>
                  );
                })}
              </ul>
            )}
            <Select aria-label="Add a person" value="" onChange={(e) => { if (e.target.value) { setUserIds((ids) => [...ids, e.target.value]); touch(); } }}>
              <option value="">Add a person…</option>
              {members.filter((m) => m.userId !== userId && !userIds.includes(m.userId)).map((m) => <option key={m.userId} value={m.userId}>{m.user.name}</option>)}
            </Select>
          </div>
        )}
        <Field label="Subject"><TextInput value={subject} onChange={(e) => { setSubject(e.target.value); touch(); }} /></Field>
        <Field label="Message"><TextArea rows={5} value={body} onChange={(e) => { setBody(e.target.value); touch(); }} /></Field>
        <label className="row small"><input type="checkbox" checked={copy} onChange={(e) => { setCopy(e.target.checked); touch(); }} /> Send me a copy</label>
        {send.error && <Banner tone="error">{errorMessage(send.error)}</Banner>}
        <div className="row">
          <Button variant="primary" disabled={!picked || (!to.length && !copy) || !subject.trim() || !body.trim() || send.isPending} onClick={submit}>{label}</Button>
          <span className="muted small">Replies go to your email address.</span>
        </div>
        {sent && <p role="status" className="small">{sent.count ? `Sent to ${people(sent.count)}${sent.copy ? ', and a copy to you' : ''}.` : 'Sent to you.'}</p>}
      </div>
    </Card>
  );
}

function Automatic() {
  return (
    <Card title="Sent automatically">
      <div className="auto-alerts small">
        <div>
          <strong>To admins</strong>
          <ul><li>Schedule published, with the revision number, the schedule as text and every revision note</li><li>Cover and swap requests sent, accepted or declined (even when approval is off)</li></ul>
        </div>
        <div>
          <strong>To employees</strong>
          <ul><li>Schedule published, with the revision number</li><li>Cover and swap requests sent to them, and their own requests accepted or declined</li><li>Availability requested, plus reminders an admin sends to people who haven't answered</li></ul>
        </div>
      </div>
    </Card>
  );
}

function Sent() {
  const messages = useMessages();
  const members = useMembers(true).data ?? [];
  const workTypes = useWorkTypes(true).data ?? [];
  const label = (m: Message) => {
    if (m.audience === 'USERS') return m.audienceIds.map((id) => first(members.find((x) => x.userId === id))).join(', ');
    if (m.audience === 'WORK_TYPES') return m.audienceIds.map((id) => workTypes.find((w) => w.id === id)?.name ?? 'A removed work type').join(', ');
    return AUDIENCES.find(([a]) => a === m.audience)![1];
  };
  return (
    <Card title="Sent">
      <Loader query={messages}>
        {(list) => list.length ? (
          <table className="table">
            <thead><tr><th>Subject</th><th>To</th><th>Read</th><th>Sent</th></tr></thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id}>
                  <th scope="row"><details><summary>{m.subject}</summary><p className="small pre-wrap">{m.body}</p></details></th>
                  <td>{label(m)} ({m.recipients})</td>
                  <td>{m.read} of {m.recipients}</td>
                  <td>{formatDay(m.createdAt.slice(0, 10))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>Nothing sent yet.</Empty>}
      </Loader>
    </Card>
  );
}
