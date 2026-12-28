import { createMockDatabase } from '../test/database.mock';
import { assertTimeZone, todayIn } from '../handlers/shared';
import { contentKey } from '../handlers/schedules/schedule.mapper';
import { clock, notify, personalShiftText, scheduleText } from './notify';
import { flushEmails } from './outbox';
import { sendEmailRecords } from './sender';

const work = { id: 'w', storeId: 's', name: 'Staff', description: null, displayOrder: 0, archived: false };
const shift = (id: string, userId: string | null, startTime: string, endTime: string, shiftName?: string) => ({
  id, userId, workType: work, startTime, endTime, assignedBy: null, createdAt: '', updatedAt: '',
  shiftType: shiftName ? { id: shiftName, storeId: 's', name: shiftName, description: null, archived: false, dayTimes: [] } : null,
});
const schedule = { weeks: [{ id: 'wk', weekStartDate: '2035-09-03', weeklyTemplateId: null, days: [
  { id: 'd1', date: '2035-09-03', dayOfWeek: 'MONDAY' as any, adminNotes: null, employeeNotes: null,
    assignments: [shift('a1', 'u1', '11:00', '15:00', 'Morning'), shift('a2', null, '11:00', '15:00', 'Morning'), shift('a3', 'u2', '17:00', '21:00')] },
  { id: 'd2', date: '2035-09-04', dayOfWeek: 'TUESDAY' as any, adminNotes: null, employeeNotes: null, assignments: [] },
] }] };

describe('alert text', () => {
  it('formats 12-hour clock times', () => {
    expect([clock('00:05'), clock('11:00'), clock('12:00'), clock('15:30')]).toEqual(['12:05 AM', '11:00 AM', '12:00 PM', '3:30 PM']);
  });
  it('writes the schedule like the Review tab: day, shift, then one line per person', () => {
    expect(scheduleText(schedule, new Map([['u1', 'Audrey'], ['u2', 'Ben']]))).toBe([
      'Monday 3 Sep:', '\tMorning:', '\t\tAudrey - 11:00 AM to 3:00 PM (Staff)', '\t\tUnfilled - 11:00 AM to 3:00 PM (Staff)',
      '\tOther shifts:', '\t\tBen - 5:00 PM to 9:00 PM (Staff)',
    ].join('\n'));
  });
  it("lists only one person's shifts for their email", () => {
    expect(personalShiftText(schedule, 'u2')).toBe('Monday 3 Sep, 5:00 PM to 9:00 PM (Staff)');
    expect(personalShiftText(schedule, 'nobody')).toBe('You have no shifts in this schedule.');
  });
});

describe('notify', () => {
  it('creates one row per distinct active recipient, skipping the actor', async () => {
    const db = createMockDatabase();
    db.storeUser.findMany.mockResolvedValue([{ userId: 'u1' }] as any); // u3 is no longer active
    const sent = await notify(db, { storeId: 's', type: 'MESSAGE', recipientUserIds: ['u1', 'u1', 'actor', null, 'u3'], exceptUserId: 'actor', title: 'T', body: 'B' });
    expect(db.storeUser.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: { in: ['u1', 'u3'] } }) }));
    expect(sent).toEqual(['u1']);
    expect((db.notification.createMany.mock.calls[0][0] as any).data).toHaveLength(1);
  });
});

