/**
 * Authentication Middleware
 * Protects routes and validates JWT tokens
 */

import { Request, Response, NextFunction } from 'express';
import { AppError } from './errorHandler';
import { verifyToken, extractTokenFromHeader, JwtPayload } from '../utils/jwt';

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
 * Optional authentication - for public endpoints that behave differently
 * when the caller happens to be signed in (accept-invite: an existing account
 * must prove it is that account). A missing, malformed, invalid or expired
 * token is simply treated as "not signed in" and never rejected: a brand-new
 * invitee's browser may hold a stale token from an earlier session, and that
 * must not break their link.
 */
export const optionalAuthenticate = (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  const token = extractTokenFromHeader(req.headers.authorization);
  if (token) {
    try {
      req.user = verifyToken(token);
    } catch {
      // treated as not signed in
    }
  }
  next();
};

/**
 * Authentication middleware - Requires valid JWT token
 * In development mode, bypasses authentication for easier testing
 */
export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  try {
    // PRODUCTION MODE: Require authentication
    // Extract token from Authorization header
    const token = extractTokenFromHeader(req.headers.authorization);

    if (!token) {
      throw new AppError('Authentication required. No token provided.', 401);
    }

    // Verify token
    const decoded = verifyToken(token);

    // Attach user data to request
    req.user = decoded;

    next();
  } catch (_error) {
    if (_error instanceof AppError) {
      next(_error);
      return;
    }
    next(new AppError('Invalid or expired authentication token', 401));
  }
};
