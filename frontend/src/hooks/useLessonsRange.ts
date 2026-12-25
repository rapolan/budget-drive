import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { lessonsApi } from '@/api';
import type { DateRange } from '@/utils/lessonsCalendar';

/**
 * The lessons of a range of days, for Lessons and Home alike (docs/ARCHITECTURE.md
 * §104, §105): one key and one shape, so both share the answers and everything
 * that refreshes ['lessons'] refreshes them. The answer carries its own dates.
 * `keepLast`: until the new range is here, the last one stays, under its dates.
 */
export function useLessonsRange(range: DateRange | null, { keepLast = false } = {}) {
  return useQuery({
    queryKey: ['lessons', 'range', range?.start, range?.end],
    queryFn: async () => ({ ...range!, lessons: (await lessonsApi.getByDateRange(range!.start, range!.end)).data ?? [] }),
    enabled: range !== null,
    placeholderData: keepLast ? keepPreviousData : undefined,
  });
}
