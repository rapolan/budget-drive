/**
 * Logging Middleware
 *
 * One log line per request, written when the response has been sent
 * (docs/ARCHITECTURE.md §95):
 *  - below 400: info "HTTP Response";
 *  - 400-499 (an expected refusal: validation, sign-in, permission, not
 *    found, rate limit): warn, with a short reason, never a stack;
 *  - 500 and above: warn here too; the error itself, with its stack, is
 *    errorHandler's own error-level line.
 *
 * Every line has the method, path, status, duration, and the user and
 * school when the request was signed in. Never written: request bodies,
 * headers, query strings (Google's OAuth code arrives in one), the ICS feed
 * token (utils/redact.ts logPath), passwords or tokens.
 *
 * A handler can add to its request's line through res.locals (setLogDetails):
 * the sign-in route names a failed sign-in and adds the masked email.
 */

import { STATUS_CODES } from 'http';
import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';
import { logPath } from '../utils/redact';

/** A request slower than this is flagged (slow: true, at least warn). */
export const SLOW_REQUEST_MS = 1000;

interface LogDetails {
  /** Replaces "HTTP Response" as the line's message. */
  message?: string;
  /** A short reason for a refusal (an AppError's message). */
  reason?: string;
  /** Extra fields; must never hold a secret or a full email. */
  context?: Record<string, unknown>;
}

const LOG_DETAILS = 'bdpLogDetails';

/** Adds to this request's single log line. Later calls merge into earlier ones. */
export const setLogDetails = (res: Response, details: LogDetails): void => {
  // Logging must never break a response: without res.locals (only a
  // hand-made response object), there is simply nothing to add to.
  if (!res.locals) return;
  const current = (res.locals[LOG_DETAILS] as LogDetails | undefined) ?? {};
  res.locals[LOG_DETAILS] = {
    ...current,
    ...details,
    context: { ...current.context, ...details.context },
  };
};

/** The signed-in user and school, as far as this request got (never client-supplied headers). */
export const requestIdentity = (req: Request): { userId?: string; tenantId?: string } => ({
  ...(req.user?.userId && { userId: req.user.userId }),
  ...((req.tenantId ?? req.user?.tenantId) && { tenantId: req.tenantId ?? req.user?.tenantId }),
});

export const requestLoggingMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const startTime = Date.now();
  let logged = false;

  const writeLine = (): void => {
    if (logged) return;
    logged = true;

    const durationMs = Date.now() - startTime;
    const statusCode = res.statusCode;
    const details = (res.locals[LOG_DETAILS] as LogDetails | undefined) ?? {};
    const slow = durationMs > SLOW_REQUEST_MS;

    const context = {
      method: req.method,
      path: logPath(req.originalUrl || req.url),
      statusCode,
      duration: `${durationMs}ms`,
      ...requestIdentity(req),
      ...(statusCode >= 400 && { reason: details.reason ?? STATUS_CODES[statusCode] ?? 'Error' }),
      ...(slow && { slow: true }),
      ...(!res.writableFinished && { aborted: true }),
      ...details.context,
    };
    const message = details.message ?? 'HTTP Response';

    // A 5xx is also a warn line here: the error itself, with its stack, is
    // errorHandler's own error-level line, so each failure counts once at
    // error level.
    if (statusCode >= 400 || slow) {
      logger.warn(message, context);
    } else {
      logger.info(message, context);
    }
  };

  // 'finish': the response was handed to the network. 'close': the client
  // went away first. Whichever comes first writes the one line.
  res.on('finish', writeLine);
  res.on('close', writeLine);

  next();
};
