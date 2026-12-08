/**
 * Fee Flag Routes
 */

import { Router } from 'express';
import * as feeFlagController from '../controllers/feeFlagController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { validateUUID } from '../middleware/validate';
import { requireRole, NOT_INSTRUCTOR } from '../middleware/requireRole';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

// Fee amounts are money, and fee records are changed only by the office:
// instructors get 403 on a student's fee flags and on every fee write
// (docs/ARCHITECTURE.md §69). Owner/admin/staff/viewer unchanged.
const notInstructor = requireRole(...NOT_INSTRUCTOR);

router.get(
  '/students/:studentId/fee-flags',
  validateUUID('studentId'),
  notInstructor,
  feeFlagController.getOutstandingFlagsForStudent
);

router.get(
  '/instructors/:instructorId/fee-flags',
  validateUUID('instructorId'),
  feeFlagController.getFeeFlagsForInstructor
);

router.post(
  '/fee-flags/:id/waive',
  validateUUID('id'),
  notInstructor,
  feeFlagController.waiveFeeFlag
);

router.post(
  '/fee-flags/:id/record-payment',
  validateUUID('id'),
  notInstructor,
  feeFlagController.recordPaymentForFeeFlag
);

router.post(
  '/students/:studentId/fee-flags/mark-paid',
  validateUUID('studentId'),
  notInstructor,
  feeFlagController.markStudentFeesPaid
);

export default router;
