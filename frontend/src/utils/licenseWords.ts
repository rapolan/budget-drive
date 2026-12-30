import { computeLicenseStatus } from './licenseExpiry';
import { daysBetween, formatCalendarDate, toDateOnlyString } from './timeFormat';

export interface LicenseWords {
  number: string;
  /** About the expiry date. null: nothing at all is on file, which `number` says. */
  line: string | null;
  tone: 'plain' | 'warning' | 'danger';
}

/** An instructor's license or credential, in words: expiring soon with the days left (docs/ARCHITECTURE.md §28). */
export function licenseWords(number: string | null | undefined, expiration: string | Date | null | undefined, today: string | null): LicenseWords {
  const date = expiration ? toDateOnlyString(expiration) : null;
  const shown = number?.trim() || (date ? 'Number not on file' : 'Not on file');
  if (!date) return { number: shown, line: number?.trim() ? 'Expiry date not on file' : null, tone: 'danger' };
  // Without the school's day nothing is said about being valid.
  if (!today) return { number: shown, line: `Expiry date ${formatCalendarDate(date)}`, tone: number?.trim() ? 'plain' : 'danger' };

  const status = computeLicenseStatus(date, today);
  const day = formatCalendarDate(date);
  if (status === 'expired') return { number: shown, line: `Expired ${day}`, tone: 'danger' };
  if (status === 'expiring') {
    const days = daysBetween(today, date);
    return { number: shown, line: `Expires ${day}, ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`, tone: number?.trim() ? 'warning' : 'danger' };
  }
  return { number: shown, line: `Expires ${day}`, tone: number?.trim() ? 'plain' : 'danger' };
}
