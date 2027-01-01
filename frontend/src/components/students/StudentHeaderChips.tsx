import React from 'react';
import { Wallet } from 'lucide-react';
import type { StudentBalance, StudentLifecycleStatus } from '@/types';
import { StatusLabel } from '@/components/common/StatusLabel';
import { lifecycleInfo } from '@/utils/studentLifecycle';
import { balanceChip, type BalanceChipTone } from '@/utils/balanceText';

const chipBase =
  'inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-sm font-semibold leading-none';

/**
 * The record header's status chip: Active / Dropped / Completed / Archived,
 * from the server's student.lifecycleStatus, with the same labels and
 * colours as the Students list filter chips (utils/studentLifecycle.ts).
 * Shown to every role that can open the record - status is not money.
 */
export const LifecycleStatusChip: React.FC<{ status: StudentLifecycleStatus | undefined }> = ({ status }) => {
  if (!status) return null;
  const { label, tone } = lifecycleInfo(status);
  return (
    <StatusLabel tone={tone === 'default' ? 'neutral' : tone === 'info' ? 'accent' : tone} data-testid="lifecycle-status-chip" data-tone={tone}>
      {label}
    </StatusLabel>
  );
};

const BALANCE_CHIP_CLASSES: Record<BalanceChipTone, string> = {
  danger: 'bg-status-danger-bg text-status-danger-text border-status-danger-border/50',
  warning: 'bg-status-warning-bg text-status-warning-text border-status-warning-border/50',
  neutral: 'bg-surface text-tx-primary border-edge-strong',
  muted: 'bg-surface2 text-tx-secondary border-edge',
};

/**
 * The record header's compact Balance chip (docs/ARCHITECTURE.md §67) -
 * "Owes $X" / "Credit $X" / "Paid ahead $X" / "Balance unknown" /
 * "Settled", from the server's student.balance (nothing recomputed). No
 * money history: no chip. The parent shows it only to roles that see money
 * (never instructors). A button: it opens the Enrollments tab and moves
 * focus to the Balance box.
 */
export const BalanceChip: React.FC<{
  balance: StudentBalance | undefined;
  lifecycleStatus: StudentLifecycleStatus | undefined;
  onOpen: () => void;
}> = ({ balance, lifecycleStatus, onOpen }) => {
  const chip = balanceChip(balance, lifecycleStatus);
  if (!chip) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={chip.ariaLabel}
      data-testid="balance-chip"
      data-tone={chip.tone}
      className={`${chipBase} ${BALANCE_CHIP_CLASSES[chip.tone]} min-h-[44px] hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary transition`}
    >
      <Wallet className="h-3 w-3" aria-hidden="true" />
      {chip.text}
    </button>
  );
};
