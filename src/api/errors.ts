import { FastifyError, FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { ValidationError } from '../common/errors/validation.error';
import { NotFoundError } from '../common/errors/not-found.error';
import { ConflictError } from '../common/errors/conflict.error';

export class UnauthorizedError extends Error {
  constructor(message = 'Authentication is required.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends Error {
  constructor(message = 'You do not have access to this resource.') {
    super(message);
    this.name = 'ForbiddenError';
  }
}

/** Every error response has this shape. */
export interface ErrorBody {
  error: string;
  message: string;
  details?: unknown;
}

function classify(error: FastifyError | Error): { status: number; body: ErrorBody } {
  if (hasZodFastifySchemaValidationErrors(error)) {
    return { status: 400, body: { error: 'BAD_REQUEST', message: 'Request validation failed.',
      details: error.validation.map(v => ({ path: v.instancePath, message: v.message })) } };
  }
  if (error instanceof ValidationError) return { status: 400, body: { error: 'VALIDATION_ERROR', message: error.message } };
  if (error instanceof UnauthorizedError) return { status: 401, body: { error: 'UNAUTHORIZED', message: error.message } };
  if (error instanceof ForbiddenError) return { status: 403, body: { error: 'FORBIDDEN', message: error.message } };
  if (error instanceof NotFoundError) return { status: 404, body: { error: 'NOT_FOUND', message: error.message } };
  if (error instanceof ConflictError) return { status: 409, body: { error: 'CONFLICT', message: error.message } };
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // Races the handlers' own checks lost, caught by database constraints.
    if (error.code === 'P2002') return { status: 409, body: { error: 'CONFLICT', message: 'A record with these values already exists.' } };
    if (error.code === 'P2003') return { status: 409, body: { error: 'CONFLICT', message: 'A related record is missing or still referenced.' } };
    if (error.code === 'P2025') return { status: 404, body: { error: 'NOT_FOUND', message: 'Record not found.' } };
  }
  // Fastify's own client errors (malformed JSON, unsupported media type, body too large).
  const status = (error as FastifyError).statusCode;
  if (status && status >= 400 && status < 500) {
    return { status, body: { error: 'BAD_REQUEST', message: error.message } };
  }
  return { status: 500, body: { error: 'INTERNAL_ERROR', message: 'Unexpected server error.' } };
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const { status, body } = classify(error);
    if (status >= 500) request.log.error({ err: error }, 'Unhandled error');
    // For bad requests, which part failed (body, query, params); field paths and reasons are in details.
    request.failure = { ...body, ...(hasZodFastifySchemaValidationErrors(error) ? { part: error.validationContext } : {}) } as ErrorBody;
    return reply.code(status).send(body);
  });
  app.setNotFoundHandler((request, reply) => {
    request.failure = { error: 'NOT_FOUND', message: `Route ${request.method} ${request.url} not found.` };
    return reply.code(404).send(request.failure);
  });
}
