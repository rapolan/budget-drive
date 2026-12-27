import React, { useState } from 'react';
import { useFormPart } from '@/hooks/useFormDialog';
import { useQuery } from '@tanstack/react-query';
import { X, DollarSign, Calendar, CreditCard, FileText, Mail, Phone, UserCircle, Wallet, AlertTriangle, Undo2, Handshake, Copy, Check, MessageSquareText, User } from 'lucide-react';
import { paymentsApi, studentsApi } from '@/api';
import type { Student, Payment } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { parseLocalDate, formatShortDate } from '@/utils/timeFormat';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { PaymentRowMenu } from './PaymentRowMenu';
import { RefundDialog } from './RefundDialog';
import { getPaymentMethodLabel as refundMethodLabel } from '@/utils/paymentMethods';
import { VoidDialog } from './VoidDialog';
import { CorrectionDialog } from './CorrectionDialog';
import { PaymentArrangementDialog } from './PaymentArrangementDialog';
import { ADJUSTMENT_REASON_LABELS } from '@/utils/adjustmentReasons';
import { getWriteOffReasonLabel, getWriteOffReversalReasonLabel } from '@/utils/closeOutReasons';
import { Button } from '@/components/common/Button';

interface PaymentHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: Student | null;
  // Opens the existing PaymentModal for this same student, pre-filled
  // from their current outstandingBalance (payments-actions, item 1) -
  // PaymentModal itself is unchanged, this just gives this read-only
  // modal a way to hand off to it. Omitted entirely in a context that has
  // no payment-recording ability of its own, rather than every caller
  // needing to pass a no-op.
  onRecordPayment?: () => void;
  // "A link to the student's record" (item 4) - Students.tsx owns the
  // actual record view (StudentModal); this modal only knows the
  // student's id, so the caller decides how "viewing the record" is
  // reached (Payments.tsx navigates to /students with a deep-link state).
  onViewStudentRecord?: (studentId: string) => void;
}

