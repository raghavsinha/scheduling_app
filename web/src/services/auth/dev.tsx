import { useState } from 'react';
import type { AuthService } from './types';
import { Button, Card, Field, TextInput } from '@/ui';

export const DEV_AUTH_KEY = 'dev-auth-email';
const KEY = DEV_AUTH_KEY;

/**
 * LOCAL DEVELOPMENT ONLY: "signs in" by remembering an email and sending it in the local API
 * server's x-dev-user-id header. The deployed API ignores that header.
 */
export function createDevAuth(storage: Storage = localStorage): AuthService {
  return {
    async isSignedIn() { return !!storage.getItem(KEY); },
    async authHeaders(): Promise<Record<string, string>> {
      const email = storage.getItem(KEY);
      return email ? { 'x-dev-user-id': email } : {};
    },
    async signOut() { storage.removeItem(KEY); },
    SignInScreen({ onSignedIn }) {
      const [email, setEmail] = useState('alice@example.com');
      return (
        <div className="center-screen">
          <Card title="Sign in (local dev)">
            <form className="stack" onSubmit={(e) => { e.preventDefault(); storage.setItem(KEY, email.trim()); onSignedIn(); }}>
              <p className="muted">Signs in as any existing user by email, against the local API. Seed users: alice, bob, carol, david @example.com.</p>
              <Field label="Email"><TextInput type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              <Button type="submit" variant="primary">Sign in</Button>
            </form>
          </Card>
        </div>
      );
    },
  };
}
