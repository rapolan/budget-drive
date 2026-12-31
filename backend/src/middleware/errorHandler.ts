/**
 * Error Handling Middleware
 * Centralized error handling for the application
 */

import { Request, Response, NextFunction } from 'express';
import { SchedulingConflict } from '../types';
import { createLogger } from '../utils/logger';
import { isPaymentLockError, PAYMENT_LOCKED_MESSAGE } from '../utils/paymentLock';
import { duplicateMessage } from '../utils/duplicateMessages';
import { logPath } from '../utils/redact';
import { setLogDetails, requestIdentity } from './loggingMiddleware';

const errorLogger = createLogger('ErrorHandler');

export class AppError extends Error {
  statusCode: number;
  isOperational: boolean;
  conflicts?: SchedulingConflict[];
  // A short, stable machine-readable identifier (e.g. 'PAYMENT_REQUIRED')
  // a frontend caller can switch on, distinct from `message` (which stays
  // free text for display and can change wording without breaking a
  // caller that only checks `code`). Optional - most AppErrors have none,
  // matching `conflicts`' own already-optional pattern.
  code?: string;
  // Optional structured facts for the caller (e.g. what blocks a student
  // delete, §67), sent as `meta` alongside `error`/`code`. Never PII
  // beyond what the caller can already read.
  meta?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode: number = 500,
    conflicts?: SchedulingConflict[],
    code?: string,
    meta?: Record<string, unknown>
  ) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
    this.conflicts = conflicts;
    this.code = code;
    this.meta = meta;

    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * An http-errors style error (as thrown by body-parser) that its creator
 * marked safe to show the client: a 4xx status and expose: true. 5xx errors
 * and anything without expose stay a generic 500.
 */
function isExposedClientError(err: unknown): err is Error & { status: number } {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { status?: unknown; expose?: unknown };
  return typeof e.status === 'number' && e.status >= 400 && e.status < 500 && e.expose === true;
}

export const errorHandler = (
  err: Error | AppError,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  // Default error values
  let statusCode = 500;
  let message = 'Internal server error';
  let isOperational = false;

  // Check if it's our custom AppError
  let conflicts: SchedulingConflict[] | undefined;
  let code: string | undefined;
  let meta: Record<string, unknown> | undefined;
  if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
    isOperational = err.isOperational;
    conflicts = err.conflicts;
    code = err.code;
    meta = err.meta;
  } else if (isExposedClientError(err)) {
    // A request the client got wrong, rejected by Express's own middleware
    // before any route ran: express.json()/urlencoded() (body-parser) report
    // malformed JSON, a body over the size limit, a bad Content-Encoding or
    // a compressed body that doesn't decode as http-errors with a 4xx status
    // and expose: true. Without this they all reached clients as 500.
    statusCode = err.status;
    message = err.message;
    isOperational = true;
  } else if (isPaymentLockError(err)) {
    // The database refused to change or delete a confirmed payment, whatever
    // the app was doing (migration 019).
    statusCode = 409;
    message = PAYMENT_LOCKED_MESSAGE;
    isOperational = true;
  } else {
    // There may be only one of it, and there is one already.
    const duplicate = duplicateMessage(err);
    if (duplicate) {
      statusCode = 409;
      message = duplicate;
      isOperational = true;
    }
  }

  // Logging (docs/ARCHITECTURE.md §95). A 4xx is an expected refusal (bad
  // input, signed out, not allowed, not found): its reason goes on the
  // request's single warn line, with no stack. Anything else is a real
  // failure: an error line with the stack. Never the body or headers.
  if (statusCode < 500) {
    setLogDetails(res, { reason: message });
  } else {
    errorLogger.error('Unhandled error', err, {
      method: req.method,
      path: logPath(req.originalUrl || req.url || req.path),
      statusCode,
      isOperational,
      ...requestIdentity(req),
    });
  }

  // Send response
  res.status(statusCode).json({
    success: false,
    error: message,
    ...(code && { code }),
    ...(meta && { meta }),
    ...(conflicts?.length && {
      conflictType: conflicts[0].type,
      conflicts,
    }),
    ...(process.env.NODE_ENV === 'development' && {
      stack: err.stack,
      details: err,
    }),
  });
};

// Async error wrapper
export const asyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
