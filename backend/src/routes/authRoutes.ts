/**
 * Authentication Routes
 * Public and protected auth endpoints
 */

import { Router } from 'express';
import * as authController from '../controllers/authController';
import { authenticate, optionalAuthenticate } from '../middleware/auth';
import { authLimiter } from '../middleware/rateLimiter';
import { rejectUnknownBodyFields, validateFullName, validateOptionalPhone } from '../middleware/validate';

const router = Router();

// Public routes (no authentication required). authLimiter is scoped to just
// these credential-guessing-prone endpoints - NOT the whole /auth prefix -
// so that session-check traffic like GET /me (called on every page load)
// can't burn through the strict 10-req/15min budget meant for login attempts.
router.post('/login', authLimiter, authController.login);
// Not behind authLimiter: the lookup needs a secret 256-bit token (nothing to
// guess), and every page load of the accept-invite form makes one - counting
// those against the 10-per-15-minutes credential budget (shared with login
// and accept-invite for the whole IP, e.g. a school office) would lock people
// out of signing in. The general apiLimiter still applies to it.
router.get('/invite-info', authController.getInviteInfo);
router.post(
  '/accept-invite',
  authLimiter,
  optionalAuthenticate,
  validateFullName('fullName', { required: false }),
  authController.acceptInvite
);

// Protected routes (require authentication)
router.post('/logout', authenticate, authController.logout);
router.get('/me', authenticate, authController.getCurrentUser);
// Self-service: the caller's OWN name/phone only. Any other body field
// (email, role, tenantId, id...) is rejected outright, never silently used.
router.patch(
  '/me',
  authenticate,
  rejectUnknownBodyFields(['fullName', 'phone']),
  validateFullName('fullName'),
  validateOptionalPhone('phone'),
  authController.updateCurrentUser
);
router.post('/change-password', authenticate, authController.changePassword);

export default router;
