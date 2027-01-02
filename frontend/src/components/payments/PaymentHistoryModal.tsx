import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Mail, Phone, UserCircle, Handshake, Copy, Check, MessageSquareText } from 'lucide-react';
import { paymentsApi, studentsApi } from '@/api';
import type { Student, Payment } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { parseLocalDate, formatShortDate } from '@/utils/timeFormat';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { PaymentRowMenu } from './PaymentRowMenu';
import { RefundDialog } from './RefundDialog';
import { FEE_NAMES } from '@/utils/feeFlagLabels';
import { getPaymentMethodLabel as refundMethodLabel } from '@/utils/paymentMethods';
import { VoidDialog } from './VoidDialog';
import { CorrectionDialog } from './CorrectionDialog';
import { PaymentArrangementDialog } from './PaymentArrangementDialog';
import { ADJUSTMENT_REASON_LABELS } from '@/utils/adjustmentReasons';
import { getWriteOffReasonLabel, getWriteOffReversalReasonLabel } from '@/utils/closeOutReasons';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { logProblem } from '@/utils/logProblem';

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
  /** Gets the focus when the button that opened it is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

const LINK = 'flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded text-tx-secondary hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const ACTION = '!text-tx-primary';
/** "Jan 4, 2027": a calendar day, never a moment. */
const dayOf = (date: string) => parseLocalDate(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// The program behind a payment (payments-phase1, item 7) is the enrollment's PROGRAM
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
  fallbackRef,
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
      logProblem('Failed to copy to clipboard:', err);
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

  const arranged = Boolean(student?.activeEnrollment?.paymentArrangementSetAt);
  // While extra lessons run, this would be written on the finished program, which never changes (§135).
  const setsArrangement = Boolean(student?.activeEnrollment && !student.extraLessons && canAdjust && !student.activeEnrollment.paymentArrangementSetAt);

  // Owed, or held for them: never a sign, always the word.
  const inCredit = outstandingBalance === 0 && creditBalance > 0;

  return (
    <>
      <GlassWindow
        title="Payments"
        line={student?.fullName}
        label={student ? `Payments of ${student.fullName}` : undefined}
        closeLabel="Close payments"
        width="lg"
        justShows
        onClose={onClose}
        fallbackRef={fallbackRef}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>Close</Button>
            {student && onRecordPayment && <Button onClick={onRecordPayment}>Take a payment</Button>}
          </>
        }
      >
        {student && (
          <WindowCard>
            <p>Balance</p>
            <p className="text-2xl font-semibold text-tx-primary [overflow-wrap:anywhere]">
              {inCredit ? `${formatMoney(creditBalance)} credit` : formatMoney(outstandingBalance)}
            </p>
            <p>
              Total due {formatMoney(totalDue)}, total paid {formatMoney(totalPaid)}
              {!inCredit && creditBalance > 0 && `, credit on account ${formatMoney(creditBalance)}`}
            </p>
            <p>{payments.length} {payments.length === 1 ? 'payment' : 'payments'} on file</p>
            {/* Informational only, no booking rule reads this. An owner or admin opens it to edit or clear it. */}
            {arranged && !canAdjust && <p className="mt-1 font-semibold text-tx-primary">Payment arrangement</p>}

            <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
              {arranged && canAdjust && (
                <Button variant="secondary" className={ACTION} onClick={() => setArrangementOpen(true)}>
                  <Handshake className="h-4 w-4" aria-hidden="true" />
                  Payment arrangement
                </Button>
              )}
              {setsArrangement && (
                <Button variant="secondary" className={ACTION} onClick={() => setArrangementOpen(true)}>
                  <Handshake className="h-4 w-4" aria-hidden="true" />
                  Set arrangement
                </Button>
              )}
              {/* Only with something to remind about. The first name (or the first word of
                  the full one), the school and the balance: no other personal data. */}
              {outstandingBalance > 0 && (
                <Button
                  variant="secondary"
                  className={ACTION}
                  onClick={() => {
                    const firstName = student.firstName || student.fullName.split(' ')[0];
                    const schoolName = tenant?.businessName || 'the school';
                    const message = `Hi ${firstName}, your balance with ${schoolName} is ${formatMoney(outstandingBalance)}. Let us know if you have any questions - thank you!`;
                    copyToClipboard(message, 'reminder');
                  }}
                >
                  {justCopied === 'reminder' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  {justCopied === 'reminder' ? 'Copied' : 'Copy reminder'}
                </Button>
              )}
              {onViewStudentRecord && (
                <Button variant="secondary" className={ACTION} onClick={() => onViewStudentRecord(student.id)}>
                  <UserCircle className="h-4 w-4" aria-hidden="true" />
                  View student record
                </Button>
              )}
            </div>

            {/* The student's own email and phone, as the rest of the Payments page shows them. */}
            <div className="mt-1 flex flex-wrap items-center gap-x-4">
              {student.email && (
                <a href={`mailto:${student.email}`} className={`${LINK} min-w-0 [overflow-wrap:anywhere]`}>
                  <Mail className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  {student.email}
                </a>
              )}
              {student.phone && (
                <>
                  <a href={`tel:${student.phone}`} className={LINK}>
                    <Phone className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    {student.phone}
                  </a>
                  <button type="button" onClick={() => copyToClipboard(student.phone!, 'phone')} className={LINK} aria-label="Copy phone number" title="Copy phone number">
                    {justCopied === 'phone' ? <Check className="h-4 w-4 flex-shrink-0" aria-hidden="true" /> : <Copy className="h-4 w-4 flex-shrink-0" aria-hidden="true" />}
                    {justCopied === 'phone' ? 'Copied' : 'Copy phone'}
                  </button>
                  {/* Opens the phone's messages at this number, with no words in it. */}
                  <a href={`sms:${student.phone}`} className={LINK}>
                    <MessageSquareText className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    Text
                  </a>
                </>
              )}
              {!student.email && !student.phone && <span>No contact on file</span>}
            </div>
          </WindowCard>
        )}

        {isLoading && (
          <WindowCard className="flex items-center justify-center py-12">
            <div role="status" aria-label="Loading" className="h-10 w-10 animate-spin rounded-full border-b-2 border-primary" />
          </WindowCard>
        )}
        {error && <WindowProblem>Failed to load payment history. Please try again.</WindowProblem>}

        {!isLoading && !error && (
          <>
            <WindowCard className="!py-0">
              {payments.length === 0 && <p className="py-6 text-center">No payments recorded yet</p>}
              <ul className="divide-y divide-edge">
                {payments.map((payment) => {
                  // Refund, void and correct: only for a confirmed payment with something left to
                  // adjust. The server checks it again whatever is shown here.
                  const remaining = payment.netPaid ?? Number(payment.amount);
                  const canOfferAdjustment = canOfferMoneyActions && payment.status === 'confirmed' && remaining > 0;
                  const canOfferCorrection = canOfferAdjustment && (payment.adjustments?.length ?? 0) === 0;
                  const isVoided = payment.displayStatus === 'voided';
                  const details = [payment.referenceNumber, payment.notes].filter(Boolean).join(' - ');
                  const day = dayOf(String(payment.date));
                  const what = [
                    getPaymentMethodLabel(payment.paymentMethod),
                    payment.feeKind ? FEE_NAMES[payment.feeKind] : getPaymentTypeLabel(payment.paymentType),
                    !payment.feeKind && payment.programType?.replace(/_/g, ' '),
                  ];

                  return (
                    <li key={payment.id} className="py-3 [overflow-wrap:anywhere]">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-base font-semibold text-tx-primary">{day}</p>
                          <p>{what.filter(Boolean).join(', ')}</p>
                          {details && <p>{details}</p>}
                          {payment.createdByName && <p>Recorded by {payment.createdByName}</p>}
                        </div>
                        <div className="max-w-[45%] shrink-0 text-right">
                          <p className={`text-base font-semibold ${isVoided ? 'text-tx-muted line-through' : 'text-tx-primary'}`}>{formatMoney(Number(payment.amount))}</p>
                          <p className="font-semibold first-letter:uppercase">{getDisplayLabel(payment)}</p>
                          {payment.balanceAfter != null && <p>Balance {formatMoney(payment.balanceAfter)}</p>}
                        </div>
                        <PaymentRowMenu
                          of={`${day} · ${formatMoney(Number(payment.amount))}`}
                          onPrintReceipt={() => window.open(`/payments/${payment.id}/receipt`, '_blank', 'noopener')}
                          onRefund={canOfferAdjustment ? () => setRefundingPayment(payment) : undefined}
                          onVoid={canOfferAdjustment ? () => setVoidingPayment(payment) : undefined}
                          onCorrect={canOfferCorrection ? () => setCorrectingPayment(payment) : undefined}
                          requestMode={requestOnly}
                        />
                      </div>
                      {/* What happened to it later: a line of its own, never a change of the one above. */}
                      {(payment.adjustments ?? []).map((adjustment) => (
                        <div key={adjustment.id} className="mt-2 flex items-start gap-3 border-l-2 border-edge pl-3">
                          <p className="min-w-0 flex-1">
                            {adjustment.adjustmentType === 'void' ? 'Voided' : 'Refunded'} - {ADJUSTMENT_REASON_LABELS[adjustment.reasonCode]}
                            {adjustment.adjustmentType === 'refund' ? ` (${refundMethodLabel(adjustment.refundMethod)})` : ''}
                            {adjustment.createdByName ? ` by ${adjustment.createdByName}` : ''} on {dayOf(adjustment.createdAtDateLocal)}
                          </p>
                          <div className="max-w-[45%] shrink-0 text-right">
                            <p className="font-semibold text-tx-primary">-{formatMoney(adjustment.amount)}</p>
                            {adjustment.balanceAfter != null && <p>Balance {formatMoney(adjustment.balanceAfter)}</p>}
                          </div>
                        </div>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </WindowCard>

            {writeOffs.length > 0 && (
              <WindowCard role="region" aria-label="Write-offs" className="!pb-0">
                <h3 className="text-lg font-semibold text-tx-primary">Write-offs</h3>
                <ul className="divide-y divide-edge">
                  {writeOffs.map((w) => (
                    <li key={w.id} className="flex items-start gap-3 py-3 [overflow-wrap:anywhere]">
                      <div className="min-w-0 flex-1">
                        <p className="text-base text-tx-primary">
                          {w.entryType === 'write_off'
                            ? `Written off ${formatMoney(w.amount)} - ${getWriteOffReasonLabel(w.reasonCode)}`
                            : `Reversed ${formatMoney(w.amount)} - ${getWriteOffReversalReasonLabel(w.reasonCode)}`}
                        </p>
                        <p>
                          {formatShortDate(w.createdAtDateLocal)}
                          {w.createdByName ? ` - ${w.createdByName}` : ''}
                          {w.note ? ` - ${w.note}` : ''}
                        </p>
                      </div>
                      {w.balanceAfter != null && <p className="max-w-[45%] shrink-0">Balance {formatMoney(w.balanceAfter)}</p>}
                    </li>
                  ))}
                </ul>
              </WindowCard>
            )}
          </>
        )}
      </GlassWindow>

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
    </>
  );
};
