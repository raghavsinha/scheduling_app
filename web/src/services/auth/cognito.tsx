import { Amplify } from 'aws-amplify';
import {
  confirmResetPassword, confirmSignIn, confirmSignUp, fetchAuthSession, resendSignUpCode, resetPassword,
  signIn, signOut, signUp, type SignInOutput,
} from 'aws-amplify/auth';
import type { AuthService } from './types';
import { CognitoSignIn, type CognitoClient, type SignInStep } from './CognitoSignIn';

/** Maps Amplify's sign-in steps to the ones the screen handles. The pool has no MFA, so others mean misconfiguration. */
function step({ nextStep }: SignInOutput): SignInStep {
  switch (nextStep.signInStep) {
    case 'DONE': return 'DONE';
    case 'CONFIRM_SIGN_UP': return 'CONFIRM_SIGN_UP';
    case 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED': return 'NEW_PASSWORD';
    case 'RESET_PASSWORD': return 'RESET_PASSWORD';
    default: throw new Error(`Sign-in needs a step this app doesn't support (${nextStep.signInStep}).`);
  }
}

const client: CognitoClient = {
  signIn: async (email, password) => step(await signIn({ username: email, password })),
  confirmNewPassword: async (password) => step(await confirmSignIn({ challengeResponse: password })),
  signUp: async (email, password, name) => { await signUp({ username: email, password, options: { userAttributes: { email, name } } }); },
  confirmSignUp: async (email, code) => { await confirmSignUp({ username: email, confirmationCode: code }); },
  resendSignUpCode: async (email) => { await resendSignUpCode({ username: email }); },
  resetPassword: async (email) => { await resetPassword({ username: email }); },
  confirmResetPassword: async (email, code, newPassword) => { await confirmResetPassword({ username: email, confirmationCode: code, newPassword }); },
};

/** Cognito through Amplify's headless auth calls, with the app's own sign-in screen. The API accepts only the ID token. */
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
    SignInScreen: ({ onSignedIn }) => <CognitoSignIn client={client} onSignedIn={onSignedIn} />,
  };
}
