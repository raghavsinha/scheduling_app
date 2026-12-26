import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

/**
 * The database URL for a Lambda: DATABASE_URL when set (local runs and tests), otherwise the
 * SecureString SSM parameter named by DATABASE_URL_PARAMETER, decrypted. Lambda cannot receive a
 * SecureString as an environment variable, and a plain variable would show the password in the console.
 */
export async function resolveDatabaseUrl(env = process.env, ssm: Pick<SSMClient, 'send'> = new SSMClient({})): Promise<string> {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const name = env.DATABASE_URL_PARAMETER;
  if (!name) throw new Error('Set DATABASE_URL or DATABASE_URL_PARAMETER.');
  const result = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
  const url = result.Parameter?.Value;
  if (!url) throw new Error(`SSM parameter ${name} has no value.`);
  return url;
}

/**
 * Runs `init` once per Lambda instance and shares the result. A failed attempt is forgotten,
 * so a transient error (SSM throttling, a network blip) doesn't poison the instance.
 */
export function once<T>(init: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () => (pending ??= init().catch((error) => { pending = undefined; throw error; }));
}
