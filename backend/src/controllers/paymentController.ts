/**
 * Payment Controller
 * HTTP handlers for payment-related endpoints
 */

import { Request, Response } from 'express';
import { asyncHandler, AppError } from '../middleware/errorHandler';
import * as paymentService from '../services/paymentService';
import * as paymentReportingService from '../services/paymentReportingService';
import * as paymentsPageService from '../services/paymentsPageService';
import * as adjustmentService from '../services/adjustmentService';
import * as approvalService from '../services/approvalService';
import { actorFrom } from './approvalController';
import { getTenantId } from '../middleware/tenantContext';
import { isValidUUID } from '../middleware/validate';
import { csvCell } from '../utils/csvFormatting';
import { FEE_KIND_LABEL } from '../utils/feeKind';

/**
 * @route   GET /api/v1/payments
 * @desc    Get all payments for current tenant (paginated)
 * @access  Private
 */
export const getAllPayments = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 50;

  const result = await paymentService.getAllPayments(tenantId, page, limit);

  res.json({
    success: true,
    data: result.payments,
    pagination: {
      page: result.page,
      limit,
      total: result.total,
      totalPages: result.totalPages,
    },
  });
});

/**
 * @route   GET /api/v1/payments/:id
 * @desc    Get payment by ID
 * @access  Private
 */
export const getPayment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const payment = await paymentService.getPaymentById(id, tenantId);

  if (!payment) {
    res.status(404).json({
      success: false,
      error: 'Payment not found',
    });
    return;
  }

  res.json({
    success: true,
    data: payment,
  });
});

/**
 * @route   POST /api/v1/payments
 * @desc    Create new payment
 * @access  Private
 */
export const createPayment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;

  const payment = await paymentService.createPayment(tenantId, req.body, userId);

  res.status(201).json({
    success: true,
    data: payment,
    message: 'Payment created successfully',
  });
});

/**
 * @route   PUT /api/v1/payments/:id
 * @desc    Update payment
 * @access  Private
 */
export const updatePayment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  const payment = await paymentService.updatePayment(id, tenantId, req.body, userId);

  res.json({
    success: true,
    data: payment,
    message: 'Payment updated successfully',
  });
});

/**
 * @route   DELETE /api/v1/payments/:id
 * @desc    Delete payment
 * @access  Private
 */
export const deletePayment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  await paymentService.deletePayment(id, tenantId);

  res.json({
    success: true,
    message: 'Payment deleted successfully',
  });
});

/**
 * @route   GET /api/v1/payments/student/:studentId
 * @desc    Get payments by student
 * @access  Private
 */
/**
 * @route   GET /api/v1/payments/student/:studentId/quick-amounts
 * @desc    Powers the Record Payment form's quick-amount chips
 *          (payment-form-v2) - next lesson, booked/completed lessons not
 *          yet covered, remaining course balance, all net of credit
 *          already on account.
 * @access  Private
 */
export const getPaymentQuickAmounts = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { studentId } = req.params;

  const quickAmounts = await paymentService.getPaymentQuickAmounts(tenantId, studentId);

  res.json({
    success: true,
    data: quickAmounts,
  });
});

/**
 * @route   GET /api/v1/payments/student/:studentId/duplicate-check?amount=&paymentMethod=
 * @desc    Powers the Record Payment form's gentle duplicate-payment
 *          warning (payment-form-v2) - never blocking, just a nudge.
 * @access  Private
 */
export const checkDuplicatePayment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { studentId } = req.params;
  const amount = Number(req.query.amount);
  const paymentMethod = req.query.paymentMethod as string | undefined;

  if (req.query.amount === undefined || Number.isNaN(amount) || amount <= 0 || !paymentMethod) {
    throw new AppError('amount and paymentMethod query parameters are both required', 400);
  }

  const result = await paymentService.checkDuplicatePayment(tenantId, studentId, amount, paymentMethod);

  res.json({
    success: true,
    data: result,
  });
});

