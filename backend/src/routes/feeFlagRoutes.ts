/**
 * Fee Flag Routes
 */

import { Router } from 'express';
import * as feeFlagController from '../controllers/feeFlagController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { validateUUID } from '../middleware/validate';
import { requireRole, allowRoles, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// Fee amounts are money, and fee records are changed only by the office:
// instructors get 403 on a student's fee flags and on every fee write
// (docs/ARCHITECTURE.md §69). Viewer is read-only, so fee writes are the
// office's alone (§70). Owner/admin/staff unchanged.
const notInstructor = requireRole(...NOT_INSTRUCTOR);
const officeWrite = requireRole(...OFFICE);

router.get(
  '/students/:studentId/fee-flags',
  validateUUID('studentId'),
  notInstructor,
  feeFlagController.getOutstandingFlagsForStudent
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

router.post(
  '/fee-flags/:id/waive',
  validateUUID('id'),
  officeWrite,
  feeFlagController.waiveFeeFlag
);

router.post(
  '/fee-flags/:id/record-payment',
  validateUUID('id'),
  officeWrite,
  feeFlagController.recordPaymentForFeeFlag
);

router.post(
  '/students/:studentId/fee-flags/mark-paid',
  validateUUID('studentId'),
  officeWrite,
  feeFlagController.markStudentFeesPaid
);

export default router;
