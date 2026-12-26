import type { ComponentType } from 'react';

/**
 * Who is signed in and how to prove it to the API. Every sign-in method (Cognito, the local dev
 * header, a test fake) implements this; nothing else in the app knows which one is in use.
 */
export interface AuthService {
  /** True when a session exists (it may still need refreshing). */
  isSignedIn(): Promise<boolean>;
  /** Headers that identify the caller on every API request. Empty when signed out. */
  authHeaders(): Promise<Record<string, string>>;
  signOut(): Promise<void>;
  /** The sign-in screen for this method; calls onSignedIn once a session exists. */
  SignInScreen: ComponentType<{ onSignedIn: () => void }>;
}
