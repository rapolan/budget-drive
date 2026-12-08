/**
 * Enrollment Routes
 * Flat /enrollments/:id/... - an enrollment id is already tenant-unique,
 * so actions on a specific enrollment don't need to be nested under a
 * student. Listing/creating enrollments FOR a student is nested under
 * /students/:id/enrollments instead (see studentRoutes.ts), matching the
 * existing /students/:id/guardians pattern.
 */

import { Router } from 'express';
import * as enrollmentController from '../controllers/enrollmentController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole, NOT_INSTRUCTOR } from '../middleware/requireRole';
import { validateUUID, validateRequired } from '../middleware/validate';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// Get a single enrollment with progress and payment summary
router.get(
  '/enrollments/:id',
  validateUUID('id'),
  enrollmentController.getEnrollment
);

// Update an enrollment's program fields. Instructors never change
// enrollment records (docs/ARCHITECTURE.md §69); everyone else unchanged.
router.patch(
  '/enrollments/:id',
  validateUUID('id'),
  requireRole(...NOT_INSTRUCTOR),
  enrollmentController.updateEnrollment
);

// Mark an enrollment's program complete
router.post(
  '/enrollments/:id/complete',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  enrollmentController.completeEnrollment
);

// Reverse an enrollment completion - requires a reason, owner/admin only.
// This is a guarded write (Item 4's reopen UI requires a confirm + reason),
// not a plain undo button.
router.post(
  '/enrollments/:id/reopen',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  validateRequired(['reason']),
  enrollmentController.reopenEnrollment
);

// Withdraw an active enrollment before completion - requires a reason,
// owner/admin only. Same guarded-write shape as reopen.
router.post(
  '/enrollments/:id/withdraw',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  validateRequired(['reason']),
  enrollmentController.withdrawEnrollment
);

// Generate a §340.27 training-received transcript - no age check, no
// role restriction beyond normal auth (any authenticated tenant user can
// pull a training record), available for any non-completed
// driver_training enrollment.
router.get(
  '/enrollments/:id/withdrawal-transcript',
  validateUUID('id'),
  enrollmentController.getWithdrawalTranscript
);

// Pre-submit, purely informational payment-status check
// (payment-reminder-only) - read-only, same no-extra-role-gate shape as
// withdrawal-transcript above (any authenticated tenant user; every
// booking entry point needs this, not just owner/admin). Never blocks a
// booking.
router.get(
  '/enrollments/:id/payment-status',
  validateUUID('id'),
  enrollmentController.getPaymentStatus
);

// Payment arrangement marker (payments-adjustments) - owner/admin only,
// same guarded-write shape as reopen/withdraw above. Informational only;
// no booking-rule behavior is wired to it in this change.
router.post(
  '/enrollments/:id/payment-arrangement',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  enrollmentController.setPaymentArrangement
);

router.delete(
  '/enrollments/:id/payment-arrangement',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  enrollmentController.clearPaymentArrangement
);

export default router;
