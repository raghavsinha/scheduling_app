import { useEffect } from 'react';
import { Amplify } from 'aws-amplify';
import { fetchAuthSession, signOut } from 'aws-amplify/auth';
import { Authenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
import type { AuthService } from './types';

/**
 * Cognito through Amplify: Amplify's ready-made screens handle sign in, sign up (name and email),
 * the email code and forgotten passwords. The API accepts only the ID token.
 */
export function createCognitoAuth(config: { userPoolId: string; userPoolClientId: string }): AuthService {
  Amplify.configure({ Auth: { Cognito: { userPoolId: config.userPoolId, userPoolClientId: config.userPoolClientId } } });
  const idToken = async () => (await fetchAuthSession().catch(() => undefined))?.tokens?.idToken?.toString();
  return {
    async isSignedIn() { return !!(await idToken()); },
    async authHeaders(): Promise<Record<string, string>> {
      const token = await idToken(); // Amplify refreshes an expired token here
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
    async signOut() { await signOut(); },
    SignInScreen({ onSignedIn }) {
      return (
        <div className="center-screen">
          <Authenticator signUpAttributes={['name']} loginMechanisms={['email']}>
            {() => <SignedIn onSignedIn={onSignedIn} />}
          </Authenticator>
        </div>
      );
    },
  };
}

/** Rendered by Authenticator once signed in; hands control back to the app. */
function SignedIn({ onSignedIn }: { onSignedIn: () => void }) {
  useEffect(onSignedIn, [onSignedIn]);
  return null;
}