// "Applied To" (payments-phase1, item 7) shows the enrollment's PROGRAM
// only (driver_training/driver_education), via payment.programType - a
// plain additive JOIN column on the existing payments/enrollments query,
// cheap to derive. It deliberately never names a specific lesson: no
// reliable, cheap link from a payment to the lesson(s) it covered exists
// today (payments.related_lesson_ids/invoice_id are real columns but are
// never read or written anywhere in this codebase - see
// docs/ARCHITECTURE.md's payments-phase1 section). Guessing one via a
// heuristic (amount/date matching, FIFO against unpaid lessons) would read
// as fact on a record headed for the ledger - not done here.
export const PaymentHistoryModal: React.FC<PaymentHistoryModalProps> = ({
  isOpen,
  onClose,
  student,
  onRecordPayment,
  onViewStudentRecord,
}) => {
  const { user } = useAuth();
  const { tenant } = useTenant();
  // Refund/void are owner/admin only (payments-adjustments, explicit
  // design decision) - checked here only to decide whether to SHOW the
  // menu options at all; the backend re-checks independently on every
  // request (requireRole's own DB lookup), so this is a UX convenience,
  // never the actual security boundary.
  const canAdjust = user?.role === 'owner' || user?.role === 'admin';
  // §73: staff ASK for a refund, void or correction; an owner/admin approves.
  const requestOnly = user?.role === 'staff';
  const canOfferMoneyActions = canAdjust || requestOnly;
  const adjustMode = requestOnly ? 'request' : 'direct';
  const [correctingPayment, setCorrectingPayment] = useState<Payment | null>(null);

  const [refundingPayment, setRefundingPayment] = useState<Payment | null>(null);
  const [voidingPayment, setVoidingPayment] = useState<Payment | null>(null);
  const [arrangementOpen, setArrangementOpen] = useState(false);
  // "Copied" confirmation (items 11/12) - tracks WHICH thing was just
  // copied (reminder text vs. phone number) so each button's own
  // confirmation only shows next to the button that was actually
  // clicked, not both at once. Clears itself after a couple seconds so
  // a stale "Copied" doesn't linger if the modal stays open.
  const [justCopied, setJustCopied] = useState<'reminder' | 'phone' | null>(null);

  const copyToClipboard = async (text: string, which: 'reminder' | 'phone') => {
    try {
      await navigator.clipboard.writeText(text);
      setJustCopied(which);
      setTimeout(() => setJustCopied((current) => (current === which ? null : current)), 2000);
    } catch (err) {
      console.error('Failed to copy to clipboard:', err);
    }
  };

  // Fetch payment history for this student
  const { data: paymentsData, isLoading, error } = useQuery({
    queryKey: ['payments', 'student', student?.id],
    queryFn: () => paymentsApi.getByStudent(student!.id),
    enabled: !!student?.id && isOpen,
  });

  const payments = paymentsData?.data || [];

  // Write-offs (docs/ARCHITECTURE.md §67) - append-only entries beside the
  // payments; a reversal is its own row, never an edit of the original.
  const { data: writeOffsData } = useQuery({
    queryKey: ['students', student?.id, 'write-offs'],
    queryFn: () => studentsApi.getWriteOffs(student!.id),
    enabled: !!student?.id && isOpen,
  });
  const writeOffs = writeOffsData?.data ?? [];

  // Over a student's full record, Back and Escape close this first (§116).
  useFormPart({ dirty: false, onClose }, isOpen);

  if (!isOpen) return null;

  // Same paymentSummary the rest of the Payments page already reads -
  // one calculation (student.paymentSummary, combined BTW+DE server-side
  // by studentService's combinePaymentSummaries), not a second one
  // invented for this modal (payments-actions, item 2).
  const summary = student?.paymentSummary;
  const totalPaid = summary?.totalPaid ?? 0;
  const outstandingBalance = summary?.outstandingBalance ?? 0;
  const creditBalance = summary?.creditBalance ?? 0;
  // Written-off money was charged but will not be collected: it stays in
  // Total Due so Total Due = Paid + Written off + Outstanding.
  const writtenOff = summary?.writtenOff ?? 0;
  const totalDue = totalPaid + outstandingBalance + writtenOff;

  // Matches the real payment_method CHECK constraint
  // (backend/database/migrations/001_baseline.sql, widened additively by
  // 030_widen_payment_method_check.sql) - the values the Add Payment
  // modal's method chips actually persist.
  const getPaymentMethodLabel = (method: string) => {
    const labels: Record<string, string> = {
      cash: 'Cash',
      credit: 'Card',
      debit: 'Card (debit)',
      stripe_card: 'Card (Stripe)',
      check: 'Check',
      paypal: 'PayPal',
      venmo: 'Venmo',
      zelle: 'Zelle',
      bsv: 'BSV',
      mnee: 'MNEE',
    };
    return labels[method] || method;
  };

  const getPaymentTypeLabel = (type: string) => {
    const labels: Record<string, string> = {
      lesson_payment: 'Lesson Payment',
      package_payment: 'Package Payment',
      registration_fee: 'Registration Fee',
      exam_fee: 'Exam Fee',
      other: 'Other',
    };
    return labels[type] || type;
  };

  // Payments-adjustments: for a confirmed payment, the chip now shows the
  // DERIVED status (Paid/Partly refunded/Refunded/Voided) from
  // payment.displayStatus, not the raw payments.status column, which is
  // never flipped by a refund/void anymore. pending/failed payments have
  // no adjustments to derive from - they keep showing their own raw
  // status exactly as before.
  const getDisplayLabel = (payment: Payment): string => {
    if (payment.status === 'confirmed' && payment.displayStatus) {
      const labels: Record<string, string> = {
        paid: 'Paid',
        partly_refunded: 'Partly refunded',
        refunded: 'Refunded',
        voided: 'Voided',
      };
      return labels[payment.displayStatus] ?? payment.displayStatus;
    }
    return payment.status;
  };

  const getStatusBadge = (payment: Payment): string => {
    const label = payment.status === 'confirmed' ? payment.displayStatus ?? 'paid' : payment.status;
    switch (label) {
      case 'paid':
        return 'bg-status-success-bg text-status-success-text';
      case 'pending':
        return 'bg-status-warning-bg text-status-warning-text';
      case 'failed':
        return 'bg-status-danger-bg text-status-danger-text';
      case 'partly_refunded':
        return 'bg-status-warning-bg text-status-warning-text';
      case 'refunded':
        return 'bg-surface2 text-tx-primary';
      case 'voided':
        return 'bg-surface2 text-tx-muted line-through decoration-2';
      default:
        return 'bg-surface2 text-tx-primary';
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain">
      <div className="flex min-h-full items-center justify-center p-4">
        {/* Backdrop */}
        <div
          className="fixed inset-0 bg-black bg-opacity-50 transition-opacity"
          onClick={onClose}
        />

        {/* Modal - widened from max-w-4xl (payment-history-layout) so the
            merged 7-column table (Date/Type+Applied To/Method/Amount/
            Status/Details/Actions) fits without horizontal scrolling at
            typical desktop widths; max-w-6xl is comfortably under 1280px's
            viewport once the p-4 page padding and the modal's own px-6 are
            subtracted, and leaves headroom at 1440px too. */}
        <div className="relative w-full max-w-4xl lg:max-w-6xl rounded-lg bg-surface shadow-xl">
          {/* Header - below sm, the Set arrangement/Record payment actions
              wrap onto their own row instead of sharing one line with the
              title and getting clipped past the right edge
              (payment-history-layout review fix, checked at 360-390px).
              Close (X) always stays in the title row, at every width - it's
              the one piece of chrome a user always needs reachable without
              hunting through whichever action buttons happen to be
              present. */}
          <div className="flex flex-col gap-3 border-b border-edge px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="h-6 w-6 flex-shrink-0 text-primary" />
                  <h2 className="text-xl font-semibold text-tx-primary">Payment History</h2>
                  {/* "On a payment arrangement" badge (payments-adjustments) -
                      informational only, no booking-rule behavior reads this.
                      Clickable (owner/admin only) to open the arrangement
                      dialog and edit/clear it. */}
                  {student?.activeEnrollment?.paymentArrangementSetAt && (
                    canAdjust ? (
                      <button
                        type="button"
                        onClick={() => setArrangementOpen(true)}
                        className="inline-flex items-center gap-1 rounded-full border border-status-warning-border bg-status-warning-bg px-2.5 py-0.5 text-xs font-medium text-status-warning-text hover:brightness-95 transition-all"
                      >
                        <Handshake className="h-3 w-3" />
                        Payment arrangement
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-status-warning-border bg-status-warning-bg px-2.5 py-0.5 text-xs font-medium text-status-warning-text">
                        <Handshake className="h-3 w-3" />
                        Payment arrangement
                      </span>
                    )
                  )}
                </div>
                {student && (
                  <p className="mt-1 text-sm text-tx-secondary">{student.fullName}</p>
                )}
              </div>
              <button
                onClick={onClose}
                className="flex-shrink-0 rounded-lg p-1 text-tx-muted hover:bg-surface2 hover:text-tx-muted sm:hidden"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              {student?.activeEnrollment && canAdjust && !student.activeEnrollment.paymentArrangementSetAt && (
                <button
                  type="button"
                  onClick={() => setArrangementOpen(true)}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-edge-strong px-3 py-1.5 text-sm font-medium text-tx-secondary hover:bg-surface2 transition-all sm:justify-start"
                >
                  <Handshake className="h-4 w-4" />
                  Set arrangement
                </button>
              )}
              {student && onRecordPayment && (
                <Button
                  type="button"
                  onClick={onRecordPayment}
                  size="sm"
                  className="sm:justify-start"
                >
                  <DollarSign className="h-4 w-4" />
                  Record payment
                </Button>
              )}
              <button
                onClick={onClose}
                className="hidden flex-shrink-0 rounded-lg p-1 text-tx-muted hover:bg-surface2 hover:text-tx-muted sm:block"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="px-6 py-4">
            {/* Contact + record link (item 4) - same direct student.email/
                student.phone fields the rest of this page already renders
                (Payments.tsx's own table/card contact column), not the
                guardian-fallback helper Students.tsx uses elsewhere, to
                stay consistent with how this page already shows contact
                info everywhere else on it. */}
            {student && (
              <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                {student.email && (
                  <a href={`mailto:${student.email}`} className="flex items-center gap-1.5 text-tx-secondary hover:text-primary">
                    <Mail className="h-4 w-4 flex-shrink-0" />
                    {student.email}
                  </a>
                )}
                {student.phone && (
                  <>
                    <a href={`tel:${student.phone}`} className="flex items-center gap-1.5 text-tx-secondary hover:text-primary">
                      <Phone className="h-4 w-4 flex-shrink-0" />
                      {student.phone}
                    </a>
                    {/* "Copy phone" (item 12) - copies the raw stored
                        phone string verbatim, same value the tel: link
                        above dials. */}
                    <button
                      type="button"
                      onClick={() => copyToClipboard(student.phone!, 'phone')}
                      className="flex items-center gap-1.5 text-tx-secondary hover:text-primary"
                      aria-label="Copy phone number"
                      title="Copy phone number"
                    >
                      {justCopied === 'phone' ? (
                        <>
                          <Check className="h-4 w-4 flex-shrink-0 text-status-success-text" />
                          <span className="text-status-success-text">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 flex-shrink-0" />
                          Copy phone
                        </>
                      )}
                    </button>
                    {/* "Text link" (item 12) - an sms: link, same raw
                        phone string. No message body prefilled here (that's
                        what "Copy reminder" is for) - this is purely "open
                        my phone's messaging app to this number." */}
                    <a
                      href={`sms:${student.phone}`}
                      className="flex items-center gap-1.5 text-tx-secondary hover:text-primary"
                    >
                      <MessageSquareText className="h-4 w-4 flex-shrink-0" />
                      Text
                    </a>
                  </>
                )}
                {!student.email && !student.phone && (
                  <span className="text-tx-muted">No contact on file</span>
                )}
                {onViewStudentRecord && (
                  <button
                    type="button"
                    onClick={() => onViewStudentRecord(student.id)}
                    className="flex items-center gap-1.5 text-tx-secondary hover:text-primary"
                  >
                    <UserCircle className="h-4 w-4 flex-shrink-0" />
                    View student record
                  </button>
                )}
              </div>
            )}

            {/* "Copy reminder" (item 11) - only when there's an actual
                balance to remind about (balance > 0), per the task's own
                rule. Uses the student's FIRST name (falls back to the
                first word of fullName when firstName isn't on file - not
                every seeded/legacy student has it split out), the
                school's own businessName from tenant context (no extra
                fetch), and the student's current outstandingBalance only -
                no other personal data, matching the task's explicit
                "no other personal data" constraint. */}
            {student && outstandingBalance > 0 && (
              <div className="mb-4">
                <button
                  type="button"
                  onClick={() => {
                    const firstName = student.firstName || student.fullName.split(' ')[0];
                    const schoolName = tenant?.businessName || 'the school';
                    const message = `Hi ${firstName}, your balance with ${schoolName} is ${formatMoney(outstandingBalance)}. Let us know if you have any questions - thank you!`;
                    copyToClipboard(message, 'reminder');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge-strong px-3 py-1.5 text-sm font-medium text-tx-secondary hover:bg-surface2 transition-all"
                >
                  {justCopied === 'reminder' ? (
                    <>
                      <Check className="h-4 w-4 text-status-success-text" />
                      <span className="text-status-success-text">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Copy reminder
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Summary strip (item 2) - total due, total paid, outstanding
                balance, and "paid, not yet scheduled" (only when above
                zero, matching the per-student table/card treatment on the
                page itself) - all from student.paymentSummary, the one
                calculation the whole Payments page already shares. */}
            {student && (
              <div className={`mb-6 grid gap-4 ${creditBalance > 0 ? 'md:grid-cols-4' : 'md:grid-cols-3'}`}>
                <div className="rounded-lg bg-status-info-bg p-4">
                  <p className="text-sm font-medium text-tx-secondary">Total Due</p>
                  <p className="mt-1 text-2xl font-bold text-tx-primary">
                    {formatMoney(totalDue)}
                  </p>
                </div>
                <div className="rounded-lg bg-status-info-bg p-4">
                  <p className="text-sm font-medium text-tx-secondary">Total Paid</p>
                  <p className="mt-1 text-2xl font-bold text-status-success-text">
                    {formatMoney(totalPaid)}
                  </p>
                </div>
                <div className="rounded-lg bg-status-info-bg p-4">
                  <p className="text-sm font-medium text-tx-secondary">Outstanding</p>
                  <p className="mt-1 text-2xl font-bold text-status-danger-text">
                    {formatMoney(outstandingBalance)}
                  </p>
                </div>
                {creditBalance > 0 && (
                  <div className="rounded-lg bg-status-info-bg p-4">
                    <p className="text-sm font-medium text-tx-secondary flex items-center gap-1">
                      <Wallet className="h-3.5 w-3.5" />
                      Credit on account
                    </p>
                    <p className="mt-1 text-2xl font-bold text-status-info-text">
                      {formatMoney(creditBalance)}
                    </p>
                  </div>
                )}
              </div>
            )}

            {student && (
              <p className="mb-6 text-sm text-tx-secondary">
                {payments.length} {payments.length === 1 ? 'payment' : 'payments'} on file
              </p>
            )}

            {/* Loading State */}
            {isLoading && (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
              </div>
            )}

            {/* Error State */}
            {error && (
              <div className="rounded-md bg-status-danger-bg p-4">
                <p className="text-sm text-status-danger-text">
                  Failed to load payment history. Please try again.
                </p>
              </div>
            )}

            {/* Payment List */}
            {!isLoading && !error && (
              <>
                {payments.length === 0 ? (
                  <div className="rounded-lg border-2 border-dashed border-edge-strong py-12 text-center">
                    <DollarSign className="mx-auto h-12 w-12 text-tx-muted" />
                    <p className="mt-2 text-sm text-tx-secondary">No payments recorded yet</p>
                  </div>
                ) : (
                  <>
                    {/* Table - sm and up (payment-history-layout). Below
                        sm, 7 tight columns don't fit any reasonable phone
                        viewport, so a stacked card list renders instead
                        (below). PaymentRowMenu's own dropdown is portaled
                        to document.body (payment-history-layout review
                        fix), so it's no longer clipped by this table's
                        overflow-x-auto wrapper at any width. */}
                    <div className="hidden sm:block overflow-hidden rounded-lg border border-edge">
                      <div className="overflow-x-auto overscroll-x-contain">
                        <table className="min-w-full divide-y divide-edge">
                          <thead className="bg-surface2">
                            <tr>
                              <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Date
                              </th>
                              {/* Type + Applied To merged (payment-history-layout)
                                  - "Lesson Payment" with the program as a
                                  smaller second line, instead of two
                                  separate columns. Applied To stays
                                  program-level only, never a specific
                                  lesson - see this component's own doc
                                  comment above for why. */}
                              <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Type
                              </th>
                              <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Method
                              </th>
                              {/* "Recorded by" (item 10) - the staff user
                                  who recorded this payment, from the
                                  existing created_by column. */}
                              <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Recorded by
                              </th>
                              <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Amount
                              </th>
                              {/* Running balance (item 9) - the student's
                                  combined outstanding balance right AFTER
                                  this payment/adjustment, computed
                                  server-side in chronological order
                                  (paymentReportingService.
                                  getPaymentHistoryRunningBalance) so it
                                  always matches the Payments page table's
                                  own Balance column. */}
                              <th className="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Balance
                              </th>
                              <th className="px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Status
                              </th>
                              {/* Reference # + Notes merged into one
                                  "Details" column (payment-history-layout) -
                                  single truncated line, full text on
                                  hover/keyboard focus via title. */}
                              <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Details
                              </th>
                              {/* Sticky right (payment-history-layout) - the
                                  row menu (Print receipt/Refund/Void) used
                                  to scroll off the right edge of the modal
                                  with the rest of the table; pinning this
                                  column keeps it reachable without
                                  horizontal scrolling. bg-surface2 (matching
                                  thead's own background) keeps scrolled
                                  header content from showing through
                                  underneath it; the body cells below repeat
                                  that background against bg-surface/the
                                  hover and adjustment-row tints so the same
                                  thing holds for data rows. */}
                              <th className="sticky right-0 bg-surface2 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-tx-muted">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-edge bg-surface">
                            {payments.map((payment) => {
                              // Refund/void are only ever offered for a
                              // confirmed payment with something left to
                              // adjust (payments-adjustments: "only confirmed
                              // payments can be adjusted", enforced again
                              // server-side regardless of what's shown here).
                              const remaining = payment.netPaid ?? Number(payment.amount);
                              const canOfferAdjustment = canOfferMoneyActions && payment.status === 'confirmed' && remaining > 0;
                              const canOfferCorrection = canOfferAdjustment && (payment.adjustments?.length ?? 0) === 0;
                              const isVoided = payment.displayStatus === 'voided';
                              const details = [payment.referenceNumber, payment.notes].filter(Boolean).join(' - ');

                              return (
                                <React.Fragment key={payment.id}>
                                  <tr className="group hover:bg-surface2">
                                    <td className="whitespace-nowrap px-4 py-3">
                                      <div className="flex items-center gap-2 text-sm text-tx-primary">
                                        <Calendar className="h-4 w-4 text-tx-muted" />
                                        {parseLocalDate(String(payment.date)).toLocaleDateString()}
                                      </div>
                                    </td>
                                    <td className="whitespace-nowrap px-4 py-3">
                                      <div className="text-sm text-tx-primary">
                                        {getPaymentTypeLabel(payment.paymentType)}
                                      </div>
                                      {payment.programType && (
                                        <div className="text-xs text-tx-muted capitalize">
                                          {payment.programType.replace(/_/g, ' ')}
                                        </div>
                                      )}
                                    </td>
                                    <td className="whitespace-nowrap px-4 py-3">
                                      <div className="flex items-center gap-2 text-sm text-tx-primary">
                                        <CreditCard className="h-4 w-4 text-tx-muted" />
                                        {getPaymentMethodLabel(payment.paymentMethod)}
                                      </div>
                                    </td>
                                    <td className="whitespace-nowrap px-4 py-3">
                                      <div className="flex items-center gap-2 text-sm text-tx-muted">
                                        <User className="h-4 w-4 flex-shrink-0" />
                                        {payment.createdByName || '—'}
                                      </div>
                                    </td>
                                    <td className="whitespace-nowrap px-4 py-3 text-right">
                                      <div
                                        className={`text-sm font-semibold ${
                                          isVoided ? 'text-tx-muted line-through' : 'text-status-success-text'
                                        }`}
                                      >
                                        {formatMoney(Number(payment.amount))}
                                      </div>
                                    </td>
                                    <td className="whitespace-nowrap px-4 py-3 text-right">
                                      <div className="text-sm text-tx-primary">
                                        {payment.balanceAfter != null ? formatMoney(payment.balanceAfter) : '—'}
                                      </div>
                                    </td>
                                    <td className="whitespace-nowrap px-4 py-3 text-center">
                                      <span
                                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getStatusBadge(payment)}`}
                                      >
                                        {getDisplayLabel(payment)}
                                      </span>
                                    </td>
                                    <td className="px-4 py-3 max-w-[12rem]">
                                      {details ? (
                                        <div
                                          className="truncate text-sm text-tx-muted"
                                          title={details}
                                          tabIndex={0}
                                        >
                                          {details}
                                        </div>
                                      ) : (
                                        <div className="text-sm text-tx-muted">-</div>
                                      )}
                                    </td>
                                    <td className="sticky right-0 whitespace-nowrap bg-surface px-4 py-3 text-center group-hover:bg-surface2">
                                      <PaymentRowMenu
                                        onPrintReceipt={() =>
                                          window.open(`/payments/${payment.id}/receipt`, '_blank', 'noopener')
                                        }
                                        onRefund={canOfferAdjustment ? () => setRefundingPayment(payment) : undefined}
                                        onVoid={canOfferAdjustment ? () => setVoidingPayment(payment) : undefined}
                                        onCorrect={canOfferCorrection ? () => setCorrectingPayment(payment) : undefined}
                                        requestMode={requestOnly}
                                      />
                                    </td>
                                  </tr>
                                  {/* Adjustment lines (payments-adjustments) -
                                      indented under their payment, refunds in
                                      red with reason and who, voided amounts
                                      struck through. The sticky Actions column
                                      has no action here, but still needs its
                                      own sticky+bg cell so the column's
                                      background stays continuous down the
                                      table instead of showing a gap. */}
                                  {(payment.adjustments ?? []).map((adjustment) => (
                                    // The tint used to live on the <tr> itself
                                    // (bg-surface2/50) with the sticky cell
                                    // repeating the same translucent class on
                                    // top of it (payment-history-layout review
                                    // fix) - position: sticky needs its own
                                    // opaque-enough backdrop to stay readable
                                    // over scrolled content, so that cell was
                                    // PAINTING ITS OWN COPY of the tint
                                    // on top of the row's copy, stacking two
                                    // semi-transparent layers into a visibly
                                    // darker patch than the rest of the row's
                                    // single layer. Moving bg-surface2/50 onto
                                    // every <td> individually (sticky or not)
                                    // means each cell paints the exact same
                                    // one layer, so the sticky cell can no
                                    // longer visibly differ from its row.
                                    <tr key={adjustment.id}>
                                      <td colSpan={4} className="bg-surface2/50 px-4 py-2 pl-10">
                                        <div className="flex items-center gap-2 text-xs text-tx-muted">
                                          {adjustment.adjustmentType === 'void' ? (
                                            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 text-status-danger-text" />
                                          ) : (
                                            <Undo2 className="h-3.5 w-3.5 flex-shrink-0 text-status-danger-text" />
                                          )}
                                          <span>
                                            {adjustment.adjustmentType === 'void' ? 'Voided' : 'Refunded'} -{' '}
                                            {ADJUSTMENT_REASON_LABELS[adjustment.reasonCode]}
                                            {adjustment.adjustmentType === 'refund' ? ` (${refundMethodLabel(adjustment.refundMethod)})` : ''}
                                            {adjustment.createdByName ? ` by ${adjustment.createdByName}` : ''} on{' '}
                                            {parseLocalDate(adjustment.createdAtDateLocal).toLocaleDateString()}
                                          </span>
                                        </div>
                                      </td>
                                      <td className="whitespace-nowrap bg-surface2/50 px-4 py-2 text-right">
                                        <span className="text-xs font-semibold text-status-danger-text">
                                          -{formatMoney(adjustment.amount)}
                                        </span>
                                      </td>
                                      <td className="whitespace-nowrap bg-surface2/50 px-4 py-2 text-right">
                                        <span className="text-xs text-tx-muted">
                                          {adjustment.balanceAfter != null ? formatMoney(adjustment.balanceAfter) : '—'}
                                        </span>
                                      </td>
                                      <td colSpan={2} className="bg-surface2/50" />
                                      <td className="sticky right-0 bg-surface2/50" />
                                    </tr>
                                  ))}
                                </React.Fragment>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Stacked cards - below sm (payment-history-layout).
                        Status chip, amount, and the row menu are always
                        visible (no sticky-column mechanics needed at this
                        width since there's no horizontal scroll at all).
                        Adjustment lines stay indented under their card,
                        matching the table's own treatment. */}
                    <div className="sm:hidden space-y-3">
                      {payments.map((payment) => {
                        const remaining = payment.netPaid ?? Number(payment.amount);
                        const canOfferAdjustment = canOfferMoneyActions && payment.status === 'confirmed' && remaining > 0;
                        const canOfferCorrection = canOfferAdjustment && (payment.adjustments?.length ?? 0) === 0;
                        const isVoided = payment.displayStatus === 'voided';
                        const details = [payment.referenceNumber, payment.notes].filter(Boolean).join(' - ');

                        return (
                          <div key={payment.id} className="rounded-lg border border-edge bg-surface p-4">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 text-sm text-tx-primary">
                                <Calendar className="h-4 w-4 flex-shrink-0 text-tx-muted" />
                                {parseLocalDate(String(payment.date)).toLocaleDateString()}
                              </div>
                              <PaymentRowMenu
                                onPrintReceipt={() =>
                                  window.open(`/payments/${payment.id}/receipt`, '_blank', 'noopener')
                                }
                                onRefund={canOfferAdjustment ? () => setRefundingPayment(payment) : undefined}
                                onVoid={canOfferAdjustment ? () => setVoidingPayment(payment) : undefined}
                                onCorrect={canOfferCorrection ? () => setCorrectingPayment(payment) : undefined}
                                requestMode={requestOnly}
                              />
                            </div>

                            <div className="mt-2 flex items-start justify-between gap-2">
                              <div>
                                <div className="text-sm text-tx-primary">
                                  {getPaymentTypeLabel(payment.paymentType)}
                                </div>
                                {payment.programType && (
                                  <div className="text-xs text-tx-muted capitalize">
                                    {payment.programType.replace(/_/g, ' ')}
                                  </div>
                                )}
                              </div>
                              <div
                                className={`text-sm font-semibold ${
                                  isVoided ? 'text-tx-muted line-through' : 'text-status-success-text'
                                }`}
                              >
                                {formatMoney(Number(payment.amount))}
                              </div>
                            </div>

                            <div className="mt-2 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-sm text-tx-primary">
                                <CreditCard className="h-4 w-4 flex-shrink-0 text-tx-muted" />
                                {getPaymentMethodLabel(payment.paymentMethod)}
                              </div>
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getStatusBadge(payment)}`}
                              >
                                {getDisplayLabel(payment)}
                              </span>
                            </div>

                            {/* Recorded by + running balance (items 9/10) -
                                same data as the desktop table's two new
                                columns, stacked as a small label/value pair
                                here instead. */}
                            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-tx-muted">
                              <span className="flex items-center gap-1.5">
                                <User className="h-3.5 w-3.5 flex-shrink-0" />
                                {payment.createdByName || '—'}
                              </span>
                              <span>
                                Balance: {payment.balanceAfter != null ? formatMoney(payment.balanceAfter) : '—'}
                              </span>
                            </div>

                            {details && (
                              <div className="mt-2 truncate text-sm text-tx-muted" title={details} tabIndex={0}>
                                {details}
                              </div>
                            )}

                            {(payment.adjustments ?? []).length > 0 && (
                              <div className="mt-3 space-y-2 border-t border-edge pt-2 pl-4">
                                {(payment.adjustments ?? []).map((adjustment) => (
                                  <div key={adjustment.id} className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-2 text-xs text-tx-muted">
                                      {adjustment.adjustmentType === 'void' ? (
                                        <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 text-status-danger-text" />
                                      ) : (
                                        <Undo2 className="h-3.5 w-3.5 flex-shrink-0 text-status-danger-text" />
                                      )}
                                      <span>
                                        {adjustment.adjustmentType === 'void' ? 'Voided' : 'Refunded'} -{' '}
                                        {ADJUSTMENT_REASON_LABELS[adjustment.reasonCode]}
                                            {adjustment.adjustmentType === 'refund' ? ` (${refundMethodLabel(adjustment.refundMethod)})` : ''}
                                        {adjustment.createdByName ? ` by ${adjustment.createdByName}` : ''} on{' '}
                                        {parseLocalDate(adjustment.createdAtDateLocal).toLocaleDateString()}
                                      </span>
                                    </div>
                                    <div className="flex flex-shrink-0 flex-col items-end gap-0.5">
                                      <span className="whitespace-nowrap text-xs font-semibold text-status-danger-text">
                                        -{formatMoney(adjustment.amount)}
                                      </span>
                                      <span className="whitespace-nowrap text-xs text-tx-muted">
                                        Balance: {adjustment.balanceAfter != null ? formatMoney(adjustment.balanceAfter) : '—'}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {writeOffs.length > 0 && (
                  <section aria-label="Write-offs" className="mt-6">
                    <h3 className="mb-2 text-sm font-semibold text-tx-primary">Write-offs</h3>
                    <ul className="divide-y divide-edge rounded-lg border border-edge">
                      {writeOffs.map((w) => (
                        <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                          <div>
                            <p className="text-tx-primary">
                              {w.entryType === 'write_off'
                                ? `Written off ${formatMoney(w.amount)} - ${getWriteOffReasonLabel(w.reasonCode)}`
                                : `Reversed ${formatMoney(w.amount)} - ${getWriteOffReversalReasonLabel(w.reasonCode)}`}
                            </p>
                            <p className="text-xs text-tx-muted">
                              {formatShortDate(w.createdAtDateLocal)}
                              {w.createdByName ? ` - ${w.createdByName}` : ''}
                              {w.note ? ` - ${w.note}` : ''}
                            </p>
                          </div>
                          {w.balanceAfter != null && (
                            <p className="text-xs text-tx-secondary">Balance {formatMoney(w.balanceAfter)}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}
          </div>

          {/* Footer */}
          <div className="flex justify-end border-t border-edge px-6 py-4">
            <button
              onClick={onClose}
              className="rounded-md border border-edge-strong px-4 py-2 text-tx-secondary hover:bg-surface2"
            >
              Close
            </button>
          </div>
        </div>
      </div>

      <RefundDialog
        isOpen={!!refundingPayment}
        onClose={() => setRefundingPayment(null)}
        payment={refundingPayment}
        remainingAmount={refundingPayment ? refundingPayment.netPaid ?? Number(refundingPayment.amount) : 0}
        studentName={student?.fullName ?? 'this student'}
        mode={adjustMode}
      />
      <VoidDialog
        isOpen={!!voidingPayment}
        onClose={() => setVoidingPayment(null)}
        payment={voidingPayment}
        remainingAmount={voidingPayment ? voidingPayment.netPaid ?? Number(voidingPayment.amount) : 0}
        onOpenRefund={() => {
          if (voidingPayment) setRefundingPayment(voidingPayment);
        }}
        mode={adjustMode}
      />
      <CorrectionDialog
        isOpen={!!correctingPayment}
        onClose={() => setCorrectingPayment(null)}
        payment={correctingPayment}
        mode={adjustMode}
      />
      <PaymentArrangementDialog
        isOpen={arrangementOpen}
        onClose={() => setArrangementOpen(false)}
        enrollmentId={student?.activeEnrollment?.id ?? null}
        current={
          student?.activeEnrollment?.paymentArrangementSetAt
            ? {
                enrollmentId: student.activeEnrollment.id,
                setAt: student.activeEnrollment.paymentArrangementSetAt,
                setBy: student.activeEnrollment.paymentArrangementSetBy ?? null,
                setByName: student.activeEnrollment.paymentArrangementSetByName ?? null,
                note: student.activeEnrollment.paymentArrangementNote ?? null,
              }
            : null
        }
      />
    </div>
  );
};
