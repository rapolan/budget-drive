/**
 * Dashboard Routes
 * Aggregation endpoints for Dashboard-shaped queries that can't be answered
 * purely from already-fetched REST lists (e.g. notification join state).
 */

import { Router } from 'express';
import * as dashboardController from '../controllers/dashboardController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, allowRoles, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';
import { validateUUID } from '../middleware/validate';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// Every route names its rule (docs/ARCHITECTURE.md §70). The Dashboard is
// the office's (an instructor lands on My Schedule and never sees it):
// instructors get 403; viewer reads the alerts but changes nothing.
const officeRead = allowRoles(...NOT_INSTRUCTOR);
const officeWrite = allowRoles(...OFFICE);

router.get('/dashboard/no-show-alerts', officeRead, dashboardController.getNoShowAlerts);

router.get('/dashboard/license-expiry-alerts', officeRead, dashboardController.getLicenseExpiryAlerts);

router.post(
  '/dashboard/alerts/:notificationId/dismiss',
  validateUUID('notificationId'),
  officeWrite,
  dashboardController.dismissAlert
);

router.get('/dashboard/review-queue', officeRead, dashboardController.getReviewQueue);

router.post(
  '/dashboard/review-queue/:date/complete-all',
  officeWrite,
  dashboardController.completeAllInDay
);

// Owner/admin/staff only - an instructor's own Dashboard/My Today shell
// has no getting-started checklist, so this never needs to be reachable
// by that role.
router.get(
  '/dashboard/getting-started-counts',
  requireRole('owner', 'admin', 'staff'),
  dashboardController.getGettingStartedCounts
);

export default router;
