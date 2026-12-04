import type { ArchiveReadyEntry } from '@/api/students';
import { formatShortDate } from '@/utils/timeFormat';
import { getCloseOutReasonLabel } from '@/utils/closeOutReasons';

const REASON_LABEL: Record<ArchiveReadyEntry['reason'], string> = {
  permit_expired: 'Permit expired',
  inactivity: 'No activity',
  de_year_end: 'DE completed',
  withdrawn: 'Withdrawn',
  closed_out: 'Closed out',
};

/**
 * The "why" line for a worklist row. Withdrawn and closed-out rows name the
 * reason (§67): "Withdrawn Mar 3 - Moved away, 90+ days ago" and
 * "Closed out Dec 3 - Moved away - balance settled" (only students who owe
 * nothing are ever listed). Dates are school-local strings from the server.
 */
export function archiveReasonText(entry: ArchiveReadyEntry): string {
  const date = formatShortDate(entry.reasonDate);
  if (entry.reason === 'withdrawn') {
    const why = entry.withdrawnReason?.trim() ? ` - ${entry.withdrawnReason.trim()}` : '';
    return `Withdrawn ${date}${why}, ${entry.graceDays ?? 90}+ days ago`;
  }
  if (entry.reason === 'closed_out') {
    return `Closed out ${date} - ${getCloseOutReasonLabel(entry.closeOutReasonCode)} - balance settled`;
  }
  return `${REASON_LABEL[entry.reason]} - ${date}`;
}
