/**
 * Payment Routes
 * API routes for payment management
 */

import { Router } from 'express';
import * as paymentController from '../controllers/paymentController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { requireRole } from '../middleware/requireRole';
import {
  validateUUID,
  validateRequired,
  validateDateRangeOrAllQuery,
  validateOptionalOneOfQuery,
  validatePagingQuery,
  validatePaymentBody,
  validateSearchTextQuery,
} from '../middleware/validate';
import { PAYMENT_METHODS } from '../utils/paymentMethods';
import { MONEY_STATUSES, STUDENTS_SHOWN, STUDENTS_SORTED } from '../services/paymentsPageService';
import { ledger } from '../services/Ledger';

const router = Router();

// All payment routes require authentication and tenant context. This
// router is mounted at the generic API_PREFIX (not a /payments-scoped
// sub-path), so `requireRole` is applied per-route below rather than via
// router.use() - a router.use() gate here would incorrectly intercept
// every OTHER route mounted at the same generic prefix after this router
// (dashboard, calendar-feed, etc.), not just this file's own /payments/*
// routes.
router.use(authenticate);
router.use(requireTenantContext);

// Financial data is admin/staff territory - instructors never see
// payments/balances (that stays admin-only per the instructor-view design).
const paymentsOnly = requireRole('owner', 'admin', 'staff');

// Refund, void, and the arrangement marker are owner/admin ONLY (staff
// gets 403) - a stricter gate than paymentsOnly above, per the task's own
// explicit design decision. Checked server-side from the DB on every
// request (requireRole's own membership lookup, not the JWT claim), same
// as every other role check in this codebase.
const adjustmentsOnly = requireRole('owner', 'admin');

// PaymentModal offers BSV and MNEE only while the ledger is on.
const bsvOn = () => ledger.enabled;

// Period summary (collected/refunded/net/outstanding/paid-not-yet-
// scheduled, collected-by-method) for ?start=&end= or ?all=true -
// payments-phase1 (must be before /:id)
router.get(
  '/payments/period-summary',
  paymentsOnly,
  validateDateRangeOrAllQuery('start', 'end'),
  paymentController.getPeriodSummary
);

// "Who owes you" - payments-phase1 (must be before /:id)
router.get(
  '/payments/who-owes-you',
  paymentsOnly,
  paymentController.getWhoOwesYou
);

// The Payments page (§136), read-only; all before /:id. Payments, refunds and
// voids by day, for ?start=&end= or ?all=true.
router.get(
  '/payments/lines',
  paymentsOnly,
  validateDateRangeOrAllQuery('start', 'end'),
  validateSearchTextQuery('search', 100),
  validateOptionalOneOfQuery('method', PAYMENT_METHODS),
  validatePagingQuery(100),
  paymentController.getPaymentLines
);

router.get(
  '/payments/students',
  paymentsOnly,
  validateOptionalOneOfQuery('show', STUDENTS_SHOWN),
  validateOptionalOneOfQuery('status', MONEY_STATUSES),
  validateOptionalOneOfQuery('sort', STUDENTS_SORTED),
  validateSearchTextQuery('search', 100),
  validatePagingQuery(100),
  paymentController.getStudentsMoney
);

router.get('/payments/not-started', paymentsOnly, paymentController.getNotStartedYet);

router.get('/payments/unpaid-fees', paymentsOnly, paymentController.getUnpaidFees);

// What each instructor's lessons cost (§72): owner/admin only.
router.get(
  '/payments/by-instructor',
  adjustmentsOnly,
  validateDateRangeOrAllQuery('start', 'end'),
  paymentController.getLessonValueByInstructor
);

// "Credits to refund" (§67, must be before /:id) - viewing is
// owner/admin/staff like Who owes you; the refund itself
// (POST /students/:id/refund-credit) is owner/admin only.
router.get(
  '/payments/credits-to-refund',
  paymentsOnly,
  paymentController.getCreditsToRefund
);

