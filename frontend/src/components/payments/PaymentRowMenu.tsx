import React from 'react';
import { Ban, PencilLine, Receipt, Undo2 } from 'lucide-react';
import { DotsMenu, MenuRows, type MenuRow } from '@/components/common/DotsMenu';

interface PaymentRowMenuProps {
  /** Which payment: on a phone the menu covers its row. */
  of?: string;
  onPrintReceipt: () => void;
  // Omitted entirely (not just disabled) for a role without adjustment
  // permission (payments-adjustments, owner/admin only) or for a payment
  // that can no longer be adjusted (not confirmed, or already fully
  // refunded/voided) - same "don't render the option at all" pattern
  // PaymentHistoryModal's own "Record payment" button already uses for an
  // absent capability, rather than a disabled-but-visible button.
  onRefund?: () => void;
  onVoid?: () => void;
  // §73: correct = void + a new linked payment (only with no refund/void yet).
  onCorrect?: () => void;
  // §73: staff ASK for each of these; the labels say so.
  requestMode?: boolean;
}

/** The "…" of a payment: the same menu as a student's (docs/ARCHITECTURE.md §126, §133). */
export const PaymentRowMenu: React.FC<PaymentRowMenuProps> = ({ of, onPrintReceipt, onRefund, onVoid, onCorrect, requestMode = false }) => {
  const rows: MenuRow[] = [
    { key: 'receipt', label: 'Print receipt', icon: Receipt, run: onPrintReceipt },
    ...(onRefund ? [{ key: 'refund', label: requestMode ? 'Request refund' : 'Refund', icon: Undo2, run: onRefund }] : []),
    ...(onCorrect ? [{ key: 'correct', label: requestMode ? 'Request correction' : 'Correct', icon: PencilLine, run: onCorrect }] : []),
    ...(onVoid ? [{ key: 'void', label: requestMode ? 'Request void' : 'Void', icon: Ban, run: onVoid, danger: true }] : []),
  ];
  return (
    <DotsMenu
      label="Payment actions"
      triggerClassName="h-11 w-11 shrink-0"
      header={(wide) =>
        !wide && (
          <div className="min-w-0 flex-1 self-center">
            <p className="text-xl font-semibold leading-6 text-tx-primary">Payment actions</p>
            {of && <p className="break-words text-sm leading-[1.125rem] text-tx-secondary">{of}</p>}
          </div>
        )
      }
    >
      {(choose) => <MenuRows rows={rows} choose={choose} />}
    </DotsMenu>
  );
};
