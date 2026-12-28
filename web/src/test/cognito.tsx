/**
 * An in-memory Cognito user pool behind the app's real Cognito sign-in screen, for flow tests.
 * It follows the deployed pool's rules (email sign-in, emailed codes, 10-character passwords with a
 * lowercase letter and a number) and keeps the codes it "emailed" so a test can read them.
 * Once signed in, it identifies the person to the fake backend the way an ID token would.
 */
import type { AuthService } from '@/services/auth';
import { CognitoSignIn, type CognitoClient } from '@/services/auth/CognitoSignIn';
import { seedState, type State } from './backend/seed';

interface PoolUser { email: string; name: string; password: string; confirmed: boolean; mustChangePassword?: boolean }

export const SEED_PASSWORD = 'teatime1234';

const fail = (message: string): never => { throw new Error(message); };
const checkPassword = (p: string) => {
  if (p.length < 10 || !/[a-z]/.test(p) || !/\d/.test(p)) fail('Password did not conform with policy: Password not long enough, or missing a lowercase letter or number.');
};

export function createFakeCognito(state: State, storage: Storage) {
  // Every seed person already has a confirmed account; people added by a test (e.g. invited) don't.
  const pool = new Map<string, PoolUser>(seedState().users.map((u) => [u.email, { email: u.email, name: u.name, password: SEED_PASSWORD, confirmed: true }]));
  /** Emailed codes, newest last, by address. */
  const inbox = new Map<string, string[]>();
  let nextCode = 100000;
  let challenged: PoolUser | undefined;

  const send = (email: string) => { const code = String(nextCode++); inbox.set(email, [...(inbox.get(email) ?? []), code]); };
  const key = (email: string) => email.toLowerCase();
  const find = (email: string) => pool.get(key(email));
  const checkCode = (email: string, code: string) => {
    if (inbox.get(key(email))?.at(-1) !== code) fail('Invalid verification code provided, please try again.');
  };
  const session = (user: PoolUser) => {
    // The API creates the person on their first signed-in request, or links an invited record with the same email.
    if (!state.users.some((u) => u.email === user.email)) {
      state.users.push({ id: crypto.randomUUID(), name: user.name, email: user.email, phoneNumber: null, createdAt: new Date().toISOString() });
    }
    const id = state.users.find((u) => u.email === user.email)!.id;
    state.invited = state.invited.filter((u) => u !== id);
    storage.setItem('cognito-email', user.email);
    return 'DONE' as const;
  };

  const client: CognitoClient = {
    async signIn(email, password) {
      const user = find(email);
      if (!user || user.password !== password) fail('Incorrect username or password.');
      if (!user!.confirmed) return 'CONFIRM_SIGN_UP';
      if (user!.mustChangePassword) { challenged = user; return 'NEW_PASSWORD'; }
      return session(user!);
    },
    async confirmNewPassword(password) {
      checkPassword(password);
      const user = challenged ?? fail('There is no sign-in waiting for a new password.');
      user.password = password;
      user.mustChangePassword = false;
      return session(user);
    },
    async signUp(email, password, name) {
      if (find(email)) fail('An account with the given email already exists.');
      checkPassword(password);
      pool.set(key(email), { email: key(email), name, password, confirmed: false });
      send(key(email));
    },
    async confirmSignUp(email, code) { checkCode(email, code); find(email)!.confirmed = true; },
    async resendSignUpCode(email) { if (find(email)) send(key(email)); },
    async resetPassword(email) { if (find(email)) send(key(email)); }, // no hint whether the account exists
    async confirmResetPassword(email, code, newPassword) {
      checkCode(email, code);
      checkPassword(newPassword);
      find(email)!.password = newPassword;
    },
  };

  const auth: AuthService = {
    async isSignedIn() { return !!storage.getItem('cognito-email'); },
    async authHeaders(): Promise<Record<string, string>> {
      const email = storage.getItem('cognito-email');
      return email ? { 'x-dev-user-id': email } : {};
    },
    async signOut() { storage.removeItem('cognito-email'); },
    SignInScreen: ({ onSignedIn }) => <CognitoSignIn client={client} onSignedIn={onSignedIn} />,
  };

  return {
    auth, pool, client,
    /** The last code emailed to an address. */
    lastCode: (email: string) => inbox.get(key(email))?.at(-1) ?? fail(`No code was emailed to ${email}.`),
    /** An account an admin created in the console, with a temporary password. */
    addAdminCreated(email: string, name: string, temporaryPassword: string) {
      pool.set(key(email), { email: key(email), name, password: temporaryPassword, confirmed: true, mustChangePassword: true });
    },
  };
}
