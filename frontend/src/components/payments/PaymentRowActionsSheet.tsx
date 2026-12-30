import React from 'react';
import { Plus, History } from 'lucide-react';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard } from '@/components/common/GlassWindow';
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

const ROW = 'min-h-[56px] w-full !justify-start !gap-3.5 !rounded-[22px] !px-4 text-left !text-base !font-semibold !text-tx-primary focus-visible:!ring-inset focus-visible:!ring-offset-0';

/**
 * Phone-width row-actions bottom sheet (payments-list-and-history-ux,
 * item 8) - replaces a small popover for the Payments table's per-row
 * actions at phone width, where a popover anchored to a small touch
 * target is awkward to hit precisely. Large tap targets - the same "Add payment"/"View history"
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
    <GlassWindow title={student.fullName} justShows onClose={onClose}>
      <WindowCard className="!p-0">
        <Button variant="ghost" onClick={() => onAddPayment(student)} className={ROW}>
          <Plus className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          Add payment
        </Button>
        <Button variant="ghost" onClick={() => onViewHistory(student)} className={`border-t !border-edge ${ROW}`}>
          <History className="h-5 w-5 shrink-0 text-tx-secondary" aria-hidden="true" />
          View history
        </Button>
      </WindowCard>
    </GlassWindow>
  );
};
