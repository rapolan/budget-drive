import express from 'express';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole } from '../middleware/requireRole';
import { validateUUID } from '../middleware/validate';
import * as notificationQueueController from '../controllers/notificationQueueController';

const router = express.Router();

// All notification routes require authentication and tenant context.
// Role gates are applied PER ROUTE, never via router.use(requireRole(...)):
// see docs/ARCHITECTURE.md section 28 for why a router-wide gate can leak
// onto other routers mounted at the same prefix. requireRole re-reads the
// caller's membership from the database on every request.
router.use(authenticate);
router.use(requireTenantContext);

// Notification History page (owner/admin/staff - matches its nav/route gate).
const notificationStaff = requireRole('owner', 'admin', 'staff');
// Retry and test-send act on a single row / send to an arbitrary address.
const notificationAdmins = requireRole('owner', 'admin');

/**
 * GET /api/notifications/queue
 * Get pending/sent/failed notifications
 */
router.get('/queue', notificationStaff, notificationQueueController.getQueue);

/**
 * GET /api/notifications/history
 * Get notification history with stats
 */
router.get('/history', notificationStaff, notificationQueueController.getHistory);

/**
 * POST /api/notifications/process
 * Manually trigger the notification processor for the caller's own school
 * (staff need this for the Notification History page's Process Queue button)
 */
router.post('/process', notificationStaff, notificationQueueController.processQueue);

/**
 * POST /api/notifications/:id/retry
 * Retry a notification belonging to the caller's own school
 */
router.post(
  '/:id/retry',
  notificationAdmins,
  validateUUID('id'),
  notificationQueueController.retryNotification
);

/**
 * POST /api/notifications/test
 * Create a test notification (for development/testing)
 */
router.post('/test', notificationAdmins, notificationQueueController.createTestNotification);

export default router;
