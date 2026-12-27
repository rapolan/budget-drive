import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { schedulingApi } from '@/api';
import type { Lesson } from '@/types';
import { bookableTimes, type DateRange, type OpenTime } from '@/utils/lessonsCalendar';
import type { SchoolClock } from './useSchoolClock';

/** Marking or cancelling a lesson can free a time; booking invalidates all of 'availability'. */
export const OPEN_TIMES_KEY = ['availability', 'open-times'] as const;

interface OpenTimes {
  times: OpenTime[];
  failed: boolean;
  /** `times` is the whole answer for this range: a day without any really has none. */
  loaded: boolean;
}

/**
 * The times that can still be booked in `range` (docs/ARCHITECTURE.md §105): one
 * find-slots call for all its days and instructors. find-slots already leaves
 * out what can't be booked (§106); bookableTimes checks again, so approved
 * time off is read too, for the instructors it named.
 * All or nothing: if any part fails there are no times, never doubtful ones.
 */
export function useOpenTimes({ enabled, range, lessons, clock, keepFor = 0 }: {
  enabled: boolean;
  range: DateRange | null;
  /** The range's lessons, once they are here. */
  lessons: Lesson[] | undefined;
  clock: SchoolClock;
  /**
   * How long an answer is good for while the page stays open, in ms. Opening the
   * page always asks: hours, time off, cars and settings are changed elsewhere.
   */
  keepFor?: number;
}): OpenTimes {
  const { today } = clock;
  const from = range && today && range.start < today ? today : range?.start;
  const asking = Boolean(enabled && range && today && from && from <= range.end);

  const fresh = { staleTime: keepFor, refetchOnMount: 'always' } as const;

  const settings = useQuery({
    queryKey: ['scheduling-settings'],
    queryFn: () => schedulingApi.getSchedulingSettings(),
    enabled: asking,
    ...fresh,
  });
  const duration = Number(settings.data?.defaultLessonDuration) || 0;

  // find-slots reads only the days written here (§106).
  const slots = useQuery({
    queryKey: [...OPEN_TIMES_KEY, from, range?.end, duration],
    queryFn: () => schedulingApi.findAvailableSlots({ startDate: `${from}T00:00:00Z`, endDate: `${range!.end}T23:59:59Z`, duration }),
    enabled: asking && duration > 0,
    placeholderData: keepPreviousData,
    ...fresh,
  });

  const named = [...new Set((slots.data ?? []).map((s) => s.instructorId))].sort();
  const timeOff = useQueries({
    queries: named.map((id) => ({
      queryKey: ['time-off', id],
      queryFn: () => schedulingApi.getInstructorTimeOff(id),
      enabled: asking,
      ...fresh,
    })),
  });

  if (!asking) return { times: [], failed: false, loaded: false };
  if (settings.isError || slots.isError || timeOff.some((q) => q.isError)) return { times: [], failed: true, loaded: false };
  if (!slots.data || !lessons || timeOff.some((q) => !q.data)) return { times: [], failed: false, loaded: false };
  return {
    times: bookableTimes(slots.data, {
      lessons,
      timeOff: timeOff.flatMap((q) => q.data ?? []),
      buffer: Number(settings.data?.bufferTimeBetweenLessons) || 0,
      range: range!,
      clock,
    }),
    failed: false,
    // Until then these are the last range's times, less the days it didn't have.
    loaded: !slots.isPlaceholderData,
  };
}
