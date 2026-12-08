/**
 * Fee Flag Controller
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { getTenantId } from '../middleware/tenantContext';
import { AppError } from '../middleware/errorHandler';
import * as feeFlagService from '../services/feeFlagService';

/**
 * @route   GET /api/v1/students/:studentId/fee-flags
 * @desc    A student's outstanding fee flags
 * @access  Private
 */
export const getOutstandingFlagsForStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { studentId } = req.params;

  const flags = await feeFlagService.getOutstandingFlagsForStudent(tenantId, studentId);

  res.json({
    success: true,
    data: flags,
  });
});

/**
 * What an instructor sees of a fee flag from their own lesson
 * (docs/ARCHITECTURE.md §71): who, which lesson day, the fee's own amount
 * and where it stands. Never the waive reason, who waived it, the payment
 * it became, or any other money.
 */
export function feeFlagForInstructorView(flag: feeFlagService.FeeFlagForInstructor) {
  return {
    id: flag.id,
    studentId: flag.studentId,
    studentName: flag.studentName,
    lessonId: flag.lessonId,
    lessonDate: flag.lessonDate,
    reason: flag.reason, // 'No-show' / 'Late cancellation' - the fee type, not a waive reason
    amount: Number(flag.amount),
    status: flag.status,
    waivedOn: flag.waivedOn,
    paidOn: flag.paidOn,
  };
}

/**
 * @route   GET /api/v1/instructors/:instructorId/fee-flags
 * @desc    Fee flags sourced from an instructor's lessons - read-only, never totalled
 * @access  owner/admin/viewer: any instructor's, every field. An instructor:
 *          their own only (another instructor's id -> 403), trimmed by
 *          feeFlagForInstructorView. Staff: 403 at the route (§71).
 */
export const getFeeFlagsForInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { instructorId } = req.params;
  const isInstructor = req.user?.role === 'instructor';

  if (isInstructor && req.user?.instructorId !== instructorId) {
    throw new AppError('You can only view fees from your own lessons', 403);
  }

  const flags = await feeFlagService.getFeeFlagsForInstructor(tenantId, instructorId);

  res.json({
    success: true,
    data: isInstructor ? flags.map(feeFlagForInstructorView) : flags,
  });
});

/**
 * @route   POST /api/v1/fee-flags/:id/waive
 * @desc    Waive a fee flag, recording who and why
 * @access  Private
 */
export const waiveFeeFlag = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;
  const { reason } = req.body;

  if (!reason || !String(reason).trim()) {
    throw new AppError('A reason is required to waive a fee flag', 400);
  }

  const flag = await feeFlagService.waiveFeeFlag(id, tenantId, userId, reason);

  res.json({
    success: true,
    data: flag,
    message: 'Fee flag waived',
  });
});

/**
 * @route   POST /api/v1/fee-flags/:id/record-payment
 * @desc    Convert a fee flag into a real payment record - school-payee only
 * @access  Private
 */
export const recordPaymentForFeeFlag = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const flag = await feeFlagService.recordPaymentForFeeFlag(id, tenantId, userId);

  res.json({
    success: true,
    data: flag,
    message: 'Payment recorded for fee flag',
  });
});

/**
 * @route   POST /api/v1/students/:studentId/fee-flags/mark-paid
 * @desc    One-click "Paid" for ALL of a student's outstanding fee flags at
 *          once - payee-aware per flag (a real payment record for a
 *          school-payee tenant, clear-only for instructor-payee), all in
 *          one transaction. Used by both the Students list's per-row fee
 *          action and the student detail page's actions area.
 * @access  Private
 */
export const markStudentFeesPaid = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { studentId } = req.params;

  const flags = await feeFlagService.markStudentFeesPaid(tenantId, studentId, userId);

  res.json({
    success: true,
    data: flags,
    message: flags.length > 0 ? `${flags.length} fee(s) marked paid` : 'No outstanding fees for this student',
  });
});
