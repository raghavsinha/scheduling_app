/** Errors from the API, with the server's error code and message (see src/api/errors.ts). */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Turns an openapi-fetch result into its data, or throws an ApiError. Lets screens use
 * TanStack Query's error handling instead of checking { data, error } everywhere.
 */
export async function unwrap<T>(call: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await call;
  if (error !== undefined || !response.ok) {
    const body = (error ?? {}) as { error?: string; message?: string; details?: unknown };
    throw new ApiError(response.status, body.error ?? 'HTTP_ERROR', body.message ?? `Request failed (${response.status}).`, body.details);
  }
  return data as T;
}

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.';
