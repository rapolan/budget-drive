/**
 * Google Calendar Sync Routes
 * Authenticated management endpoints for an instructor's Google Calendar
 * connection.
 *
 * NOTE: The public /oauth-callback endpoint is registered directly on the
 *       Express app in app.ts (no authenticate middleware) - Google
 *       redirects the bare browser there with no Authorization header,
 *       the same exception already made for the public ICS feed download
 *       route.
 */

import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { validateUUID } from '../middleware/validate';
import * as googleCalendarController from '../controllers/googleCalendarController';
import { allowRoles, allowAnyRole, OFFICE_AND_OWN_INSTRUCTOR } from '../middleware/requireRole';

const router = Router();

// All routes in this file require a valid JWT + tenant context
router.use(authenticate);
router.use(requireTenantContext);

// Every route names its rule (docs/ARCHITECTURE.md §70): reading status is
// any role (an instructor only their own - the controller); changing a
// connection is the office or the instructor themself, never viewer.
const ownConnectionChange = allowRoles(...OFFICE_AND_OWN_INSTRUCTOR);

// Start the OAuth consent flow - instructor-self only, enforced in the
// controller (not reusing the elevated-roles-allowed pattern status/
// disconnect use below).
router.get(
  '/google-calendar/connect/:instructorId',
  validateUUID('instructorId'),
  ownConnectionChange,
  googleCalendarController.connect
);

// Connection status - own record or elevated role.
router.get(
  '/google-calendar/status/:instructorId',
  validateUUID('instructorId'),
  allowAnyRole(),
  googleCalendarController.getStatus
);

// Disconnect - own record or elevated role.
router.post(
  '/google-calendar/disconnect/:instructorId',
  validateUUID('instructorId'),
  ownConnectionChange,
  googleCalendarController.disconnect
);

// Resync - own record or elevated role. Re-syncs every upcoming lesson on
// demand ("Resync now" button) - a failed sync otherwise only retries
// when that lesson itself changes again.
router.post(
  '/google-calendar/resync/:instructorId',
  validateUUID('instructorId'),
  ownConnectionChange,
  googleCalendarController.resync
);

export default router;
