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
import { requireRole, allowRoles, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';
import { validateUUID, validateRequired, validateTrainingHours, validateOtherSchoolHours } from '../middleware/validate';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// Enrollment reads carry money (price, paid, balance). No instructor screen
// uses them - an instructor reads their own students' enrollments, money
// removed, via /students/:id/enrollments (§69) - so an instructor gets 403
// here before any query (docs/ARCHITECTURE.md §71). Viewer still reads them.
const enrollmentReaders = allowRoles(...NOT_INSTRUCTOR);

// Get a single enrollment with progress and payment summary
router.get(
  '/enrollments/:id',
  validateUUID('id'),
  enrollmentReaders,
  enrollmentController.getEnrollment
);

// Update an enrollment's program fields. Only the office: instructors
// (docs/ARCHITECTURE.md §69) and viewer (read-only, §70) get 403.
router.patch(
  '/enrollments/:id',
  validateUUID('id'),
  requireRole(...OFFICE),
  validateTrainingHours(), // section 91
  enrollmentController.updateEnrollment
);

// Mark an enrollment's program complete: the office (§135). A certificate is
// never part of this; who issues one is the school's setting (§73).
router.post(
  '/enrollments/:id/complete',
  validateUUID('id'),
  requireRole(...OFFICE),
  enrollmentController.completeEnrollment
);

// Make a completed or withdrawn enrollment active again - requires a reason, owner/admin only.
// This is a guarded write (Item 4's reopen UI requires a confirm + reason),
// not a plain undo button.
router.post(
  '/enrollments/:id/reopen',
  validateUUID('id'),
  requireRole('owner', 'admin'),
  validateRequired(['reason']),
  enrollmentController.reopenEnrollment
);

// Withdraw an active enrollment before completion - requires a reason. The
// office (§135); reopening it is owner/admin (above).
router.post(
  '/enrollments/:id/withdraw',
  validateUUID('id'),
  requireRole(...OFFICE),
  validateRequired(['reason']),
  enrollmentController.withdrawEnrollment
);

// Generate a §340.27 training-received transcript - no age check,
// available for any non-completed driver_training enrollment. A
// transcript is an official record the office issues: owner/admin/staff
// only; instructor and viewer get 403 (docs/ARCHITECTURE.md §71).
router.get(
  '/enrollments/:id/withdrawal-transcript',
  validateUUID('id'),
  allowRoles(...OFFICE),
  enrollmentController.getWithdrawalTranscript
);

// Pre-submit, purely informational payment-status check
// (payment-reminder-only) - read-only; every office booking entry point
// needs it, not just owner/admin. Never blocks a booking. Not an
// instructor screen: 403 for instructors (§71).
router.get(
  '/enrollments/:id/payment-status',
  validateUUID('id'),
  enrollmentReaders,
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

// Driving hours from another school (§123): the office adds them with the
// proof in hand, and marks a wrong entry removed. Never changed, never deleted.
router.post(
  '/enrollments/:id/other-school-hours',
  validateUUID('id'),
  requireRole(...OFFICE),
  validateOtherSchoolHours,
  enrollmentController.addOtherSchoolHours
);

router.post(
  '/enrollments/:id/other-school-hours/:entryId/remove',
  validateUUID('id'),
  requireRole(...OFFICE),
  validateUUID('entryId'),
  enrollmentController.removeOtherSchoolHours
);

export default router;
