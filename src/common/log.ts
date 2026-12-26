/**
 * One JSON line per event for the non-HTTP Lambdas, so CloudWatch Logs Insights can filter on
 * any field (`fields msg, key | filter level = "error"`). The API uses Fastify's logger instead.
 */
export type Log = (level: 'info' | 'warn' | 'error', msg: string, fields?: Record<string, unknown>) => void;

export function createLog(base: Record<string, unknown> = {}): Log {
  return (level, msg, fields = {}) => {
    const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...base, ...fields });
    if (level === 'error') console.error(line); else console.log(line);
  };
}

/** The parts of an error worth logging (name, message, AWS error code), without the noise. */
export const errorFields = (error: unknown) => error instanceof Error
  ? { error: error.name, detail: error.message, ...((error as { Code?: string }).Code ? { code: (error as { Code?: string }).Code } : {}) }
  : { error: String(error) };
