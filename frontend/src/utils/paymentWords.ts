import type { AdjustmentReasonCode, PaymentLine, ProgramType, FeeKind } from '@/types';
import { ADJUSTMENT_REASON_LABELS } from './adjustmentReasons';
import { FEE_NAMES } from './feeFlagLabels';
import { getPaymentMethodLabel } from './paymentMethods';
import { addCalendarDays, parseLocalDate } from './timeFormat';

/**
 * The words of the Payments page (docs/ARCHITECTURE.md §136). Every day is the
 * school's own YYYY-MM-DD already, and `today` is tenantNow.today.
 */

const inYear = (day: string, today: string): Intl.DateTimeFormatOptions => (day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' });

/** "Dec 21"; with the year when it is another one. */
export const shortDay = (day: string, today: string): string =>
  parseLocalDate(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...inYear(day, today) });

/** Above the payments of a day: "Today", "Yesterday", "Sunday, Dec 27". */
export const dayHeading = (day: string, today: string): string => {
  if (day === today) return 'Today';
  if (day === addCalendarDays(today, -1)) return 'Yesterday';
  return parseLocalDate(day).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', ...inYear(day, today) });
};

/** In a sentence, after an amount: "today", "yesterday", "on Dec 21". */
export const onDay = (day: string, today: string): string => {
  const heading = dayHeading(day, today);
  return heading === 'Today' || heading === 'Yesterday' ? heading.toLowerCase() : `on ${shortDay(day, today)}`;
};

const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);
/** In the middle of a sentence. A name keeps its capital. */
export const methodInWords = (method: string): string => (['cash', 'check', 'credit', 'debit', 'stripe_card'].includes(method) ? lower(getPaymentMethodLabel(method)) : getPaymentMethodLabel(method));
export const reasonInWords = (code: AdjustmentReasonCode): string => lower(ADJUSTMENT_REASON_LABELS[code] ?? code);

/** What a line is: "Cash", "No-show fee, cash", "Refund, cash", "Voided, wrong student", "Pending, check". */
export const lineWords = (line: Pick<PaymentLine, 'kind' | 'method' | 'reasonCode' | 'status' | 'feeKind'>): string => {
  if (line.kind === 'void') return line.reasonCode ? `Voided, ${reasonInWords(line.reasonCode)}` : 'Voided';
  if (line.kind === 'refund') return line.method ? `Refund, ${methodInWords(line.method)}` : 'Refund';
  const first = line.status === 'pending' ? 'Pending' : line.status === 'failed' ? 'Failed' : line.feeKind ? FEE_NAMES[line.feeKind] : null;
  if (!line.method) return first ?? 'Payment';
  return first ? `${first}, ${methodInWords(line.method)}` : getPaymentMethodLabel(line.method);
};

const PROGRAMS: Record<ProgramType, string> = { driver_training: 'Driving lessons', driver_education: 'Driver education' };
const TYPES: Record<string, string> = { package: 'Package', package_payment: 'Package', registration_fee: 'Registration fee', exam_fee: 'Exam fee', late_fee: 'Late fee', cancellation_fee: 'Cancellation fee' };

/** What a payment was for, as far as it is on record: a fee, or a program. Never one lesson (§85). */
export const paidFor = (payment: { feeKind?: FeeKind | null; paymentType: string; programType: ProgramType }): string => {
  if (payment.feeKind) return FEE_NAMES[payment.feeKind];
  const program = PROGRAMS[payment.programType] ?? payment.programType;
  const type = TYPES[payment.paymentType];
  return type ? `${type}, ${lower(program)}` : program;
};

export const count = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
