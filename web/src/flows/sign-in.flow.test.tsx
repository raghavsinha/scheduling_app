/**
 * Signing in through the Cognito screen: passwords, new accounts and their emailed code, invited
 * people, forgotten passwords and accounts an admin created. Runs against a fake user pool.
 * Stories: SH-01, SH-02, SH-03, SH-05 (USER_STORIES.md). Data: the seed; seed people's password is SEED_PASSWORD.
 */
import { screen, waitFor } from '@testing-library/react';
import { openStore, startApp, topBar } from '@/test/flow';
import { SEED_PASSWORD } from '@/test/cognito';
import { IDS, SEED_STORE, seedState } from '@/test/backend/seed';
import { addUser } from '@/test/backend/scenarios';

type User = ReturnType<typeof startApp>['user'];
const fill = async (user: User, label: string | RegExp, value: string) => {
  const field = await screen.findByLabelText(label);
  await user.clear(field);
  await user.type(field, value);
};
const press = async (user: User, name: string) => user.click(await screen.findByRole('button', { name }));
const signIn = async (user: User, email: string, password: string) => {
  await fill(user, 'Email', email);
  await fill(user, /^Password/, password);
  await press(user, 'Sign in');
};
/** Types a new password and its confirmation. */
const newPassword = async (user: User, label: RegExp, value: string) => {
  await fill(user, label, value);
  await fill(user, 'Confirm password', value);
};
const inStore = (storeId: string) => waitFor(() => expect(window.location.pathname).toMatch(new RegExp(`^/stores/${storeId}`)));

describe('signing in with a password (SH-01)', () => {
  it('lets a person in with their password, and refuses a wrong one', async () => {
    const { user } = startApp({ cognito: true });
    await signIn(user, 'bob@example.com', 'wrongpassword1');
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect username or password.');

    await signIn(user, 'Bob@Example.com', SEED_PASSWORD); // email case doesn't matter
    await openStore(user); // from Your stores, which follows signing in
    await inStore(IDS.teaShop);
    expect((await topBar()).getByText(SEED_STORE)).toBeInTheDocument();
  });

  it('signs out back to the sign-in screen', async () => {
    const { user } = startApp({ cognito: true });
    await signIn(user, 'bob@example.com', SEED_PASSWORD);
    await press(user, 'Sign out'); // the store list has its own
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });
});

