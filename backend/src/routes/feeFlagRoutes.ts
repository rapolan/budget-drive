/**
 * Fee Flag Routes
 */

import { Router } from 'express';
import * as feeFlagController from '../controllers/feeFlagController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { validateUUID, validateOneOf, validateRequired } from '../middleware/validate';
import { requireRole, allowRoles, NOT_INSTRUCTOR, OFFICE, OWNER_ADMIN } from '../middleware/requireRole';
import { INSTRUCTOR_PAID_METHODS } from '../services/feeFlagService';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// Fee amounts are money, and fee records are changed only by the office:
// instructors get 403 on a student's fee flags and on every office fee
// write (docs/ARCHITECTURE.md §69). Viewer is read-only (§70). Since §72:
// waiving and undoing are owner/admin only (staff 403 - "request" comes in
// PR D); staff still take payments (record payment, Mark paid). The
// instructor's one write is "Paid to me" on their own flag.
const notInstructor = requireRole(...NOT_INSTRUCTOR);
const officeWrite = requireRole(...OFFICE);
const ownerAdmin = allowRoles(...OWNER_ADMIN);

router.get(
  '/students/:studentId/fee-flags',
  validateUUID('studentId'),
  notInstructor,
  feeFlagController.getOutstandingFlagsForStudent
);

// Every status, with who marked it - the student page's fee history (§72).
router.get(
  '/students/:studentId/fee-flags/history',
  validateUUID('studentId'),
  allowRoles(...NOT_INSTRUCTOR),
  feeFlagController.getFeeHistoryForStudent
);

// An instructor's fee flags (the admin Earnings page): owner/admin and
// viewer read any instructor's; an instructor reads only their own, trimmed
// (the controller refuses another instructor's id with 403); staff 403 -
// staff read fees per student above (docs/ARCHITECTURE.md §71).
router.get(
  '/instructors/:instructorId/fee-flags',
  validateUUID('instructorId'),
  allowRoles('owner', 'admin', 'viewer', 'instructor'),
  feeFlagController.getFeeFlagsForInstructor
);

// "Please collect $50 for ...": a colleague's fee, with the instructor's own
// lessons. Theirs only (the controller refuses another id with 403).
router.get(
  '/instructors/:instructorId/fees-to-collect',
  validateUUID('instructorId'),
  allowRoles('instructor'),
  feeFlagController.getFeesToCollect
);

router.post(
  '/fee-flags/:id/waive',
  validateUUID('id'),
  ownerAdmin,
  feeFlagController.waiveFeeFlag
);

router.post(
  '/fee-flags/:id/record-payment',
  validateUUID('id'),
  officeWrite,
  feeFlagController.recordPaymentForFeeFlag
);

// method + paidOn are needed only when a flag is owed to the instructor;
// the service asks for them then (400 without).
router.post(
  '/students/:studentId/fee-flags/mark-paid',
  validateUUID('studentId'),
  officeWrite,
  validateOneOf('method', INSTRUCTOR_PAID_METHODS, { required: false }),
  feeFlagController.markStudentFeesPaid
);

// The instructor's "Paid to me": own lesson's flag, owed to them, still
// outstanding (the service checks all three - 403/409).
router.post(
  '/fee-flags/:id/paid-to-me',
  validateUUID('id'),
  allowRoles('instructor'),
  validateRequired(['method', 'paidOn']),
  validateOneOf('method', INSTRUCTOR_PAID_METHODS),
  feeFlagController.markPaidToMe
);

router.post(
  '/fee-flags/:id/undo-paid-to-instructor',
  validateUUID('id'),
  ownerAdmin,
  feeFlagController.undoPaidToInstructor
);

export default router;
