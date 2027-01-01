import { parseLocalDate } from './timeFormat';
import { listed } from './bookingTimes';
import { INSTRUCTOR_PAID_METHODS, type FeeFlagStatus, type FeePayee, type InstructorPaidMethod, type PaidMethod } from '@/api/feeFlags';
import type { FeeKind } from '@/types';

/**
 * Fee flag wording (docs/ARCHITECTURE.md §72). The dates passed in are
 * school-local YYYY-MM-DD strings already resolved server-side - this only
 * formats them, never converts an instant.
 */

/** "Dec 3" from a school-local YYYY-MM-DD. */
export const formatMonthDay = (dateStr: string): string =>
  parseLocalDate(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** The fee type in a sentence: "late cancel", "no-show". */
export const feeKindLabel = (reason: string): string => {
  const r = reason.toLowerCase();
  if (r.includes('no-show') || r.includes('no_show') || r.includes('no show')) return 'no-show';
  if (r.includes('cancel')) return 'late cancel';
  return r;
};

/** A payment that was for a fee: "No-show fee". */
export const FEE_NAMES: Record<FeeKind, string> = { no_show: 'No-show fee', late_cancellation: 'Late-cancellation fee' };

/** What a void of a fee's payment does to the fee (§67): said before it, and with a request for it. */
export const feeAfterVoid = (partlyRefunded: boolean): string =>
  `The fee becomes unpaid again${partlyRefunded ? ', for its full amount' : ''}.`;

const money = (amount: number) => `$${Number(amount).toFixed(Number.isInteger(Number(amount)) ? 0 : 2)}`;

/** An instructor's own unpaid fee: "Owes you $50". What for stands under it (feeLine). */
export const owesYou = (amount: number): string => `Owes you ${money(amount)}`;

/** A colleague's unpaid fee: "Please collect $50 for Maria Lopez". */
export const pleaseCollect = (amount: number, name: string): string => `Please collect ${money(amount)} for ${name}`;

/** What a fee is for and the day of the missed lesson: "No-show, Dec 21". */
export const feeLine = (flag: { kind: FeeKind; lessonDate: string }): string => {
  const kind = feeKindLabel(flag.kind);
  return `${kind.charAt(0).toUpperCase()}${kind.slice(1)}, ${formatMonthDay(flag.lessonDate)}`;
};

type Owed = { payee?: FeePayee; owedToName?: string | null };
/** For the office, whose fee it is: "Maria Lopez"; null for a fee owed to the school. */
export const feeOwner = (fee: Owed): string | null => (fee.payee === 'instructor' ? fee.owedToName || 'the instructor' : null);

/** "owed to Maria Lopez"; "owed to the school and Maria Lopez" of several, each named once. */
export const owedTo = (owners: (string | null)[]): string =>
  `owed to ${listed([...new Set(owners.map((owner) => owner ?? 'the school'))].sort((a, b) => Number(b === 'the school') - Number(a === 'the school')))}`;

export const paidMethodLabel = (method: InstructorPaidMethod | null | undefined): string | null =>
  INSTRUCTOR_PAID_METHODS.find((m) => m.value === method)?.label ?? null;

/** What an instructor reads for each status. */
export const instructorFeeStatusLabel = (status: FeeFlagStatus): string => {
  switch (status) {
    case 'outstanding':
      return 'Outstanding';
    case 'paid_to_instructor':
      return 'Paid to you';
    case 'waived':
      return 'Waived';
    case 'cleared':
      return 'Cleared (assumed paid)';
    case 'paid':
      return 'Paid';
  }
};

/** What the office reads for each status; `owner`: the instructor it is owed to. */
export const officeFeeStatusLabel = (status: FeeFlagStatus, owner: string | null): string => {
  switch (status) {
    case 'outstanding':
      return 'Outstanding';
    case 'paid_to_instructor':
      return `Paid to ${owner ?? 'the instructor'}`;
    case 'waived':
      return 'Waived';
    case 'cleared':
      return 'Cleared (assumed paid)';
    case 'paid':
      return 'Paid';
  }
};

/** What an instructor's history line says after the status: "Dec 5 (Zelle)", "Dec 4". */
export const instructorSettledOn = (flag: {
  status: FeeFlagStatus;
  waivedOn: string | null;
  paidOn: string | null;
  paidMethod: InstructorPaidMethod | null;
}): string | null => {
  if (flag.status === 'waived') return flag.waivedOn ? formatMonthDay(flag.waivedOn) : null;
  if (flag.status === 'paid_to_instructor' && flag.paidOn) {
    const method = paidMethodLabel(flag.paidMethod);
    return `${formatMonthDay(flag.paidOn)}${method ? ` (${method})` : ''}`;
  }
  return null;
};

/** What is still missing before a fee can be marked paid. */
export const missingToMarkPaid = (method: PaidMethod | null, paidOn: string): string | null =>
  method === null ? 'Choose how it was paid.' : paidOn === '' ? 'Choose the date it was paid.' : null;

export { money as formatFeeAmount };
