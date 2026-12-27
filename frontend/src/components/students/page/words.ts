import type { Payment } from '@/types';
import { dayWords, dollars } from '@/utils/studentCards';
import { addCalendarDays, schoolDayOf, toDateOnlyString } from '@/utils/timeFormat';

/** The last payment that still counts: not voided, and not all given back. */
const lastPaid = (payments: Payment[] | undefined) =>
  payments?.find((p) => p.status === 'confirmed' && p.displayStatus !== 'voided' && p.displayStatus !== 'refunded');
export const lastPaidWords = (payments: Payment[] | undefined, today: string): string | null => {
  const last = lastPaid(payments);
  return last ? `${dayWords(toDateOnlyString(last.date), today)}, ${dollars(Number(last.amount))}` : null;
};

/** "today", "yesterday", "Dec 1" */
export function agoWords(instant: Date | string, today: string, timezone: string): string {
  const on = schoolDayOf(instant, timezone);
  return on === today ? 'today' : on === addCalendarDays(today, -1) ? 'yesterday' : dayWords(on, today);
}
