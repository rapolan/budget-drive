import React from 'react';
import { Plus, History, X } from 'lucide-react';
import type { Student } from '@/types';

interface PaymentRowActionsSheetProps {
  // null when closed - matches ModalShell-adjacent components' own
  // "presence of the subject is the open/closed state" convention
  // (PaymentHistoryModal's own student prop) rather than a separate
  // boolean the caller has to keep in sync.
  student: Student | null;
  onClose: () => void;
  onAddPayment: (student: Student) => void;
  onViewHistory: (student: Student) => void;
}

/**
 * Phone-width row-actions bottom sheet (payments-list-and-history-ux,
 * item 8) - replaces a small popover for the Payments table's per-row
 * actions at phone width, where a popover anchored to a small touch
 * target is awkward to hit precisely. Slides up from the bottom, full
 * width, large tap targets - the same "Add payment"/"View history"
 * actions the desktop row's hover-reveal icons already offer, just in a
 * shape that works with a thumb.
 */
export const PaymentRowActionsSheet: React.FC<PaymentRowActionsSheetProps> = ({
  student,
  onClose,
  onAddPayment,
  onViewHistory,
}) => {
  if (!student) return null;

  return (
    <div className="fixed inset-0 z-50 sm:hidden">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-surface shadow-2xl border-t border-edge p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between mb-3">
          <p className="text-sm font-medium text-tx-primary truncate">{student.fullName}</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex-shrink-0 p-1.5 text-tx-muted hover:bg-surface2 rounded-lg"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => onAddPayment(student)}
            className="w-full flex items-center gap-3 rounded-lg px-3 py-3 text-left text-sm font-medium text-primary hover:bg-status-info-bg transition-colors"
          >
            <Plus className="h-5 w-5 flex-shrink-0" />
            Add payment
          </button>
          <button
            type="button"
            onClick={() => onViewHistory(student)}
            className="w-full flex items-center gap-3 rounded-lg px-3 py-3 text-left text-sm font-medium text-tx-secondary hover:bg-surface2 transition-colors"
          >
            <History className="h-5 w-5 flex-shrink-0" />
            View history
          </button>
        </div>
      </div>
    </div>
  );
};
