import type { DateRangeValue } from '@/components/common';

/**
 * What the Payments page's date filter is asking for. One function decides
 * it, so the period totals and the CSV export always cover the same period.
 *
 * - all:   no date limits (the All Time chip) - an explicit choice, never
 *          what a missing date turns into.
 * - dates: a complete range, both days included.
 * - none:  nothing to ask the server for yet; `message` says why.
 */
export type PaymentPeriod =
  | { kind: 'all' }
  | { kind: 'dates'; start: string; end: string }
  | { kind: 'none'; message: string };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function resolvePaymentPeriod({ start, end, preset }: DateRangeValue): PaymentPeriod {
  if (preset === 'all') return { kind: 'all' };
  if (!DATE_ONLY.test(start) || !DATE_ONLY.test(end)) {
    return { kind: 'none', message: 'Choose a start and end date' };
  }
  // YYYY-MM-DD text sorts in date order.
  if (end < start) return { kind: 'none', message: 'The end date is before the start date' };
  return { kind: 'dates', start, end };
}
