import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, DollarSign, Handshake, LogOut, MinusCircle } from 'lucide-react';
import { ActionMenu } from '@/components/common';
import type { ActionMenuItem } from '@/components/common';
import { DropStudentDialog } from '@/components/students/DropStudentDialog';
import { WriteOffDialog } from '@/components/students/WriteOffDialog';
import { paymentsApi } from '@/api';
import type { WhoOwesYouRow } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { getCloseOutReasonLabel } from '@/utils/closeOutReasons';
import { Button } from '@/components/common/Button';
import { StatusLabel, type StatusTone } from '@/components/common/StatusLabel';

interface WhoOwesYouListProps {
  // Opens that student's existing PaymentHistoryModal (Payments.tsx
  // already owns one) - there is no standalone student-detail route in
  // this app to navigate to (/students is a list page only), so "link
  // each row to that student's payment history" means opening the
  // existing modal, not a page navigation.
  onSelectStudent: (row: WhoOwesYouRow) => void;
  // Opens PaymentModal pre-filled for this row's student, without going
  // through the history modal first (payments-actions, item 3) - a
  // visible, row-level action for the exact list whose entire purpose is
  // "here's who to collect from."
  onRecordPayment: (row: WhoOwesYouRow) => void;
  // Owner/admin: each row also gets a "More" (⋯) menu - Record payment,
  // Drop student (still active) or Write off (Dropped or Completed), each
  // only when the server says it applies. Never Delete here.
  canManageStudents?: boolean;
}

const AGE_BUCKET_LABELS: Record<string, string> = {
  '0-30': '0-30 days',
  '31-60': '31-60 days',
  '61+': '61+ days',
};

const AGE_BUCKET_TONES: Record<string, StatusTone> = { '0-30': 'info', '31-60': 'warning', '61+': 'danger' };

/**
 * "Who owes you" - enrollments with a positive outstanding balance, aged
 * by the oldest COMPLETED (already-happened) lesson, not by when the
 * balance first appeared (there's no row recording that - see
 * paymentReportingService.getWhoOwesYou's own doc comment for the exact
 * derivation, restated here for anyone reading just this component).
 * Each row also shows the student's last payment date/amount, so an
 * installment payer doesn't read as identical to someone who hasn't paid
 * in months - both can show the same amount owed, but one has a recent
 * last-payment date and the other doesn't.
 */
export const WhoOwesYouList: React.FC<WhoOwesYouListProps> = ({
  onSelectStudent,
  onRecordPayment,
  canManageStudents = false,
}) => {
  const [closingOut, setClosingOut] = useState<{ id: string; fullName: string } | null>(null);
  const [writingOff, setWritingOff] = useState<{ id: string; fullName: string; owed: number } | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['payments', 'who-owes-you'],
    queryFn: () => paymentsApi.getWhoOwesYou(),
  });

  const rows = data?.data ?? [];

  const rowMenuItems = (row: WhoOwesYouRow): ActionMenuItem[] => [
    {
      key: 'record-payment',
      label: 'Record payment',
      icon: <DollarSign className="h-4 w-4" />,
      onSelect: () => onRecordPayment(row),
    },
    ...(row.closeOutAvailable
      ? [
          {
            key: 'close-out',
            label: 'Drop student',
            icon: <LogOut className="h-4 w-4" />,
            onSelect: () => setClosingOut({ id: row.studentId, fullName: row.studentName }),
          },
        ]
      : []),
    ...(row.writeOffAvailable
      ? [
          {
            key: 'write-off',
            label: 'Write off',
            icon: <MinusCircle className="h-4 w-4" />,
            onSelect: () =>
              setWritingOff({ id: row.studentId, fullName: row.studentName, owed: row.studentAmountOwed ?? row.amountOwed }),
          },
        ]
      : []),
  ];

  if (isLoading) {
    return (
      <div className="page-card p-4">
        <p className="text-sm text-tx-muted">Loading...</p>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="page-card p-4">
        <h3 className="text-sm font-semibold text-tx-primary mb-2">Who Owes You</h3>
        <p className="text-sm text-tx-muted">No outstanding balances right now.</p>
      </div>
    );
  }

  return (
    <div className="page-card p-4">
      <h3 className="text-sm font-semibold text-tx-primary mb-3 flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-status-warning-text" />
        Who Owes You
      </h3>
      <div className="space-y-2">
        {rows.map((row) => (
          <div
            key={row.enrollmentId}
            role="button"
            tabIndex={0}
            aria-label={`View payment history for ${row.studentName}`}
            onClick={() => onSelectStudent(row)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectStudent(row);
              }
            }}
            className="w-full flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-lg border border-edge p-3 text-left hover:bg-surface2 transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-tx-primary truncate">{row.studentName}</p>
              {row.closeOutReasonCode && (
                <p className="text-sm text-tx-secondary mt-0.5">
                  Dropped - owes {formatMoney(row.amountOwed)} ({getCloseOutReasonLabel(row.closeOutReasonCode)})
                </p>
              )}
              <p className="text-sm text-tx-muted mt-0.5">
                {row.lastPaymentDate
                  ? `Last paid ${formatMoney(row.lastPaymentAmount ?? 0)} on ${row.lastPaymentDate}`
                  : 'No payments on file'}
              </p>
            </div>
            {/* On phones the badge, amount and 44px buttons are wider than the
                row, so they wrap instead of pushing the page sideways. */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 sm:flex-shrink-0">
              {/* Payments-adjustments: a row on an agreed arrangement shows
                  an amber "Payment arrangement" badge INSTEAD OF the red
                  age-bucket badge - the whole point of the marker is to
                  stop this family from reading as delinquent just because
                  time has passed on an agreed plan. */}
              {row.paymentArrangement ? (
                <StatusLabel
                  tone="warning"
                  title={row.paymentArrangement.note ?? undefined}
                >
                  <Handshake className="h-3 w-3" />
                  Payment arrangement
                </StatusLabel>
              ) : (
                <StatusLabel tone={AGE_BUCKET_TONES[row.ageBucket]}>
                  {AGE_BUCKET_LABELS[row.ageBucket]}
                </StatusLabel>
              )}
              <span className="text-sm font-semibold text-status-danger-text">
                {formatMoney(row.amountOwed)}
              </span>
              <Button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRecordPayment(row);
                }}
                size="sm"
                title={`Record a payment from ${row.studentName}`}
              >
                <DollarSign className="h-3.5 w-3.5" />
                Record payment
              </Button>
              {canManageStudents && (
                <ActionMenu label={`More actions for ${row.studentName}`} items={rowMenuItems(row)} />
              )}
              {/* Reserved for phase 2 refund/void actions (payments-actions,
                  item 6) - deliberately not built here, just a layout slot
                  so adding them later doesn't require re-flowing this row. */}
            </div>
          </div>
        ))}
      </div>
      <DropStudentDialog student={closingOut} onClose={() => setClosingOut(null)} />
      <WriteOffDialog student={writingOff} onClose={() => setWritingOff(null)} />
    </div>
  );
};
