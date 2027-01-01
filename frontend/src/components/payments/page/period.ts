import type { DateRangePreset, DateRangeValue } from '@/components/common/DateRangeFilter';
import type { TenantNow } from '@/types';

/** The periods of the Payments page, in the words of the list (docs/ARCHITECTURE.md §136). */
export const PERIODS: readonly (readonly [DateRangePreset, string])[] = [
  ['today', 'Today'],
  ['this_week', 'This week'],
  ['this_month', 'This month'],
  ['all', 'All time'],
  ['custom', 'Choose dates'],
];

/** The school's own days of a period. Of "Choose dates" those that were there already. */
export function rangeOf(preset: DateRangePreset, now: TenantNow, from?: DateRangeValue): DateRangeValue {
  const days = {
    today: [now.today, now.today],
    this_week: [now.weekStart, now.weekEnd],
    this_month: [now.monthBoundaries.start, now.monthBoundaries.end],
    all: ['', ''],
    custom: [from?.start ?? '', from?.end ?? ''],
  }[preset];
  return { start: days[0], end: days[1], preset };
}
