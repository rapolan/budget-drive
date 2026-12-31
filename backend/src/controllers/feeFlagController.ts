/**
 * Fee Flag Controller
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { getTenantId } from '../middleware/tenantContext';
import { AppError } from '../middleware/errorHandler';
import * as feeFlagService from '../services/feeFlagService';
import * as approvalService from '../services/approvalService';
import { actorFrom } from './approvalController';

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
 * @route   GET /api/v1/students/:studentId/fee-flags/history
 * @desc    Every fee flag a student has had (all statuses), with who marked
 *          each one - the office's fee history on the student page (§72)
 * @access  owner/admin/staff/viewer
 */
export const getFeeHistoryForStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { studentId } = req.params;

  const flags = await feeFlagService.getFeeHistoryForStudent(tenantId, studentId);

  res.json({
    success: true,
    data: flags.map(feeFlagForOfficeView),
  });
});

/**
 * What the office sees of a fee flag in a list (§72): every status, the
 * amount as a number, and who marked it.
 */
export function feeFlagForOfficeView(flag: feeFlagService.FeeFlagWithContext) {
  return {
    ...flag,
    amount: Number(flag.amount),
  };
}

/**
 * What an instructor sees of a fee flag from their own lesson
 * (docs/ARCHITECTURE.md §71, §72): who, which lesson day, the fee's own
 * kind, amount and where it stands, and - once it is paid to them - how and
 * when. Never the flag's own text (after a drop it says why the student
 * left), the waive reason, who waived or marked it, the payment it
 * became, or any other money. Only flags owed to the instructor ever reach
 * this (getFeeFlagsForInstructor's instructorPayeeOnly). The student's
 * phone only while the fee is outstanding - the "Owed to you" list may
 * include students who aren't on the instructor's roster, and once the
 * fee is settled there's nothing left to chase.
 */
export function feeFlagForInstructorView(flag: feeFlagService.FeeFlagWithContext) {
  return {
    id: flag.id,
    studentId: flag.studentId,
    studentName: flag.studentName,
    studentPhone: flag.status === 'outstanding' ? (flag.studentPhone ?? null) : null,
    lessonId: flag.lessonId,
    lessonDate: flag.lessonDate,
    kind: flag.kind,
    // The kind again: a page that was open before `kind` came reads this name.
    reason: flag.kind,
    amount: Number(flag.amount),
    status: flag.status,
    waivedOn: flag.waivedOn,
    paidOn: flag.paidOn,
    paidMethod: flag.status === 'paid_to_instructor' ? flag.instructorPaidMethod : null,
  };
}

/**
 * @route   GET /api/v1/instructors/:instructorId/fee-flags
 * @desc    Fee flags sourced from an instructor's lessons - read-only, never totalled
 * @access  owner/admin/viewer: any instructor's, every field, every payee.
 *          An instructor: their own only (another instructor's id -> 403),
 *          only flags owed to them (never a school-payee flag), trimmed by
 *          feeFlagForInstructorView. Staff: 403 at the route (§71).
 */
export const getFeeFlagsForInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { instructorId } = req.params;
  const isInstructor = req.user?.role === 'instructor';

  if (isInstructor && req.user?.instructorId !== instructorId) {
    throw new AppError('You can only view fees from your own lessons', 403);
  }

  const flags = await feeFlagService.getFeeFlagsForInstructor(tenantId, instructorId, {
    instructorPayeeOnly: isInstructor,
  });

  res.json({
    success: true,
    data: isInstructor ? flags.map(feeFlagForInstructorView) : flags.map(feeFlagForOfficeView),
  });
});

/**
 * @route   GET /api/v1/instructors/:instructorId/fees-to-collect
 * @desc    What an instructor is asked to collect for a colleague, with their
 *          own lessons (§72). Read-only: a colleague's fee stays 403 on
 *          "Paid to me".
 * @access  instructor, their own id only (another instructor's -> 403)
 */
export const getFeesToCollect = asyncHandler(async (req: Request, res: Response) => {
  const { instructorId } = req.params;
  if (req.user?.instructorId !== instructorId) {
    throw new AppError('You can only view fees for your own lessons', 403);
  }

  res.json({
    success: true,
    data: await feeFlagService.getFeesToCollect(getTenantId(req), instructorId),
  });
});

/**
 * @route   POST /api/v1/fee-flags/:id/paid-to-me
 * @desc    The instructor marks their own outstanding fee "Paid to me" with
 *          a method and the date (§72). Logged. They can't undo it.
 * @access  instructor (own lesson, instructor-payee flag only - else 403)
 */
export const markPaidToMe = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const flag = await feeFlagService.markPaidToMe(
    id,
    tenantId,
    { userId: req.user?.userId, instructorId: req.user?.instructorId },
    { method: req.body?.method, paidOn: req.body?.paidOn }
  );

  res.json({
    success: true,
    data: {
      id: flag.id,
      status: flag.status,
      paidMethod: flag.instructorPaidMethod,
      paidOn: flag.instructorPaidOn,
    },
    message: 'Marked paid to you',
  });
});

/**
 * @route   POST /api/v1/fee-flags/:id/undo-paid-to-instructor
 * @desc    Owner/admin undo of a "paid to instructor" mark - back to
 *          outstanding (§72). Logged.
 * @access  owner/admin
 */
export const undoPaidToInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const flag = await feeFlagService.undoPaidToInstructor(id, tenantId, req.user?.userId);

  res.json({
    success: true,
    data: flag,
    message: 'Fee is outstanding again',
  });
});

/**
 * @route   POST /api/v1/fee-flags/:id/waive
 * @desc    Waive a fee flag, recording who and why
 * @access  Private
 */
export const waiveFeeFlag = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const { reason } = req.body;

  if (!reason || !String(reason).trim()) {
    throw new AppError('A reason is required to waive a fee flag', 400);
  }

  // Owner/admin acting directly (§73): logged as requester and approver.
  // Staff ask through POST /approvals (fee_waiver; school-payee fees only).
  const flag = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: 'fee_waiver',
    subjectId: id,
    note: String(reason),
  });

  res.json({
    success: true,
    data: flag,
    message: 'Fee flag waived',
  });
});

/**
 * @route   POST /api/v1/fee-flags/:id/record-payment
 * @desc    Convert a fee flag into a real payment record - school-payee only,
 *          with the body's `method` (one of Record Payment's six) and `paidOn`
 * @access  Private
 */
export const recordPaymentForFeeFlag = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const flag = await feeFlagService.recordPaymentForFeeFlag(id, tenantId, userId, {
    method: req.body?.method,
    paidOn: req.body?.paidOn,
  });

  res.json({
    success: true,
    data: flag,
    message: 'Payment recorded for fee flag',
  });
});

/**
 * @route   POST /api/v1/students/:studentId/fee-flags/mark-paid
 * @desc    Marks the chosen fees of a student paid, all or none: the body's
 *          `fees` is a list of `{ id, method, paidOn }` (§72). A school-payee
 *          fee becomes a payment, an instructor's is marked paid to them.
 *          Used by every "Mark paid" of the office.
 * @access  owner/admin/staff
 */
export const markStudentFeesPaid = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { studentId } = req.params;

  const flags = await feeFlagService.markStudentFeesPaid(tenantId, studentId, userId, {
    fees: req.body?.fees,
    method: req.body?.method,
    paidOn: req.body?.paidOn,
  });

  res.json({
    success: true,
    data: flags,
    message: flags.length > 0 ? `${flags.length} fee(s) marked paid` : 'No outstanding fees for this student',
  });
});
