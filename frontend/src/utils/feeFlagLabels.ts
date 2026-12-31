import { parseLocalDate } from './timeFormat';
import { INSTRUCTOR_PAID_METHODS, type FeeFlagStatus, type InstructorPaidMethod } from '@/api/feeFlags';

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

const money = (amount: number) => `$${Number(amount).toFixed(Number.isInteger(Number(amount)) ? 0 : 2)}`;

/** The instructor's outstanding line: "Owes you $50 - late cancel, Dec 3". */
export const owesYouLine = (flag: { amount: number; reason: string; lessonDate: string }): string =>
  `Owes you ${money(flag.amount)} - ${feeKindLabel(flag.reason)}, ${formatMonthDay(flag.lessonDate)}`;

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

/** What the office reads for each status. */
export const officeFeeStatusLabel = (status: FeeFlagStatus): string => {
  switch (status) {
    case 'outstanding':
      return 'Outstanding';
    case 'paid_to_instructor':
      return 'Paid to instructor';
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

/** What is still missing before a fee can be marked paid to the instructor. */
export const missingToMarkPaid = (method: InstructorPaidMethod | null, paidOn: string): string | null =>
  method === null ? 'Choose how it was paid.' : paidOn === '' ? 'Choose the date it was paid.' : null;

export { money as formatFeeAmount };