export const getPaymentsByStudent = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { studentId } = req.params;

  const payments = await paymentService.getPaymentsByStudent(tenantId, studentId);

  // Payments-adjustments: attach each payment's own adjustments (empty
  // array for an unadjusted payment - renders exactly as it did before
  // this phase) plus the derived display status and net paid, so the
  // history modal never needs a second round trip per payment.
  const adjustmentsByPayment = await adjustmentService.getAdjustmentsForPayments(
    payments.map((p) => p.id),
    tenantId
  );
  // Running balance after each payment/adjustment event (payments-list-
  // and-history-ux, item 9) - computed server-side in one chronological
  // pass so it always agrees with the Payments page table's own Balance
  // column.
  const runningBalanceByEventId = await paymentReportingService.getPaymentHistoryRunningBalance(
    tenantId,
    studentId
  );
  const paymentsWithAdjustments = payments.map((payment) => {
    const adjustments = adjustmentsByPayment.get(payment.id) ?? [];
    const adjustmentsWithBalance = adjustments.map((adjustment) => ({
      ...adjustment,
      balanceAfter: runningBalanceByEventId.get(adjustment.id)?.balanceAfter ?? null,
    }));
    return {
      ...payment,
      adjustments: adjustmentsWithBalance,
      netPaid: adjustmentService.computeNetPaid(Number(payment.amount), adjustments, payment.status),
      displayStatus: adjustmentService.derivePaymentAdjustmentStatus(Number(payment.amount), adjustments, payment.status),
      balanceAfter: runningBalanceByEventId.get(payment.id)?.balanceAfter ?? null,
    };
  });

  res.json({
    success: true,
    data: paymentsWithAdjustments,
    count: paymentsWithAdjustments.length,
  });
});

/**
 * @route   GET /api/v1/payments/status/:status
 * @desc    Get payments by status
 * @access  Private
 */
export const getPaymentsByStatus = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { status } = req.params;

  const payments = await paymentService.getPaymentsByStatus(
    tenantId,
    status as 'pending' | 'completed' | 'failed' | 'refunded'
  );

  res.json({
    success: true,
    data: payments,
    count: payments.length,
  });
});

/**
 * @route   GET /api/v1/payments/method/:paymentMethod
 * @desc    Get payments by payment method
 * @access  Private
 */
export const getPaymentsByPaymentMethod = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { paymentMethod } = req.params;

  const payments = await paymentService.getPaymentsByPaymentMethod(tenantId, paymentMethod);

  res.json({
    success: true,
    data: payments,
    count: payments.length,
  });
});

/**
 * @route   POST /api/v1/payments/:id/received
 * @desc    Mark payment as received
 * @access  Private
 */
export const markPaymentAsReceived = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const { bsvTransactionId } = req.body;

  const payment = await paymentService.markPaymentAsReceived(
    id,
    tenantId,
    bsvTransactionId,
    req.user?.userId
  );

  res.json({
    success: true,
    data: payment,
    message: 'Payment marked as received',
  });
});

/**
 * @route   POST /api/v1/payments/:id/adjustments
 * @desc    Create a refund or void adjustment against a payment
 *          (payments-adjustments - replaces the old in-place refund flip
 *          and the hard delete). owner/admin only - enforced by
 *          requireRole at the route layer, same as every other
 *          payments-adjustments write endpoint.
 * @access  Private (owner/admin)
 */
export const createPaymentAdjustment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const { adjustmentType, amount, reasonCode, note, refundMethod } = req.body;

  if (adjustmentType !== 'refund' && adjustmentType !== 'void') {
    throw new AppError('adjustmentType must be "refund" or "void"', 400);
  }

  // Owner/admin acting directly: the same change as before, logged as both
  // requester and approver (§73).
  const adjustment = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: adjustmentType === 'void' ? 'payment_void' : 'payment_refund',
    subjectId: id,
    amount,
    reasonCode,
    note,
    details: { refundMethod },
  });

  res.status(201).json({
    success: true,
    data: adjustment,
    message: adjustmentType === 'void' ? 'Payment voided successfully' : 'Refund recorded successfully',
  });
});

/**
 * @route   POST /api/v1/payments/:id/refund
 * @desc    Legacy refund route - kept for backward compatibility, but now
 *          creates an append-only adjustment (via the same
 *          adjustmentService.createAdjustment as the real endpoint above)
 *          instead of flipping payments.status in place. Requires the
 *          same body shape (amount, reasonCode, note) - there is no
 *          longer an id-only refund, since an amount and a reason are
 *          both required by the new model.
 * @access  Private (owner/admin)
 */
