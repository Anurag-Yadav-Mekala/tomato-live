import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from './logger.js';

/** Every error response is { error: { code, message, details?, request_id } }. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFoundHandler: RequestHandler = (req) => {
  throw new AppError(404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`);
};

const UNAVAILABLE = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'PROTOCOL_CONNECTION_LOST', 'ER_SERVER_SHUTDOWN',
]);

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return new AppError(400, 'VALIDATION_ERROR', 'The request is not valid', details);
  }
  const type = (err as { type?: string } | null)?.type;
  if (type === 'entity.parse.failed') return new AppError(400, 'INVALID_JSON', 'The body is not valid JSON');
  if (type === 'entity.too.large') return new AppError(413, 'BODY_TOO_LARGE', 'The body is too large');
  // Other 4xx errors raised by Express itself, such as a malformed URL.
  const status = (err as { status?: number } | null)?.status;
  if (status && status >= 400 && status < 500) return new AppError(status, 'BAD_REQUEST', 'The request is malformed');
  // The database or Redis is restarting. Clients can safely try again.
  const code = (err as { code?: string } | null)?.code ?? '';
  if (UNAVAILABLE.has(code)) return new AppError(503, 'UNAVAILABLE', 'The service is briefly unavailable. Try again');
  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const appError = toAppError(err);
  if (appError.status >= 500) logger.error({ err, request_id: res.locals.requestId }, 'request failed');
  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined && { details: appError.details }),
      request_id: res.locals.requestId,
    },
  });
};
