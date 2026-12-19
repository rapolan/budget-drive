/**
 * Rate Limiting Middleware
 * Throttles request volume to mitigate brute-force and abuse.
 * Keys and numbers: docs/ARCHITECTURE.md section 89.
 *
 * Every limiter keeps its counters in this process's memory (one backend
 * replica); a restart clears them.
 */

import type { Request } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { config } from '../config/env';
import { verifyToken, extractTokenFromHeader } from '../utils/jwt';

const windowMs = config.RATE_LIMIT_WINDOW * 60 * 1000;
const FIFTEEN_MINUTES = 15 * 60 * 1000;

/**
 * The client's address. `trust proxy 1` (app.ts) makes req.ip the address
 * Railway's proxy saw. IPv6 addresses are grouped by their /56 network
 * (express-rate-limit's default), so one machine can't dodge a limit by
 * rotating addresses inside its own network.
 */
const clientAddress = (req: Request): string => ipKeyGenerator(req.ip ?? '');

/** The sign-in email as the login query matches it (authService.login). */
const normalisedEmail = (req: Request): string => {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
};

/**
 * The signed-in user a request's token names, or null. Only the signature
 * and expiry are checked (no database lookup): a forged or expired token
 * names nobody, so it can't buy a fresh budget and is limited by address.
 * A validly signed token of a user who has since signed out still keys to
 * that user's own budget, which is harmless; `authenticate` refuses it.
 */
const signedInUserId = (req: Request): string | null => {
  const token = extractTokenFromHeader(req.headers.authorization);
  if (!token) return null;
  try {
    const { userId } = verifyToken(token);
    return typeof userId === 'string' && userId ? userId : null;
  } catch {
    return null;
  }
};

// General API limiter - applies to all routes. A signed-in user has their
// own budget wherever they are, so staff sharing one office connection
// don't share one; requests without a valid token share their address's.
export const apiLimiter = rateLimit({
  windowMs,
  max: config.RATE_LIMIT_MAX_REQUESTS,
  keyGenerator: (req) => {
    const userId = signedInUserId(req);
    return userId ? `user:${userId}` : `ip:${clientAddress(req)}`;
  },
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many requests. Please try again later.',
  },
});

const LOGIN_FAILED_MESSAGE = {
  success: false,
  error: 'Too many failed sign-in attempts. Please try again later.',
};

/**
 * Sign-in, part 1: failed attempts per address + email. 10 wrong passwords
 * for one account from one address within 15 minutes, then that account is
 * refused from that address (even with the right password) until the
 * window has passed. Successful sign-ins never count, so a whole office can
 * sign in from one connection.
 */
export const loginFailuresPerAccountLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${clientAddress(req)}|${normalisedEmail(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: LOGIN_FAILED_MESSAGE,
});

/**
 * Sign-in, part 2: failed attempts per address across all emails (slows a
 * password spray: one common password tried against many accounts). 30 in
 * 15 minutes, then every sign-in from that address waits for the window.
 * Successful sign-ins never count.
 */
export const loginFailuresPerAddressLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => clientAddress(req),
  standardHeaders: true,
  legacyHeaders: false,
  message: LOGIN_FAILED_MESSAGE,
});

/**
 * Accepting an invite: its own counter, separate from sign-in. Failed
 * attempts per address, 10 in 15 minutes; accepted invites never count, so
 * a school onboarding its staff from one office isn't refused.
 */
export const acceptInviteLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => clientAddress(req),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many invite attempts. Please try again later.',
  },
});

// Self-service signup - invite-code validation and the signup submission
// itself. Both keep a 10/15min budget per address (own instances, not a
// shared counter with sign-in) - an attacker needs a VALID code to get
// anywhere useful at either endpoint, so neither needs a stricter budget
// than the one established for credential endpoints.
export const signupCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many requests. Please try again later.',
  },
});

export const signupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many requests. Please try again later.',
  },
});