export const refundPayment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const { amount, reasonCode, note, refundMethod } = req.body;

  const adjustment = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: 'payment_refund',
    subjectId: id,
    amount,
    reasonCode,
    note,
    details: { refundMethod },
  });

  res.json({
    success: true,
    data: adjustment,
    message: 'Refund recorded successfully',
  });
});

/**
 * @route   POST /api/v1/payments/:id/correct
 * @body    { amount, date, paymentMethod, referenceNumber?, note }
 * @desc    Correct a payment (§73): voids the original ("entered in error")
 *          and records a new confirmed payment with the corrected details,
 *          linked back to it. Never edits the original. Staff ask for this
 *          through POST /approvals (payment_correction).
 * @access  owner/admin
 */
export const correctPayment = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const { amount, date, paymentMethod, referenceNumber, note } = req.body ?? {};

  const result = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: 'payment_correction',
    subjectId: id,
    note,
    details: { amount, date, paymentMethod, referenceNumber: referenceNumber ?? null },
  });

  res.status(201).json({
    success: true,
    data: result,
    message: 'Payment corrected',
  });
});

/**
 * The period a reporting request asked for. validateDateRangeOrAllQuery has
 * already run, so it is exactly all=true or a valid start/end pair.
 */
const reportingPeriod = (req: Request): paymentReportingService.ReportingPeriod =>
  req.query.all === 'true'
    ? { start: null, end: null }
    : { start: req.query.start as string, end: req.query.end as string };

/**
 * @route   GET /api/v1/payments/period-summary?start=&end= (or ?all=true)
 * @desc    Collected/Refunded/Net/Outstanding/Paid-not-yet-scheduled for a
 *          date range, or for all time (start and end are then null), plus a
 *          collected-by-method breakdown. Validated by
 *          validateDateRangeOrAllQuery at the route layer.
 * @access  Private (owner/admin/staff)
 */
export const getPeriodSummary = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { start, end } = reportingPeriod(req);

  const summary = await paymentReportingService.getPaymentPeriodSummary(tenantId, start, end);

  res.json({
    success: true,
    data: summary,
  });
});

const paging = (req: Request) => ({ page: Number(req.query.page ?? 1), limit: Number(req.query.limit ?? 50) });
const typed = <T extends string>(req: Request, field: string) => (req.query[field] as T | undefined) || undefined;

/**
 * @route   GET /api/v1/payments/lines?start=&end= (or ?all=true)
 * @desc    Payments, refunds and voids by day, newest first (§136).
 * @access  Private (owner/admin/staff)
 */
export const getPaymentLines = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit } = paging(req);
  const { lines, total, totalPages } = await paymentsPageService.getPaymentLines(getTenantId(req), {
    period: reportingPeriod(req), search: typed(req, 'search'), method: typed(req, 'method'), page, limit,
  });
  res.json({ success: true, data: lines, pagination: { page, limit, total, totalPages } });
});

/**
 * @route   GET /api/v1/payments/students
 * @desc    Students with what they owe or paid ahead, and how many there are of each (§136).
 * @access  Private (owner/admin/staff)
 */
export const getStudentsMoney = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit } = paging(req);
  const { rows, counts, total, totalPages } = await paymentsPageService.getStudentsMoney(getTenantId(req), {
    show: typed(req, 'show'), search: typed(req, 'search'), status: typed(req, 'status'), sort: typed(req, 'sort'), page, limit,
  });
  res.json({ success: true, data: rows, counts, pagination: { page, limit, total, totalPages } });
});

/**
 * @route   GET /api/v1/payments/not-started
 * @desc    Balances of programs without a taught lesson (§136).
 * @access  Private (owner/admin/staff)
 */
export const getNotStartedYet = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await paymentsPageService.getNotStartedYet(getTenantId(req)) });
});

/**
 * @route   GET /api/v1/payments/unpaid-fees
 * @desc    Every unpaid fee, with who it is owed to (§136).
 * @access  Private (owner/admin/staff)
 */
export const getUnpaidFees = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await paymentsPageService.getUnpaidFees(getTenantId(req)) });
});

/**
 * @route   GET /api/v1/payments/by-instructor?start=&end= (or ?all=true)
 * @desc    Lessons taught, hours and lesson value for each instructor (§136).
 * @access  Private (owner/admin)
 */
