import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Undo2, Wallet } from 'lucide-react';
import { ActionMenu } from '@/components/common';
import type { ActionMenuItem } from '@/components/common';
import { paymentsApi } from '@/api';
import type { CreditToRefundRow } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { lifecycleInfo } from '@/utils/studentLifecycle';
import { RefundCreditDialog } from './RefundCreditDialog';

interface CreditsToRefundListProps {
  // Opens the student's record (Payments.tsx navigates to /students).
  onOpenStudent: (studentId: string) => void;
  // Owner/admin: Refund credit (the server gates it too).
  canRefund: boolean;
}

/**
 * "Credits to refund" (docs/ARCHITECTURE.md §67) - every Dropped or
 * Completed student the school holds credit for, from the ONE shared balance
 * calculation; the server leaves out active students (their credit is
 * money paid ahead, not a refund to make), so this matches the Archive
 * page's "waiting on a refund" count. A dropped student who prepaid for
 * lessons the drop cancelled lands here (after a drop an unknown cost
 * counts as $0). Each row's ⋯ menu: Refund credit (owner/admin) and Open
 * student. A student with credit is never Ready to Archive until it is
 * refunded.
 */
export const CreditsToRefundList: React.FC<CreditsToRefundListProps> = ({ onOpenStudent, canRefund }) => {
  const [refunding, setRefunding] = useState<{ id: string; fullName: string } | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['payments', 'credits-to-refund'],
    queryFn: () => paymentsApi.getCreditsToRefund(),
  });
  const rows: CreditToRefundRow[] = data?.data ?? [];

  const menuItems = (row: CreditToRefundRow): ActionMenuItem[] => [
    ...(canRefund
      ? [
          {
            key: 'refund-credit',
            label: 'Refund credit',
            icon: <Undo2 className="h-4 w-4" />,
            onSelect: () => setRefunding({ id: row.studentId, fullName: row.studentName }),
          },
        ]
      : []),
    {
      key: 'open-student',
      label: 'Open student',
      icon: <ExternalLink className="h-4 w-4" />,
      onSelect: () => onOpenStudent(row.studentId),
    },
  ];

  // Nothing to show while loading or when no credit is held - this list
  // only appears when there is something to act on.
  if (isLoading || rows.length === 0) return null;

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-edge p-4">
      <h3 className="text-sm font-semibold text-tx-primary mb-3 flex items-center gap-2">
        <Wallet className="h-4 w-4 text-status-warning-text" />
        Credits to refund
      </h3>
      <ul className="space-y-2">
        {rows.map((row) => (
          <li
            key={row.studentId}
            className="flex items-center justify-between gap-3 rounded-lg border border-edge p-3"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-tx-primary truncate">{row.studentName}</p>
              <p className="text-xs text-tx-muted mt-0.5">
                {lifecycleInfo(row.lifecycleStatus).label} - you owe them {formatMoney(row.credit)} credit
              </p>
            </div>
            <div className="flex items-center gap-3 flex-shrink-0">
              <span className="text-sm font-semibold text-status-warning-text">{formatMoney(row.credit)}</span>
              <ActionMenu label={`More actions for ${row.studentName}`} items={menuItems(row)} />
            </div>
          </li>
        ))}
      </ul>
      {refunding && <RefundCreditDialog student={refunding} onClose={() => setRefunding(null)} />}
    </div>
  );
};
