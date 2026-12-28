import { useState, type FormEvent, type ReactNode, useEffect } from 'react';
import { Banner, Button, Card, Field, TextInput } from '@/ui';

/** What sign-in needs next. Anything else Cognito could ask for (MFA etc.) is not enabled on the pool. */
export type SignInStep = 'DONE' | 'CONFIRM_SIGN_UP' | 'NEW_PASSWORD' | 'RESET_PASSWORD';

/** The Cognito calls the screen makes. cognito.tsx maps them to Amplify; tests pass a fake. */
export interface CognitoClient {
  signIn(email: string, password: string): Promise<SignInStep>;
  /** Answers the "new password required" challenge (accounts an admin created). */
  confirmNewPassword(password: string): Promise<SignInStep>;
  signUp(email: string, password: string, name: string): Promise<void>;
  confirmSignUp(email: string, code: string): Promise<void>;
  resendSignUpCode(email: string): Promise<void>;
  resetPassword(email: string): Promise<void>;
  confirmResetPassword(email: string, code: string, newPassword: string): Promise<void>;
}

type Mode = 'signIn' | 'signUp' | 'confirm' | 'forgot' | 'reset' | 'newPassword';

const PASSWORD_HINT = 'At least 10 characters, with a lowercase letter and a number.';

/** Sign in, create an account, confirm the emailed code and reset a forgotten password, in the app's own style. */
export function CognitoSignIn({ client, onSignedIn }: { client: CognitoClient; onSignedIn: () => void }) {
  // An invite email's button opens ?invite=1&email=…: start on "Create an account" with that email filled in.
  const [invite] = useState(() => { const q = new URLSearchParams(window.location.search); return q.get('invite') ? q.get('email') ?? '' : null; });
  // Read once, then dropped from the address bar, so signing out later doesn't reopen this.
  useEffect(() => { if (invite !== null) window.history.replaceState(null, '', window.location.pathname); }, [invite]);
  const [mode, setMode] = useState<Mode>(invite === null ? 'signIn' : 'signUp');
  const [email, setEmail] = useState(invite ?? '');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState(invite === null ? '' : 'You\'ve been invited. Create your account with the email the invite went to, and you\'ll land in the store. Already have one? Sign in instead.');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const go = (next: Mode, message = '') => { setMode(next); setNotice(message); setError(''); setCode(''); setRepeat(''); };
  /** A new password is typed twice: it's hidden, and a typo would lock the person out. */
  const checkRepeat = () => { if (password !== repeat) throw new Error("The passwords don't match."); };

  /** Moves on from whatever step sign-in reached. */
  async function after(step: SignInStep) {
    if (step === 'DONE') return onSignedIn();
    if (step === 'NEW_PASSWORD') return go('newPassword', 'Choose a new password to finish signing in.');
    if (step === 'CONFIRM_SIGN_UP') {
      await client.resendSignUpCode(email.trim());
      return go('confirm', `Your email isn't confirmed yet. We sent a code to ${email.trim()}.`);
    }
    await client.resetPassword(email.trim());
    setPassword('');
    go('reset', `You need a new password. We sent a code to ${email.trim()}.`);
  }

  /** Runs one form submit: shows Cognito's message on failure and blocks double submits. */
  const submit = (action: () => Promise<unknown>) => async (e: { preventDefault(): void }) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await action(); } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong. Try again.'); } finally { setBusy(false); }
  };

  const emailField = <Field label="Email"><TextInput type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>;
  const codeField = <Field label="Code" hint="Check your email, including spam."><TextInput inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} /></Field>;
  const passwordField = (label: string, isNew: boolean) => (
    <>
      <Field label={label} hint={isNew ? PASSWORD_HINT : undefined}>
        <TextInput type="password" autoComplete={isNew ? 'new-password' : 'current-password'} required minLength={isNew ? 10 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      {isNew && <Field label="Confirm password"><TextInput type="password" autoComplete="new-password" required value={repeat} onChange={(e) => setRepeat(e.target.value)} /></Field>}
    </>
  );
  const back = <Button variant="link" onClick={() => go('signIn')}>Back to sign in</Button>;

  const screens: Record<Mode, { title: string; body: ReactNode; submitLabel: string; onSubmit: (e: FormEvent) => void; links?: ReactNode }> = {
    signIn: {
      title: 'Sign in', submitLabel: 'Sign in',
      body: <>{emailField}{passwordField('Password', false)}</>,
      onSubmit: submit(async () => after(await client.signIn(email.trim(), password))),
      links: <><Button variant="link" onClick={() => go('forgot')}>Forgot password?</Button><Button variant="link" onClick={() => go('signUp')}>Create an account</Button></>,
    },
    signUp: {
      title: 'Create an account', submitLabel: 'Create account',
      body: <><Field label="Name"><TextInput autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} /></Field>{emailField}{passwordField('Password', true)}</>,
      onSubmit: submit(async () => {
        checkRepeat();
        await client.signUp(email.trim(), password, name.trim());
        go('confirm', `We sent a code to ${email.trim()}.`);
      }),
      links: back,
    },
    confirm: {
      title: 'Confirm your email', submitLabel: 'Confirm',
      body: codeField,
      onSubmit: submit(async () => {
        await client.confirmSignUp(email.trim(), code.trim());
        if (password) return after(await client.signIn(email.trim(), password));
        go('signIn', 'Email confirmed. Sign in.');
      }),
      links: <><Button variant="link" disabled={busy} onClick={submit(async () => { await client.resendSignUpCode(email.trim()); setNotice(`We sent a new code to ${email.trim()}.`); })}>Send a new code</Button>{back}</>,
    },
    forgot: {
      title: 'Reset your password', submitLabel: 'Send code',
      body: emailField,
      onSubmit: submit(async () => {
        await client.resetPassword(email.trim());
        setPassword('');
        go('reset', `If ${email.trim()} has an account, we sent it a code.`);
      }),
      links: back,
    },
    reset: {
      title: 'Choose a new password', submitLabel: 'Change password',
      body: <>{codeField}{passwordField('New password', true)}</>,
      onSubmit: submit(async () => {
        checkRepeat();
        await client.confirmResetPassword(email.trim(), code.trim(), password);
        await after(await client.signIn(email.trim(), password));
      }),
      links: back,
    },
    newPassword: {
      title: 'Choose a new password', submitLabel: 'Set password',
      body: passwordField('New password', true),
      onSubmit: submit(async () => { checkRepeat(); await after(await client.confirmNewPassword(password)); }),
    },
  };
  const current = screens[mode];

  return (
    <div className="center-screen">
      <Card title={current.title}>
        <form className="stack" onSubmit={current.onSubmit}>
          {notice && <Banner>{notice}</Banner>}
          {error && <Banner tone="error">{error}</Banner>}
          {current.body}
          <Button type="submit" variant="primary" disabled={busy}>{current.submitLabel}</Button>
          {current.links && <div className="spread">{current.links}</div>}
        </form>
      </Card>
    </div>
  );
}