export const getLessonValueByInstructor = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await paymentsPageService.getLessonValueByInstructor(getTenantId(req), reportingPeriod(req)) });
});

/**
 * @route   GET /api/v1/payments/:id/details
 * @desc    One payment, its refunds and voids, and who recorded what when (§136).
 * @access  Private (owner/admin/staff)
 */
export const getPaymentDetails = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const [payment, facts] = await Promise.all([paymentService.getPaymentById(id, tenantId), paymentsPageService.getPaymentFacts(tenantId, id)]);
  if (!payment || !facts) throw new AppError('Payment not found', 404);
  const adjustments = await adjustmentService.getAdjustmentsForPayment(id, tenantId);
  const { adjustmentTimes, ...about } = facts;
  res.json({
    success: true,
    data: {
      ...payment,
      ...about,
      adjustments: adjustments.map((a) => ({ ...a, createdAtTimeLocal: adjustmentTimes[a.id] })),
      netPaid: adjustmentService.computeNetPaid(Number(payment.amount), adjustments, payment.status),
      displayStatus: adjustmentService.derivePaymentAdjustmentStatus(Number(payment.amount), adjustments, payment.status),
    },
  });
});

/**
 * @route   GET /api/v1/payments/who-owes-you
 * @desc    Enrollments with a positive outstanding balance, aged by the
 *          oldest completed (already-happened) lesson, each with its last
 *          payment date/amount.
 * @access  Private (owner/admin/staff)
 */
export const getWhoOwesYou = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const rows = await paymentReportingService.getWhoOwesYou(tenantId);

  res.json({
    success: true,
    data: rows,
  });
});

/**
 * @route   GET /api/v1/payments/credits-to-refund[?studentId=]
 * @desc    Students holding credit (> $0, any status), each enrollment's
 *          credit and the payments it can be refunded from. With
 *          studentId, just that student (the Refund credit dialog).
 * @access  Private (owner/admin/staff)
 */
export const getCreditsToRefund = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const studentId = req.query.studentId;
  if (studentId !== undefined && (typeof studentId !== 'string' || !isValidUUID(studentId))) {
    throw new AppError('Invalid UUID format for studentId', 400);
  }

  const rows = await paymentReportingService.getCreditsToRefund(tenantId, studentId as string | undefined);

  res.json({
    success: true,
    data: rows,
  });
});

/**
 * @route   GET /api/v1/payments/:id/receipt
 * @desc    Everything a printable receipt needs for one payment (receipt
 *          number, student, amount, method, what it applied to, and the
 *          enrollment's current running totals).
 * @access  Private (owner/admin/staff)
 */
export const getPaymentReceipt = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const receipt = await paymentReportingService.getPaymentReceiptData(tenantId, id);

  if (!receipt) {
    throw new AppError('Payment not found', 404);
  }

  res.json({
    success: true,
    data: receipt,
  });
});

/**
 * @route   GET /api/v1/payments/export?start=&end= (or ?all=true)
 * @desc    CSV export of payments within a date range, or of all time (date,
 *          student, amount, method, status, reference, receipt number).
 *          Validated by validateDateRangeOrAllQuery at the route layer.
 * @access  Private (owner/admin/staff)
 */
export const exportPaymentsCsv = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { start, end } = reportingPeriod(req);

  const rows = await paymentReportingService.getPaymentsForExport(tenantId, start, end);

  const header = ['Row Type', 'Date', 'Student', 'Amount', 'Method', 'Status', 'Reason', 'Reference', 'Receipt Number', 'For'];
  const lines = [
    header.join(','),
    ...rows.map((row) =>
      [
        row.rowType,
        row.date,
        csvCell(row.studentName),
        row.amount.toFixed(2),
        row.paymentMethod ?? '',
        row.status,
        row.reasonCode ?? '',
        csvCell(row.referenceNumber),
        row.receiptNumber,
        row.feeKind ? FEE_KIND_LABEL[row.feeKind] : '',
      ].join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  const periodName = start === null ? 'all-time' : `${start}-to-${end}`;
  res.setHeader('Content-Disposition', `attachment; filename="payments-${periodName}.csv"`);
  res.send(lines.join('\r\n'));
});
