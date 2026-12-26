/**
 * Runtime configuration. Deployed builds fetch /config.json, which the CDK stack writes next to
 * the app at deploy time, so one build works in any environment. Local development reads
 * VITE_* variables instead (see .env.example).
 */
export type AuthConfig =
  | { kind: 'cognito'; userPoolId: string; userPoolClientId: string }
  | { kind: 'dev' };

export interface AppConfig {
  apiUrl: string;
  auth: AuthConfig;
}

export async function loadConfig(): Promise<AppConfig> {
  if (import.meta.env.DEV) {
    const env = import.meta.env;
    return {
      apiUrl: env.VITE_API_URL ?? '/api',
      auth: env.VITE_AUTH === 'cognito'
        ? { kind: 'cognito', userPoolId: env.VITE_USER_POOL_ID, userPoolClientId: env.VITE_USER_POOL_CLIENT_ID }
        : { kind: 'dev' },
    };
  }
  const response = await fetch('/config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load /config.json (${response.status}).`);
  return response.json();
}
