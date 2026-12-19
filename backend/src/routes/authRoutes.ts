/**
 * Authentication Routes
 * Public and protected auth endpoints
 */

import { Router } from 'express';
import * as authController from '../controllers/authController';
import { authenticate, optionalAuthenticate } from '../middleware/auth';
import {
  acceptInviteLimiter,
  loginFailuresPerAccountLimiter,
  loginFailuresPerAddressLimiter,
} from '../middleware/rateLimiter';
import { rejectUnknownBodyFields, validateFullName, validateOptionalPhone } from '../middleware/validate';
import { publicRoute, allowOwnAccount } from '../middleware/requireRole';

const router = Router();

// Every route names its rule (docs/ARCHITECTURE.md §70): public, or the
// caller's own account (any signed-in role, viewer included).
const ownAccount = allowOwnAccount();

// Public routes (no authentication required). The strict limiters are scoped
// to just these credential-guessing-prone endpoints - NOT the whole /auth
// prefix - so session-check traffic like GET /me (called on every page load)
// never counts against them. Sign-in counts FAILED attempts only, per
// address + email and per address (docs/ARCHITECTURE.md section 89).
router.post(
  '/login',
  publicRoute(),
  loginFailuresPerAccountLimiter,
  loginFailuresPerAddressLimiter,
  authController.login
);
// Not behind a strict limiter: the lookup needs a secret 256-bit token
// (nothing to guess), and every page load of the accept-invite form makes
// one. The general apiLimiter still applies to it.
router.get('/invite-info', publicRoute(), authController.getInviteInfo);
router.post(
  '/accept-invite',
  publicRoute(),
  acceptInviteLimiter,
  optionalAuthenticate,
  validateFullName('fullName', { required: false }),
  authController.acceptInvite
);

// Protected routes (require authentication)
router.post('/logout', authenticate, ownAccount, authController.logout);
router.get('/me', authenticate, ownAccount, authController.getCurrentUser);
// Self-service: the caller's OWN name/phone only. Any other body field
// (email, role, tenantId, id...) is rejected outright, never silently used.
router.patch(
  '/me',
  authenticate,
  ownAccount,
  rejectUnknownBodyFields(['fullName', 'phone']),
  validateFullName('fullName'),
  validateOptionalPhone('phone'),
  authController.updateCurrentUser
);
router.post('/change-password', authenticate, ownAccount, authController.changePassword);

export default router;