describe('creating an account (SH-03, SH-02)', () => {
  it('creates an account, confirms the emailed code and lands on the store picker with no stores', async () => {
    const { user, cognito } = startApp({ cognito: true });
    await press(user, 'Create an account');
    await fill(user, 'Name', 'Erin Walsh');
    await fill(user, 'Email', 'erin@example.com');
    await newPassword(user, /^Password/, 'short1');
    await press(user, 'Create account');
    expect(screen.queryByRole('heading', { name: 'Confirm your email' })).not.toBeInTheDocument(); // too short: the form or the pool refuses it

    await fill(user, /^Password/, 'erinspassword1');
    await fill(user, 'Confirm password', 'erinspasword1'); // a typo would lock her out
    await press(user, 'Create account');
    expect(await screen.findByRole('alert')).toHaveTextContent("The passwords don't match.");
    expect(cognito.pool.has('erin@example.com')).toBe(false);

    await newPassword(user, /^Password/, 'erinspassword1');
    await press(user, 'Create account');
    expect(await screen.findByRole('status')).toHaveTextContent('We sent a code to erin@example.com.');

    await fill(user, /^Code/, '000000');
    await press(user, 'Confirm');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid verification code');

    await press(user, 'Send a new code');
    expect(await screen.findByRole('status')).toHaveTextContent('We sent a new code');
    await fill(user, /^Code/, cognito.lastCode('erin@example.com'));
    await press(user, 'Confirm');
    expect(await screen.findByText(/You aren't in any store yet/)).toBeInTheDocument();

    // The password she chose is the one that works next time. The picker has its own Sign out.
    await press(user, 'Sign out');
    await signIn(user, 'erin@example.com', 'erinspassword1');
    expect(await screen.findByText(/You aren't in any store yet/)).toBeInTheDocument();
  });

  it('refuses an email that already has an account', async () => {
    const { user } = startApp({ cognito: true });
    await press(user, 'Create an account');
    await fill(user, 'Name', 'Bob again');
    await fill(user, 'Email', 'bob@example.com');
    await newPassword(user, /^Password/, 'anotherpass1');
    await press(user, 'Create account');
    expect(await screen.findByRole('alert')).toHaveTextContent('An account with the given email already exists.');
  });

  it("connects an invited person to the store their manager added them to (SH-02)", async () => {
    const state = seedState();
    const erin = addUser(state, 'Erin', 'erin@example.com'); // added by an admin before she signed up
    state.memberships.push({ storeId: IDS.teaShop, userId: erin.id, userType: 'EMPLOYEE', joinedAt: new Date().toISOString(), archivedAt: null, color: '#808080' });
    const { user, cognito } = startApp({ state, cognito: true });

    await press(user, 'Create an account');
    await fill(user, 'Name', 'Erin Walsh');
    await fill(user, 'Email', 'erin@example.com');
    await newPassword(user, /^Password/, 'erinspassword1');
    await press(user, 'Create account');
    await fill(user, /^Code/, cognito.lastCode('erin@example.com'));
    await press(user, 'Confirm');

    await openStore(user); // from Your stores, which follows signing in
    await inStore(IDS.teaShop);
    expect(state.users.filter((u) => u.email === 'erin@example.com')).toHaveLength(1); // no duplicate person
  });

  it("opens the invite email's Accept button on Create an account, with the email filled in, and lands in the store (SH-02)", async () => {
    const state = seedState();
    const erin = addUser(state, 'Erin', 'erin+shifts@example.com');
    state.memberships.push({ storeId: IDS.teaShop, userId: erin.id, userType: 'EMPLOYEE', joinedAt: new Date().toISOString(), archivedAt: null, color: '#808080' });
    const { user, cognito } = startApp({ state, cognito: true, path: `/stores/${IDS.teaShop}?invite=1&email=${encodeURIComponent('erin+shifts@example.com')}` });

    expect(await screen.findByRole('heading', { name: 'Create an account' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('erin+shifts@example.com');
    expect(screen.getByRole('status')).toHaveTextContent("You've been invited.");
    expect(window.location.search).toBe(''); // read, then dropped from the address bar
    await fill(user, 'Name', 'Erin Walsh');
    await newPassword(user, /^Password/, 'erinspassword1');
    await press(user, 'Create account');
    await fill(user, /^Code/, cognito.lastCode('erin+shifts@example.com'));
    await press(user, 'Confirm');
    await inStore(IDS.teaShop);
  });

  it("sends someone who never confirmed their email to the code step, with a fresh code", async () => {
    const { user, cognito } = startApp({ cognito: true });
    await cognito.client.signUp('erin@example.com', 'erinspassword1', 'Erin Walsh'); // signed up earlier, never confirmed
    await signIn(user, 'erin@example.com', 'erinspassword1');
    expect(await screen.findByRole('heading', { name: 'Confirm your email' })).toBeInTheDocument();
    await fill(user, /^Code/, cognito.lastCode('erin@example.com'));
    await press(user, 'Confirm');
    expect(await screen.findByText(/You aren't in any store yet/)).toBeInTheDocument();
  });
});

describe('getting back in (SH-05)', () => {
  it('resets a forgotten password with the emailed code and signs in with the new one', async () => {
    const { user, cognito } = startApp({ cognito: true });
    await press(user, 'Forgot password?');
    await fill(user, 'Email', 'bob@example.com');
    await press(user, 'Send code');
    expect(await screen.findByRole('status')).toHaveTextContent('If bob@example.com has an account, we sent it a code.');

    await fill(user, /^Code/, cognito.lastCode('bob@example.com'));
    await newPassword(user, /^New password/, 'bobsnewpassword1');
    await press(user, 'Change password');
    await openStore(user); // from Your stores, which follows signing in
    await inStore(IDS.teaShop);
    expect(cognito.pool.get('bob@example.com')!.password).toBe('bobsnewpassword1');
  });

  it('makes a person with a temporary password choose a new one before going in', async () => {
    const state = seedState();
    addUser(state, 'Frank', 'frank@example.com');
    const { user, cognito } = startApp({ state, cognito: true });
    cognito.addAdminCreated('frank@example.com', 'Frank', 'temporary1234');

    await signIn(user, 'frank@example.com', 'temporary1234');
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument();
    await newPassword(user, /^New password/, 'franksownpass1');
    await press(user, 'Set password');
    expect(await screen.findByText(/You aren't in any store yet/)).toBeInTheDocument();
  });
});
