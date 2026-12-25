// Money wording for the Balance box, the Drop student dialog and Refund
// credit (docs/ARCHITECTURE.md §67). Every figure comes from the server's
// ONE shared balance calculation - nothing is recomputed here.
import type { CloseOutPreview } from '@/api/students';
import type { CreditToRefundEnrollment, Student, StudentBalance, StudentLifecycleStatus } from '@/types';
import { formatMoney } from './moneyFormat';
import { defaultRefundMethod } from './paymentMethods';

export type BalanceTone = 'owes' | 'credit' | 'paidAhead' | 'unknown' | 'settled';

/**
 * Credit held for an ACTIVE student is money paid ahead for lessons still
 * to come - "Paid ahead $X". Once they are Dropped or Completed (or
 * Archived) it is money to give back - "You owe them $X credit". The
 * status comes from the server; when it is missing, the credit wording is
 * kept.
 */
const isPaidAhead = (lifecycleStatus: StudentLifecycleStatus | undefined) => lifecycleStatus === 'active';

/** Who may do it is the caller's to know; these two are the state of the student (§67). */
export const creditCanBeRefunded = ({ archivedAt, balance }: Pick<Student, 'archivedAt' | 'balance'>): boolean => !archivedAt && (balance?.credit ?? 0) > 0;
export const debtCanBeWrittenOff = ({ archivedAt, balance, writeOffAvailable }: Pick<Student, 'archivedAt' | 'balance' | 'writeOffAvailable'>): boolean =>
  !archivedAt && writeOffAvailable === true && (balance?.owed ?? 0) > 0;

/** The Balance box's one-line money position. */
export function balanceHeadline(
  balance: StudentBalance,
  lifecycleStatus?: StudentLifecycleStatus
): { text: string; tone: BalanceTone } {
  if (balance.owed > 0) return { text: `Owes you ${formatMoney(balance.owed)}`, tone: 'owes' };
  if (balance.credit > 0) {
    return isPaidAhead(lifecycleStatus)
      ? { text: `Paid ahead ${formatMoney(balance.credit)}`, tone: 'paidAhead' }
      : { text: `You owe them ${formatMoney(balance.credit)} credit`, tone: 'credit' };
  }
  if (balance.unknown) return { text: 'Balance unknown: check the enrollment cost', tone: 'unknown' };
  return { text: 'Balance settled', tone: 'settled' };
}

export type BalanceChipTone = 'danger' | 'warning' | 'neutral' | 'muted';

/**
 * The record header's compact Balance chip - the same server figures as the
 * Balance box (student.balance, balanceService), nothing recomputed. No
 * money history: no chip. `ariaLabel` is the chip button's accessible name.
 */
export function balanceChip(
  balance: StudentBalance | undefined,
  lifecycleStatus?: StudentLifecycleStatus
): { text: string; tone: BalanceChipTone; ariaLabel: string } | null {
  if (!balance || !balance.hasMoneyHistory) return null;
  const chip = (text: string, tone: BalanceChipTone, spoken: string) => ({
    text,
    tone,
    ariaLabel: `Balance: ${spoken}, open balance`,
  });
  if (balance.owed > 0) {
    const amount = formatMoney(balance.owed);
    return chip(`Owes ${amount}`, 'danger', `owes ${amount}`);
  }
  if (balance.credit > 0) {
    const amount = formatMoney(balance.credit);
    return isPaidAhead(lifecycleStatus)
      ? chip(`Paid ahead ${amount}`, 'neutral', `paid ahead ${amount}`)
      : chip(`Credit ${amount}`, 'warning', `credit ${amount} to refund`);
  }
  if (balance.unknown) return chip('Balance unknown', 'warning', 'unknown');
  return chip('Settled', 'muted', 'settled');
}

/** The Drop dialog's read-only money line: the balance right after the drop. */
export function dropMoneyLine(preview: Pick<CloseOutPreview, 'totalOwed' | 'totalCredit' | 'balanceUnknown'>): string {
  if (preview.totalOwed > 0) return `Owes you ${formatMoney(preview.totalOwed)}`;
  if (preview.totalCredit > 0) return `You owe them ${formatMoney(preview.totalCredit)} credit`;
  if (preview.balanceUnknown) return 'Balance unknown: check the enrollment cost';
  return 'Balance settled';
}

export interface RefundRowState {
  amount: string; // as typed
  method: string;
}

// Money compared in whole cents, never as floats.
const cents = (n: number) => Math.round(n * 100);

/**
 * Refund credit prefill: per enrollment, take from the newest payment
 * backward until the credit is covered (each row capped at what is left on
 * that payment).
 */
export function prefillRefunds(enrollments: CreditToRefundEnrollment[]): Record<string, RefundRowState> {
  const rows: Record<string, RefundRowState> = {};
  for (const e of enrollments) {
    let leftCents = cents(e.credit);
    for (const p of e.payments) {
      const takeCents = Math.max(0, Math.min(leftCents, cents(p.remaining)));
      leftCents -= takeCents;
      rows[p.paymentId] = {
        amount: takeCents > 0 ? (takeCents / 100).toFixed(2) : '',
        method: defaultRefundMethod(p.paymentMethod),
      };
    }
  }
  return rows;
}
