/**
 * Approval Controller (docs/ARCHITECTURE.md §73)
 *
 * Request -> approve for refunds, voids, payment corrections, credit
 * refunds, write-offs, fee waivers and DMV certificates. Every role rule
 * beyond "the office" lives in approvalService (who may approve which type,
 * the staff certificate setting, the instructor-payee waiver rule), so it
 * is the same for a request, an approval and a direct action.
 */

import { Request, Response } from 'express';
import { asyncHandler, AppError } from '../middleware/errorHandler';
import { getTenantId } from '../middleware/tenantContext';
import * as approvalService from '../services/approvalService';
import { UserRole } from '../types';

/** The signed-in caller, as the approval service needs them. */
export function actorFrom(req: Request): approvalService.Actor {
  const userId = req.user?.userId;
  const role = req.user?.role as UserRole | undefined;
  if (!userId || !role) {
    throw new AppError('User context required', 401);
  }
  return { userId, role };
}

const VIEWS: approvalService.ApprovalListView[] = ['waiting', 'mine', 'decided'];

/**
 * @route   GET /api/v1/approvals?view=waiting|mine|decided&requestType=
 * @desc    waiting: what the caller may decide; mine: the caller's own
 *          requests; decided: recent decisions (owner/admin; staff get
 *          their own)
 * @access  owner/admin/staff
 */
export const listApprovals = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const view = (typeof req.query.view === 'string' ? req.query.view : 'waiting') as approvalService.ApprovalListView;
  if (!VIEWS.includes(view)) {
    throw new AppError(`view must be one of: ${VIEWS.join(', ')}`, 400);
  }
  const requestType = typeof req.query.requestType === 'string' && req.query.requestType ? req.query.requestType : null;
  const items = await approvalService.listRequests(tenantId, actorFrom(req), view, { requestType });
  res.json({ success: true, data: items });
});

/**
 * @route   GET /api/v1/approvals/summary
 * @desc    Counts for the sidebar badge
 * @access  owner/admin/staff
 */
export const getApprovalSummary = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const summary = await approvalService.getSummary(tenantId, actorFrom(req));
  res.json({ success: true, data: summary });
});

/**
 * @route   GET /api/v1/approvals/:id
 * @desc    One request (staff: their own, or a certificate they may decide)
 * @access  owner/admin/staff
 */
export const getApproval = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const item = await approvalService.getRequest(tenantId, actorFrom(req), req.params.id);
  res.json({ success: true, data: item });
});

/**
 * @route   POST /api/v1/approvals
 * @body    { requestType, subjectId, amount?, reasonCode?, note?, details? }
 * @desc    Ask for an action. Nothing changes until it is approved.
 * @access  owner/admin/staff
 */
export const createApproval = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const body = req.body ?? {};
  const request = await approvalService.createRequest(tenantId, actorFrom(req), {
    requestType: body.requestType,
    subjectId: body.subjectId,
    amount: body.amount ?? null,
    reasonCode: body.reasonCode ?? null,
    note: body.note ?? null,
    details: body.details && typeof body.details === 'object' ? body.details : {},
  });
  res.status(201).json({ success: true, data: request, message: 'Sent for approval' });
});

/**
 * @route   POST /api/v1/approvals/:id/approve
 * @body    { confirmSnapshotHash? } - after a 409 RECORD_CHANGED, the
 *          currentHash the approver reviewed
 * @desc    Approve and carry out the action, as the record stands now
 * @access  owner/admin (staff: a prepared certificate, when the school allows)
 */
export const approveApproval = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const confirmSnapshotHash =
    typeof req.body?.confirmSnapshotHash === 'string' ? req.body.confirmSnapshotHash : null;
  const { request, response } = await approvalService.approveRequest(tenantId, actorFrom(req), req.params.id, {
    confirmSnapshotHash,
  });
  res.json({ success: true, data: { request, result: response }, message: 'Approved' });
});

/**
 * @route   POST /api/v1/approvals/:id/decline
 * @body    { reason } - required
 * @desc    Decline; nothing changes but the request
 * @access  owner/admin (staff: a prepared certificate, when the school allows)
 */
export const declineApproval = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const request = await approvalService.declineRequest(tenantId, actorFrom(req), req.params.id, req.body?.reason);
  res.json({ success: true, data: request, message: 'Declined' });
});
