import { UserType } from '@prisma/client';

import {
  createMockDatabase,
  MockDatabaseClient,
} from '../../test/database.mock';

import { addStoreUser } from './add-store-user.handler';
import { getStoreUser } from './get-store-user.handler';
import { listStoreUsers } from './list-store-users.handler';
import { updateStoreUser } from './update-store-user.handler';
import { removeStoreUser } from './remove-store-user.handler';
import { setStoreUserWorkTypes } from './set-store-user-work-types.handler';
import { resendInvite } from './resend-invite.handler';
import { restoreStoreUser } from './restore-store-user.handler';

import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';

describe('Store User handlers', () => {
  let db: MockDatabaseClient;

  const joinedAt =
    new Date('2026-09-07T00:00:00.000Z');

  const storeRecord = {
    id: 'store-1',
    name: 'Sample Tea Shop',
    ownerUserId: 'owner-1',
    createdAt: joinedAt,
    timeZone: 'UTC',
    coverApprovalRequired: false,
  };

  const userRecord = {
    id: 'user-1',
    cognitoSub: null,
    name: 'Bob',
    email: 'bob@example.com',
    phoneNumber: '123-456-7890',
    createdAt: joinedAt,
  };

  const membershipRecord = {
    storeId: 'store-1',
    userId: 'user-1',
    userType: UserType.EMPLOYEE,
    joinedAt,
    archivedAt: null,
    color: '#558ed5',
  };

  const workTypeRecord = {
    id: 'work-1',
    storeId: 'store-1',
    name: 'Teamaker',
    description: 'Makes drinks',
    displayOrder: 1,
    archived: false,
  };

  const fullMembershipRecord = {
    ...membershipRecord,

    user: userRecord,

    workTypes: [
      {
        storeId: 'store-1',
        userId: 'user-1',
        workTypeId: 'work-1',
        workType: workTypeRecord,
      },
    ],
  };

  beforeEach(() => {
    db = createMockDatabase();

    db.$transaction.mockImplementation(
      async (callback: any) =>
        callback(db),
    );
  });

  describe('addStoreUser', () => {
    const full = { ...fullMembershipRecord, workTypes: [] } as any;

    it('adds an existing user by email, matching case-insensitively', async () => {
      db.store.findUnique.mockResolvedValue(storeRecord);
      db.user.upsert.mockResolvedValue(userRecord);
      db.storeUser.findUnique.mockResolvedValue(null);
      db.storeUser.create.mockResolvedValue(membershipRecord);
      db.storeUser.findUniqueOrThrow.mockResolvedValue(full);
      db.storeUser.findMany.mockResolvedValue([{ userId: 'user-1' }] as any);

      const result = await addStoreUser(db, { storeId: 'store-1', email: ' Bob@Example.com ', userType: UserType.EMPLOYEE });

      expect(db.user.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'bob@example.com' }, update: {} }));
      expect(db.storeUser.create).toHaveBeenCalledWith({ data: { storeId: 'store-1', userId: 'user-1', userType: UserType.EMPLOYEE, color: '#800080' } });
      expect(result.user.email).toBe('bob@example.com');
      expect(result.userType).toBe('EMPLOYEE');
    });

    it("starts a new member on the palette colour the store's members use least", async () => {
      db.store.findUnique.mockResolvedValue(storeRecord);
      db.user.upsert.mockResolvedValue(userRecord);
      db.storeUser.findUnique.mockResolvedValue(null);
      db.storeUser.create.mockResolvedValue(membershipRecord);
      db.storeUser.findUniqueOrThrow.mockResolvedValue(full);
      db.storeUser.findMany.mockResolvedValue([{ userId: 'a', color: '#800080' }, { userId: 'b', color: '#000066' }, { userId: 'c', color: '#800080' }] as any);
      await addStoreUser(db, { storeId: 'store-1', email: 'bob@example.com', userType: UserType.EMPLOYEE });
      expect(db.storeUser.create).toHaveBeenCalledWith({ data: expect.objectContaining({ color: '#9900ff' }) }); // the third, still unused
    });

    it('creates an invited user, defaulting the name to the email local part', async () => {
      db.store.findUnique.mockResolvedValue(storeRecord);
      db.user.upsert.mockResolvedValue(userRecord);
      db.storeUser.findUnique.mockResolvedValue(null);
      db.storeUser.create.mockResolvedValue(membershipRecord);
      db.storeUser.findUniqueOrThrow.mockResolvedValue(full);
      db.storeUser.findMany.mockResolvedValue([{ userId: 'user-1' }] as any);

      await addStoreUser(db, { storeId: 'store-1', email: 'new.hire@example.com', userType: UserType.EMPLOYEE });
      expect(db.user.upsert.mock.calls[0][0].create).toEqual({ email: 'new.hire@example.com', name: 'new.hire' });

      await addStoreUser(db, { storeId: 'store-1', email: 'new.hire@example.com', name: '  New Hire ', userType: UserType.EMPLOYEE });
      expect(db.user.upsert.mock.calls[1][0].create).toEqual({ email: 'new.hire@example.com', name: 'New Hire' });
    });

    it('invites them with a notification (and so an email) naming who added them', async () => {
      db.store.findUnique.mockResolvedValue(storeRecord);
      db.user.upsert.mockResolvedValue(userRecord);
      db.storeUser.findUnique.mockResolvedValue(null);
      db.storeUser.create.mockResolvedValue(membershipRecord);
      db.storeUser.findUniqueOrThrow.mockResolvedValue(full);
      db.storeUser.findMany.mockResolvedValue([{ userId: 'user-1' }] as any);
      db.user.findUnique.mockResolvedValue({ name: 'Alice Chen' } as any);
      await addStoreUser(db, { storeId: 'store-1', email: 'bob@example.com', userType: UserType.ADMIN, invitedByUserId: 'alice' });
      expect(db.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
        recipientUserId: 'user-1', type: 'MEMBER_ADDED', title: `You're invited to ${storeRecord.name}`,
        body: expect.stringMatching(/^Alice Chen added you to .* as an admin\./), data: { storeId: 'store-1' } })] });
    });

    it('brings back a removed member when they are invited again: same membership, new role, a welcome-back invite', async () => {
      db.store.findUnique.mockResolvedValue(storeRecord);
      db.user.upsert.mockResolvedValue(userRecord);
      db.storeUser.findUnique.mockResolvedValue({ ...membershipRecord, archivedAt: joinedAt });
      db.storeUser.findUniqueOrThrow.mockResolvedValue(full);
      db.storeUser.findMany.mockResolvedValue([{ userId: 'user-1' }] as any);
      await addStoreUser(db, { storeId: 'store-1', email: 'bob@example.com', userType: UserType.ADMIN });
      expect(db.storeUser.create).not.toHaveBeenCalled();
      expect(db.storeUser.update).toHaveBeenCalledWith({ where: { storeId_userId: { storeId: 'store-1', userId: 'user-1' } }, data: { archivedAt: null, userType: UserType.ADMIN } });
      expect(db.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
        title: `Welcome back to ${storeRecord.name}`, body: expect.stringMatching(/^An admin added you back to .* as an admin\./) })] });
    });

    describe('restoreStoreUser', () => {
      it('reactivates a removed member with their old role and tells them', async () => {
        db.storeUser.findUnique.mockResolvedValue({ ...membershipRecord, archivedAt: joinedAt, store: storeRecord } as any);
        db.storeUser.update.mockResolvedValue(full as any);
        db.storeUser.findMany.mockResolvedValue([{ userId: 'user-1' }] as any);
        const restored = await restoreStoreUser(db, { storeId: 'store-1', userId: 'user-1' });
        expect(restored.archivedAt).toBeNull();
        expect(db.storeUser.update).toHaveBeenCalledWith(expect.objectContaining({ data: { archivedAt: null } }));
        expect(db.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ type: 'MEMBER_ADDED', title: `Welcome back to ${storeRecord.name}` })] });
      });

      it('refuses an active member and an unknown one', async () => {
        db.storeUser.findUnique.mockResolvedValueOnce({ ...membershipRecord, store: storeRecord } as any);
        await expect(restoreStoreUser(db, { storeId: 'store-1', userId: 'user-1' })).rejects.toBeInstanceOf(ConflictError);
        db.storeUser.findUnique.mockResolvedValueOnce(null);
        await expect(restoreStoreUser(db, { storeId: 'store-1', userId: 'nobody' })).rejects.toBeInstanceOf(NotFoundError);
        expect(db.storeUser.update).not.toHaveBeenCalled();
      });
    });

    describe('resendInvite', () => {
      const pending = { ...membershipRecord, user: userRecord, store: storeRecord };
      const input = { storeId: 'store-1', userId: 'user-1', actorUserId: 'alice' };

      it('sends the invite again to someone who has not signed up', async () => {
        db.storeUser.findUnique.mockResolvedValue(pending as any);
        db.notification.findFirst.mockResolvedValue(null);
        db.storeUser.findMany.mockResolvedValue([{ userId: 'user-1' }] as any);
        db.user.findUnique.mockResolvedValue({ name: 'Alice Chen' } as any);
        await resendInvite(db, input);
        expect(db.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ recipientUserId: 'user-1', type: 'MEMBER_ADDED' })] });
      });

      it('refuses someone who already joined, a removed member, and a second invite within minutes', async () => {
        db.storeUser.findUnique.mockResolvedValueOnce({ ...pending, user: { ...userRecord, cognitoSub: 'sub-1' } } as any);
        await expect(resendInvite(db, input)).rejects.toBeInstanceOf(ConflictError);
        db.storeUser.findUnique.mockResolvedValueOnce({ ...pending, archivedAt: joinedAt } as any);
        await expect(resendInvite(db, input)).rejects.toBeInstanceOf(NotFoundError);
        db.storeUser.findUnique.mockResolvedValueOnce(pending as any);
        db.notification.findFirst.mockResolvedValueOnce({ id: 'n1' } as any);
        await expect(resendInvite(db, input)).rejects.toThrow(/last 5 minutes/);
        expect(db.notification.createMany).not.toHaveBeenCalled();
      });
    });

    it('rejects duplicate membership', async () => {
      db.store.findUnique.mockResolvedValue(storeRecord);
      db.user.upsert.mockResolvedValue(userRecord);
      db.storeUser.findUnique.mockResolvedValue(membershipRecord);

      await expect(addStoreUser(db, { storeId: 'store-1', email: 'bob@example.com', userType: UserType.EMPLOYEE }))
        .rejects.toBeInstanceOf(ConflictError);
      expect(db.storeUser.create).not.toHaveBeenCalled();
    });

    it('throws when the store does not exist, before touching users', async () => {
      db.store.findUnique.mockResolvedValue(null);
      await expect(addStoreUser(db, { storeId: 'missing', email: 'bob@example.com', userType: UserType.EMPLOYEE }))
        .rejects.toBeInstanceOf(NotFoundError);
      expect(db.user.upsert).not.toHaveBeenCalled();
    });
  });

  describe('getStoreUser', () => {
    it('returns membership and work types', async () => {
      db.storeUser.findUnique.mockResolvedValue(
        fullMembershipRecord as any,
      );

      const result =
        await getStoreUser(db, {
          storeId: 'store-1',
          userId: 'user-1',
        });

      expect(result.user.name).toBe(
        'Bob',
      );

      expect(result.user.email).toBe(
        'bob@example.com',
      );

      expect(
        result.workTypes,
      ).toHaveLength(1);

      expect(
        result.workTypes[0].name,
      ).toBe('Teamaker');
    });

    it('throws when membership does not exist', async () => {
      db.storeUser.findUnique.mockResolvedValue(
        null,
      );

      await expect(
        getStoreUser(db, {
          storeId: 'store-1',
          userId: 'missing',
        }),
      ).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });
  });

  describe('listStoreUsers', () => {
    it('lists active users by default', async () => {
      db.storeUser.findMany.mockResolvedValue([
        fullMembershipRecord as any,
      ]);

      const result =
        await listStoreUsers(db, {
          storeId: 'store-1',
        });

      expect(
        db.storeUser.findMany,
      ).toHaveBeenCalledWith({
        where: {
          storeId: 'store-1',
          archivedAt: null,
        },

        include: {
          user: true,
          workTypes: {
            include: {
              workType: true,
            },
          },
        },

        orderBy: {
          joinedAt: 'asc',
        },
      });

      expect(result).toHaveLength(1);
    });
  });

  describe('updateStoreUser', () => {
    it('changes user type', async () => {
      db.storeUser.findUnique.mockResolvedValue(
        membershipRecord,
      );

      db.store.findUnique.mockResolvedValue(
        storeRecord,
      );

      db.storeUser.update.mockResolvedValue({
        ...membershipRecord,
        userType: UserType.ADMIN,
      });

      db.storeUser.findUniqueOrThrow.mockResolvedValue({
        ...fullMembershipRecord,
        userType: UserType.ADMIN,
      } as any);

      const result =
        await updateStoreUser(db, {
          storeId: 'store-1',
          userId: 'user-1',
          userType:
            UserType.ADMIN,
        });

      expect(result.userType).toBe(
        'ADMIN',
      );
    });

    it('does not allow owner to become employee', async () => {
      db.storeUser.findUnique.mockResolvedValue({
        ...membershipRecord,
        userId: 'owner-1',
        userType: UserType.ADMIN,
      });

      db.store.findUnique.mockResolvedValue(
        storeRecord,
      );

      await expect(
        updateStoreUser(db, {
          storeId: 'store-1',
          userId: 'owner-1',
          userType:
            UserType.EMPLOYEE,
        }),
      ).rejects.toBeInstanceOf(
        ValidationError,
      );

      expect(
        db.storeUser.update,
      ).not.toHaveBeenCalled();
    });
  });

  describe('updateStoreUser colours', () => {
    it("sets a member's colour (the owner's too), stored in lower case", async () => {
      db.storeUser.findUnique.mockResolvedValue({ ...membershipRecord, userId: 'owner-1', userType: UserType.ADMIN });
      db.store.findUnique.mockResolvedValue(storeRecord);
      db.storeUser.findUniqueOrThrow.mockResolvedValue({ ...fullMembershipRecord, color: '#1f6feb' } as any);
      const result = await updateStoreUser(db, { storeId: 'store-1', userId: 'owner-1', color: '#1F6FEB' });
      expect(db.storeUser.update).toHaveBeenCalledWith({ where: { storeId_userId: { storeId: 'store-1', userId: 'owner-1' } }, data: { userType: undefined, color: '#1f6feb' } });
      expect(result.color).toBe('#1f6feb');
    });

    it('refuses a colour that is not a hex code, or a change with nothing in it', async () => {
      db.storeUser.findUnique.mockResolvedValue(membershipRecord);
      db.store.findUnique.mockResolvedValue(storeRecord);
      for (const color of ['red', '#12345', '#1234567', '1f6feb', '#ggg000']) {
        await expect(updateStoreUser(db, { storeId: 'store-1', userId: 'user-1', color })).rejects.toThrow('hex code');
      }
      await expect(updateStoreUser(db, { storeId: 'store-1', userId: 'user-1' })).rejects.toThrow('Nothing to change.');
      expect(db.storeUser.update).not.toHaveBeenCalled();
    });
  });

  describe('removeStoreUser', () => {
    it('archives a membership', async () => {
      db.storeUser.findUnique.mockResolvedValue(
        membershipRecord,
      );

      db.store.findUnique.mockResolvedValue(
        storeRecord,
      );

      db.storeUser.update.mockResolvedValue({
        ...membershipRecord,
        archivedAt: new Date(),
      });

      await removeStoreUser(db, {
        storeId: 'store-1',
        userId: 'user-1',
      });

      expect(
        db.storeUser.update,
      ).toHaveBeenCalled();

      const updateCall =
        db.storeUser.update.mock.calls[0][0];

      expect(
        updateCall.data.archivedAt,
      ).toBeInstanceOf(Date);
    });

    it('does not allow owner removal', async () => {
      db.storeUser.findUnique.mockResolvedValue({
        ...membershipRecord,
        userId: 'owner-1',
      });

      db.store.findUnique.mockResolvedValue(
        storeRecord,
      );

      await expect(
        removeStoreUser(db, {
          storeId: 'store-1',
          userId: 'owner-1',
        }),
      ).rejects.toBeInstanceOf(
        ValidationError,
      );

      expect(
        db.storeUser.update,
      ).not.toHaveBeenCalled();
    });
  });

  describe('setStoreUserWorkTypes', () => {
    it('replaces user work types', async () => {
      db.storeUser.findUnique.mockResolvedValue(
        membershipRecord,
      );

      db.workType.findMany.mockResolvedValue([
        { id: 'work-1' },
      ] as any);

      db.storeUserWorkType.deleteMany.mockResolvedValue({
        count: 1,
      });

      db.storeUserWorkType.createMany.mockResolvedValue({
        count: 1,
      });

      db.storeUser.findUniqueOrThrow.mockResolvedValue(
        fullMembershipRecord as any,
      );

      const result =
        await setStoreUserWorkTypes(
          db,
          {
            storeId: 'store-1',
            userId: 'user-1',
            workTypeIds: [
              'work-1',
            ],
          },
        );

      expect(
        result.workTypes,
      ).toHaveLength(1);

      expect(
        db.storeUserWorkType.deleteMany,
      ).toHaveBeenCalledWith({
        where: {
          storeId: 'store-1',
          userId: 'user-1',
        },
      });
    });

    it('rejects work types from another store', async () => {
      db.storeUser.findUnique.mockResolvedValue(
        membershipRecord,
      );

      db.workType.findMany.mockResolvedValue(
        [],
      );

      await expect(
        setStoreUserWorkTypes(
          db,
          {
            storeId: 'store-1',
            userId: 'user-1',
            workTypeIds: [
              'wrong-store-work-type',
            ],
          },
        ),
      ).rejects.toBeInstanceOf(
        ValidationError,
      );

      expect(
        db.$transaction,
      ).not.toHaveBeenCalled();
    });
  });
});