describe('email outbox', () => {
  const rows = [{ id: 'n1', title: 'Cover request', body: 'Please', email: 'a@example.test', store_id: 's1', store_name: 'Tea', reply_to: 'boss@example.test' }];
  afterEach(() => { delete process.env.APP_URL; });
  it('queues claimed notifications as ready-to-send emails', async () => {
    const db = createMockDatabase();
    db.$transaction.mockImplementation((async (cb: any) => cb(db)) as any);
    db.$queryRaw.mockResolvedValue(rows as any);
    const queue = { enqueue: jest.fn().mockResolvedValue(undefined) };
    expect(await flushEmails(db, queue)).toBe(1);
    expect(queue.enqueue).toHaveBeenCalledWith([expect.objectContaining({ notificationId: 'n1', to: 'a@example.test', subject: 'Cover request · Tea', replyTo: 'boss@example.test' })]);
  });
  it('links to the notifications page when the app address is known', async () => {
    process.env.APP_URL = 'https://app.example.test/';
    const db = createMockDatabase();
    db.$transaction.mockImplementation((async (cb: any) => cb(db)) as any);
    db.$queryRaw.mockResolvedValue(rows as any);
    const queue = { enqueue: jest.fn().mockResolvedValue(undefined) };
    await flushEmails(db, queue);
    expect(queue.enqueue.mock.calls[0][0][0].text).toBe('Please\n\n--\nTea, via the scheduling app. This is also in your notifications in the app: https://app.example.test/stores/s1/notifications');
  });
  it('turns an invite into an email with a button: sign-up for someone new, the store for someone with an account', async () => {
    process.env.APP_URL = 'https://app.example.test';
    const db = createMockDatabase();
    db.$transaction.mockImplementation((async (cb: any) => cb(db)) as any);
    const invite = { id: 'n2', type: 'MEMBER_ADDED', title: "You're invited to Tea & Co", body: 'Alice added you to Tea & Co as a team member.', email: 'new+hire@example.test', store_id: 's1', store_name: 'Tea & Co', reply_to: null };
    db.$queryRaw.mockResolvedValue([{ ...invite, needs_account: true }, { ...invite, id: 'n3', needs_account: false }] as any);
    const queue = { enqueue: jest.fn().mockResolvedValue(undefined) };
    await flushEmails(db, queue);
    const [fresh, member] = queue.enqueue.mock.calls[0][0];
    const signUp = 'https://app.example.test/stores/s1?invite=1&amp;email=new%2Bhire%40example.test';
    expect(fresh).toMatchObject({ subject: "You're invited to Tea & Co", text: expect.stringContaining('Accept invite: https://app.example.test/stores/s1?invite=1&email=new%2Bhire%40example.test') });
    expect(fresh.html).toContain(`<a href="${signUp}"`);
    expect(fresh.html).toContain('>Accept invite</a>');
    expect(fresh.html).toContain('Tea &amp; Co'); // escaped
    expect(member.html).toContain('<a href="https://app.example.test/stores/s1"');
    expect(member.html).toContain('>Open Tea &amp; Co</a>');
  });
  it('fails the transaction (rows stay PENDING) when the queue refuses', async () => {
    const db = createMockDatabase();
    db.$transaction.mockImplementation((async (cb: any) => cb(db)) as any);
    db.$queryRaw.mockResolvedValue(rows as any);
    await expect(flushEmails(db, { enqueue: jest.fn().mockRejectedValue(new Error('SQS down')) })).rejects.toThrow('SQS down');
  });
});

describe('email sender', () => {
  it('reports only the failed records back to SQS for retry', async () => {
    const job = (to: string) => JSON.stringify({ notificationId: to, to, subject: 'S', text: 'T' });
    const sender = { send: jest.fn(async (j: { to: string }) => { if (j.to === 'bad') throw new Error('SES said no'); return undefined; }) };
    const result = await sendEmailRecords([{ messageId: 'm1', body: job('ok') }, { messageId: 'm2', body: job('bad') }], sender, () => undefined);
    expect(sender.send).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'm2' }] });
  });

  it('drops emails SES permanently rejects, and logs every outcome by notification ID', async () => {
    const job = (to: string) => JSON.stringify({ notificationId: `n-${to}`, to, subject: 'S', text: 'T' });
    const rejected = Object.assign(new Error('Email address is not verified.'), { name: 'MessageRejected' });
    const sender = { send: jest.fn(async (j: { to: string }) => { if (j.to === 'unverified') throw rejected; return 'ses-1'; }) };
    const logs: Array<[string, string, Record<string, unknown> | undefined]> = [];
    const result = await sendEmailRecords([{ messageId: 'm1', body: job('ok') }, { messageId: 'm2', body: job('unverified') }],
      sender, (level, msg, fields) => logs.push([level, msg, fields]));
    expect(result).toEqual({ batchItemFailures: [] });
    expect(logs).toEqual([
      ['info', 'Email sent', { notificationId: 'n-ok', sqsMessageId: 'm1', sesMessageId: 'ses-1' }],
      ['warn', 'Email rejected by SES; not retried', expect.objectContaining({ notificationId: 'n-unverified', error: 'MessageRejected' })],
      ['info', 'Email batch done', { received: 2, sent: 1, dropped: 1, retrying: 0 }],
    ]);
    expect(JSON.stringify(logs)).not.toContain('"unverified"'); // addresses never reach the logs
  });
});

describe('store time zone', () => {
  it('accepts IANA zones and rejects anything else', () => {
    expect(assertTimeZone('America/Chicago')).toBe('America/Chicago');
    expect(() => assertTimeZone('Mars/Olympus')).toThrow('Unknown time zone');
  });
  it("computes today's date in the store's zone", () => {
    const lateEvening = new Date('2035-09-04T03:30:00Z'); // 22:30 on the 3rd in Chicago
    expect(todayIn('America/Chicago', lateEvening).toISOString().slice(0, 10)).toBe('2035-09-03');
    expect(todayIn('UTC', lateEvening).toISOString().slice(0, 10)).toBe('2035-09-04');
  });
});

describe('unpublished changes', () => {
  it('ignores timestamps but sees a moved shift', () => {
    const touched = JSON.parse(JSON.stringify(schedule));
    touched.weeks[0].days[0].assignments[0].updatedAt = 'later';
    expect(contentKey(touched)).toBe(contentKey(schedule));
    touched.weeks[0].days[0].assignments[0].startTime = '12:00';
    expect(contentKey(touched)).not.toBe(contentKey(schedule));
  });
});
