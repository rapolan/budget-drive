/**
 * Fee Flag Routes
 */

import { Router } from 'express';
import * as feeFlagController from '../controllers/feeFlagController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { validateUUID } from '../middleware/validate';
import { requireRole, allowAnyRole, NOT_INSTRUCTOR, OFFICE } from '../middleware/requireRole';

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

router.get(
  '/instructors/:instructorId/fee-flags',
  validateUUID('instructorId'),
  // Every role, as before - owner/admin only in the follow-up PR (Step 1 of
  // fix/permissions-rest-of-api). Named so every route has a rule (§70).
  allowAnyRole(),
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
