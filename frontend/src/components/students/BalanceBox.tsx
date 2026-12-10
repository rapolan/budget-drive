import React, { useState } from 'react';
import { Wallet } from 'lucide-react';
import type { Student } from '@/types';
import { Button } from '@/components/common';
import { balanceHeadline, type BalanceTone } from '@/utils/balanceText';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { PaymentHistoryModal } from '@/components/payments/PaymentHistoryModal';
import { RefundCreditDialog } from '@/components/payments/RefundCreditDialog';
import { WriteOffDialog } from './WriteOffDialog';

interface BalanceBoxProps {
  student: Student;
  // Owner/admin/staff: see money and record payments (the payment routes'
  // own audience).
  canSeeMoney: boolean;
  // Owner/admin: Refund credit and Write off (server-gated too).
  canManageMoney: boolean;
  // Staff (§73): the same two actions as a request an owner/admin approves.
  // Nothing changes until it is approved.
  canRequestMoney?: boolean;
}

const TONE_CLASSES: Record<BalanceTone, string> = {
  owes: 'text-status-danger-text',
  credit: 'text-status-warning-text',
  paidAhead: 'text-tx-primary',
  unknown: 'text-tx-secondary',
  settled: 'text-status-success-text',
};

/**
 * The Balance box (docs/ARCHITECTURE.md Â§67) - first thing on the student
 * record's Enrollments tab, for any student with money history; the
 * header's Balance chip jumps here (the ref is the focusable section).
 * Owes / credit / settled come straight from the server (balanceService,
 * the ONE shared calculation) - nothing is recomputed here. Credit reads
 * "Paid ahead $X" for an active student and "You owe them $X credit" once
 * they are Dropped or Completed. This is where a dropped (or completed)
 * student's money is settled after they leave:
 *   - Record payment (owner/admin/staff);
 *   - Refund credit, when credit is held (owner/admin);
 *   - Write off, when the student is Dropped or Completed and owes
 *     (owner/admin - the server's same rule, writeOffAvailable);
 *   - History: payments, refunds/voids, write-offs and reversals.
 * An archived student's balance still shows; the actions do not (restore
 * first - the server refuses them too).
 */
export const BalanceBox = React.forwardRef<HTMLElement, BalanceBoxProps>(function BalanceBox(
  { student, canSeeMoney, canManageMoney, canRequestMoney = false },
  ref
) {
  const [recording, setRecording] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [writingOff, setWritingOff] = useState(false);

  const balance = student.balance;
  if (!canSeeMoney || !balance || !balance.hasMoneyHistory) return null;

  const archived = Boolean(student.archivedAt);
  const headline = balanceHeadline(balance, student.lifecycleStatus);
  const canAct = canManageMoney || canRequestMoney;
  const mode = canManageMoney ? 'direct' : 'request';
  const canRefund = canAct && !archived && balance.credit > 0;
  const canWriteOff = canAct && !archived && student.writeOffAvailable === true && balance.owed > 0;

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label="Balance"
      className="scroll-mt-40 rounded-xl border border-edge bg-surface2/40 p-4 space-y-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <div className="flex items-start gap-3">
        <Wallet className="mt-0.5 h-5 w-5 flex-shrink-0 text-tx-muted" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-tx-muted">Balance</p>
          <p className={`text-base font-semibold ${TONE_CLASSES[headline.tone]}`}>{headline.text}</p>
          {balance.unknown && headline.tone !== 'unknown' && (
            <p className="text-xs text-tx-muted">Part of the balance is unknown: check the enrollment cost.</p>
          )}
          {archived && <p className="text-xs text-tx-muted">Archived - restore the student to settle it.</p>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!archived && (
          <Button type="button" size="sm" variant="primary" onClick={() => setRecording(true)}>
            Record payment
          </Button>
        )}
        {canRefund && (
          <Button type="button" size="sm" variant="secondary" onClick={() => setRefunding(true)}>
            {mode === 'request' ? 'Request credit refund' : 'Refund credit'}
          </Button>
        )}
        {canWriteOff && (
          <Button type="button" size="sm" variant="secondary" onClick={() => setWritingOff(true)}>
            {mode === 'request' ? 'Request write-off' : 'Write off'}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={() => setShowHistory(true)}>
          History
        </Button>
      </div>

      {/* Mounted only while open (each reads its own data). */}
      {recording && <PaymentModal isOpen onClose={() => setRecording(false)} student={student} />}
      {showHistory && (
        <PaymentHistoryModal
          isOpen
          onClose={() => setShowHistory(false)}
          student={student}
          onRecordPayment={
            archived
              ? undefined
              : () => {
                  setShowHistory(false);
                  setRecording(true);
                }
          }
        />
      )}
      {refunding && (
        <RefundCreditDialog
          student={{ id: student.id, fullName: student.fullName }}
          onClose={() => setRefunding(false)}
          mode={mode}
        />
      )}
      {writingOff && (
        <WriteOffDialog
          student={{ id: student.id, fullName: student.fullName, owed: balance.owed }}
          onClose={() => setWritingOff(false)}
          mode={mode}
        />
      )}
    </section>
  );
});
