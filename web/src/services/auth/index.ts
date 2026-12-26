import type { AuthConfig } from '@/config';
import type { AuthService } from './types';

export type { AuthService } from './types';

/** Picks the sign-in method from config. Each is loaded only when used, so dev builds skip Amplify. */
export async function createAuth(config: AuthConfig): Promise<AuthService> {
  if (config.kind === 'cognito') return (await import('./cognito')).createCognitoAuth(config);
  return (await import('./dev')).createDevAuth();
}