// CSV export for ?start=&end= or ?all=true - payments-phase1 (must be before /:id)
router.get(
  '/payments/export',
  paymentsOnly,
  validateDateRangeOrAllQuery('start', 'end'),
  paymentController.exportPaymentsCsv
);

// Get payments by status (must be before /:id)
router.get(
  '/payments/status/:status',
  paymentsOnly,
  paymentController.getPaymentsByStatus
);

// Get payments by payment method (must be before /:id)
router.get(
  '/payments/method/:paymentMethod',
  paymentsOnly,
  paymentController.getPaymentsByPaymentMethod
);

// Record Payment form's quick-amount chips (payment-form-v2) - must be
// before both /payments/student/:studentId (below) and /payments/:id.
router.get(
  '/payments/student/:studentId/quick-amounts',
  validateUUID('studentId'),
  paymentsOnly,
  paymentController.getPaymentQuickAmounts
);

// Record Payment form's duplicate-payment warning (payment-form-v2) -
// must be before both /payments/student/:studentId (below) and
// /payments/:id.
router.get(
  '/payments/student/:studentId/duplicate-check',
  validateUUID('studentId'),
  paymentsOnly,
  paymentController.checkDuplicatePayment
);

// Get payments by student (must be before /:id)
router.get(
  '/payments/student/:studentId',
  validateUUID('studentId'),
  paymentsOnly,
  paymentController.getPaymentsByStudent
);

// Get all payments (paginated)
router.get(
  '/payments',
  paymentsOnly,
  paymentController.getAllPayments
);

// Create new payment
router.post(
  '/payments',
  paymentsOnly,
  validateRequired(['studentId', 'amount']),
  validatePaymentBody({ isNew: true, bsvOn }),
  paymentController.createPayment
);

// Mark payment as received
router.post(
  '/payments/:id/received',
  validateUUID('id'),
  paymentsOnly,
  paymentController.markPaymentAsReceived
);

// Create a refund or void adjustment (payments-adjustments) - the real
// endpoint the task names. owner/admin only.
router.post(
  '/payments/:id/adjustments',
  validateUUID('id'),
  adjustmentsOnly,
  validateRequired(['adjustmentType', 'reasonCode']),
  paymentController.createPaymentAdjustment
);

// Legacy refund route - now creates an adjustment instead of flipping
// status (see paymentController.refundPayment's own doc comment).
// owner/admin only, same as the real endpoint above.
router.post(
  '/payments/:id/refund',
  validateUUID('id'),
  adjustmentsOnly,
  validateRequired(['reasonCode']),
  paymentController.refundPayment
);

// Correct a payment (§73): void + a new linked payment, never an edit.
// owner/admin; staff request it through POST /approvals.
router.post(
  '/payments/:id/correct',
  validateUUID('id'),
  adjustmentsOnly,
  validateRequired(['amount', 'date', 'paymentMethod', 'note']),
  paymentController.correctPayment
);

// Printable receipt data - payments-phase1
router.get(
  '/payments/:id/receipt',
  validateUUID('id'),
  paymentsOnly,
  paymentController.getPaymentReceipt
);

// One payment with what is on record about it (§136)
router.get(
  '/payments/:id/details',
  validateUUID('id'),
  paymentsOnly,
  paymentController.getPaymentDetails
);

// Get payment by ID
router.get(
  '/payments/:id',
  validateUUID('id'),
  paymentsOnly,
  paymentController.getPayment
);

// Update payment - owner/admin only (docs/ARCHITECTURE.md §72); staff record
// new payments and mark them received, but don't edit them.
router.put(
  '/payments/:id',
  validateUUID('id'),
  adjustmentsOnly,
  validatePaymentBody({ isNew: false, bsvOn }),
  paymentController.updatePayment
);

// Delete payment - permanently removed (payments-adjustments). Always
// 409s pointing at Void; kept as a route (not removed outright) so an
// existing client hitting this URL gets a clear, actionable error instead
// of a generic 404. Owner/admin only (§72), like Void itself.
router.delete(
  '/payments/:id',
  validateUUID('id'),
  adjustmentsOnly,
  paymentController.deletePayment
);

export default router;
