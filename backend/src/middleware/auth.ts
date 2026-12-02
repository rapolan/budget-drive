/**
 * Authentication Middleware
 * Protects routes and validates JWT tokens
 */

import { Request, Response, NextFunction } from 'express';
import { AppError } from './errorHandler';
import { verifyToken, extractTokenFromHeader, JwtPayload } from '../utils/jwt';
import { loadActiveSession } from '../services/sessionService';

// Extend Express Request to include user data
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- required pattern for augmenting Express types
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

/**
 * The one message every refused token gets (bad signature, expired, cancelled
 * token_version, inactive user, no active membership in the token's tenant).
 * Deliberately identical for all of them - never reveal which check failed.
 */
export const SESSION_EXPIRED_MESSAGE = 'Session expired, please sign in again';

/**
 * Verifies the signature, then checks the token against the database
 * (sessionService.loadActiveSession). Returns the request's user with role
 * and instructorId taken from the DATABASE, or null if the token is refused.
 * A database error throws - it says nothing about the token.
 */
const resolveSession = async (token: string): Promise<JwtPayload | null> => {
  let decoded: JwtPayload;
  try {
    decoded = verifyToken(token);
  } catch {
    return null;
  }

  const session = await loadActiveSession(decoded);
  if (!session) return null;

  return {
    ...decoded,
    role: session.role,
    instructorId: session.instructorId ?? undefined,
  };
};

/**
 * Optional authentication - for public endpoints that behave differently
 * when the caller happens to be signed in (accept-invite: an existing account
 * must prove it is that account). A missing, malformed, invalid, expired or
 * cancelled token is simply treated as "not signed in" and never rejected: a
 * brand-new invitee's browser may hold a stale token from an earlier session,
 * and that must not break their link.
 */
export const optionalAuthenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  const token = extractTokenFromHeader(req.headers.authorization);
  if (token) {
    try {
      const user = await resolveSession(token);
      if (user) req.user = user;
    } catch {
      // A database error here also means "not signed in" - this endpoint
      // must keep working for a signed-out caller either way.
    }
  }
  next();
};

/**
 * Authentication middleware - requires a valid, uncancelled token for a user
 * who is active and still an active member of the token's tenant. On success
 * req.user carries the CURRENT role/instructorId from the database, so
 * requireRole and every ownership check see today's role, not the one baked
 * into the token. Any refusal is 401 SESSION_EXPIRED_MESSAGE.
 */
export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  const token = extractTokenFromHeader(req.headers.authorization);

  if (!token) {
    next(new AppError('Authentication required. No token provided.', 401));
    return;
  }

  try {
    const user = await resolveSession(token);
    if (!user) {
      next(new AppError(SESSION_EXPIRED_MESSAGE, 401));
      return;
    }
    req.user = user;
    next();
  } catch (error) {
    // Database failure: a 500, not a 401 - a database hiccup must not sign
    // every open browser out.
    next(error);
  }
};
