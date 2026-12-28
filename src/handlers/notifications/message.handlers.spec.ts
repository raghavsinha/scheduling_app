import { createMockDatabase, MockDatabaseClient } from '../../test/database.mock';
import { ValidationError } from '../../common/errors/validation.error';
import { sendMessage } from './message.handlers';

const now = new Date('2026-12-28T12:00:00Z');
const base = { storeId: 'store', senderUserId: 'alice', subject: ' Recipe ', body: ' New one. ' };

describe('sendMessage', () => {
  let db: MockDatabaseClient;
  beforeEach(() => {
    db = createMockDatabase();
    db.$transaction.mockImplementation(async (callback: any) => callback(db));
    (db.message.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'm1', createdAt: now, ...data }));
    (db.storeUser.findMany as jest.Mock).mockImplementation(async ({ where }: any) => where.userId.in.map((userId: string) => ({ userId })));
    db.notification.createMany.mockResolvedValue({ count: 0 });
  });

  it('reaches everyone qualified for the chosen work types, once each, and keeps which ones', async () => {
    db.workType.count.mockResolvedValue(2);
    db.storeUserWorkType.findMany.mockResolvedValue([{ userId: 'bob' }, { userId: 'david' }, { userId: 'bob' }, { userId: 'alice' }] as any);
    const sent = await sendMessage(db, { ...base, audience: 'WORK_TYPES', workTypeIds: ['teamaker', 'cashier', 'teamaker'] });
    expect(db.workType.count).toHaveBeenCalledWith({ where: { id: { in: ['teamaker', 'cashier'] }, storeId: 'store', archived: false } });
    expect(db.message.create).toHaveBeenCalledWith({ data: expect.objectContaining({ audience: 'WORK_TYPES', audienceIds: ['teamaker', 'cashier'], subject: 'Recipe' }) });
    expect(sent).toMatchObject({ recipients: 2, audienceIds: ['teamaker', 'cashier'] }); // not the sender, bob once
  });

  it('refuses no work types, or ones from another store or archived', async () => {
    await expect(sendMessage(db, { ...base, audience: 'WORK_TYPES', workTypeIds: [] })).rejects.toThrow('Choose at least one work type.');
    db.workType.count.mockResolvedValue(0);
    await expect(sendMessage(db, { ...base, audience: 'WORK_TYPES', workTypeIds: ['elsewhere'] })).rejects.toThrow(ValidationError);
    expect(db.message.create).not.toHaveBeenCalled();
  });

  it('says so when nobody else holds the work type', async () => {
    db.workType.count.mockResolvedValue(1);
    db.storeUserWorkType.findMany.mockResolvedValue([{ userId: 'alice' }] as any);
    await expect(sendMessage(db, { ...base, audience: 'WORK_TYPES', workTypeIds: ['teamaker'] })).rejects.toThrow('Nobody else is qualified for those work types.');
  });

  it('sends the sender a copy when asked, without counting it', async () => {
    db.storeUser.findMany.mockResolvedValueOnce([{ userId: 'alice' }, { userId: 'bob' }] as any);
    const sent = await sendMessage(db, { ...base, audience: 'ALL', copyToSender: true });
    expect(((db.notification.createMany as jest.Mock).mock.calls[0][0].data as any[]).map((n) => n.recipientUserId).sort()).toEqual(['alice', 'bob']);
    expect(sent.recipients).toBe(1);
  });

  it('lets an admin send only to themselves with a copy, and refuses nobody at all', async () => {
    db.storeUser.findMany.mockResolvedValueOnce([{ userId: 'alice' }] as any); // the admins: just the sender
    expect(await sendMessage(db, { ...base, audience: 'ADMINS', copyToSender: true })).toMatchObject({ recipients: 0 });
    db.storeUser.findMany.mockResolvedValueOnce([{ userId: 'alice' }] as any);
    await expect(sendMessage(db, { ...base, audience: 'ADMINS' })).rejects.toThrow(ValidationError);
  });

  it('keeps the chosen people for USERS and nothing for the whole-store audiences', async () => {
    expect(await sendMessage(db, { ...base, audience: 'USERS', userIds: ['bob'] })).toMatchObject({ audienceIds: ['bob'], recipients: 1 });
    db.storeUser.findMany.mockResolvedValueOnce([{ userId: 'bob' }, { userId: 'carol' }] as any);
    expect(await sendMessage(db, { ...base, audience: 'EMPLOYEES' })).toMatchObject({ audienceIds: [] });
  });
});
