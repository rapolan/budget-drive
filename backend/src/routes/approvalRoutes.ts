/**
 * Approval Routes (docs/ARCHITECTURE.md §73)
 *
 * The office only: instructors and viewers get 403 on every approval route.
 * Which office role may approve which request type is decided in
 * approvalService (owner/admin; staff only for a prepared certificate when
 * the school's "Staff can issue certificates" setting is on).
 */

import { Router } from 'express';
import * as approvalController from '../controllers/approvalController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { validateUUID, validateRequired } from '../middleware/validate';
import { allowRoles, OFFICE } from '../middleware/requireRole';

const router = Router();

router.use(authenticate);
router.use(requireTenantContext);

const office = allowRoles(...OFFICE);

router.get('/approvals', office, approvalController.listApprovals);
router.get('/approvals/summary', office, approvalController.getApprovalSummary);
router.get('/approvals/:id', validateUUID('id'), office, approvalController.getApproval);

router.post('/approvals', office, validateRequired(['requestType', 'subjectId']), approvalController.createApproval);
router.post('/approvals/:id/approve', validateUUID('id'), office, approvalController.approveApproval);
router.post(
  '/approvals/:id/decline',
  validateUUID('id'),
  office,
  validateRequired(['reason']),
  approvalController.declineApproval
);

export default router;
