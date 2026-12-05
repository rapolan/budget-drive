// Money wording for the Balance box, the Drop student dialog and Refund
// credit (docs/ARCHITECTURE.md §67). Every figure comes from the server's
// ONE shared balance calculation - nothing is recomputed here.
import type { CloseOutPreview } from '@/api/students';
import type { CreditToRefundEnrollment, StudentBalance } from '@/types';
import { formatMoney } from './moneyFormat';
import { defaultRefundMethod } from './paymentMethods';

export type BalanceTone = 'owes' | 'credit' | 'unknown' | 'settled';

/** The Balance box's one-line money position. */
export function balanceHeadline(balance: StudentBalance): { text: string; tone: BalanceTone } {
  if (balance.owed > 0) return { text: `Owes you ${formatMoney(balance.owed)}`, tone: 'owes' };
  if (balance.credit > 0) return { text: `You owe them ${formatMoney(balance.credit)} credit`, tone: 'credit' };
  if (balance.unknown) return { text: 'Balance unknown: check the enrollment cost', tone: 'unknown' };
  return { text: 'Balance settled', tone: 'settled' };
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
