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
}

/**
 * The times that can still be booked in `range` (docs/ARCHITECTURE.md §105): one
 * find-slots call for all its days and instructors. find-slots overlooks
 * approved time off, so that is read too, for the instructors it named.
 * All or nothing: if any part fails there are no times, never doubtful ones.
 */
export function useOpenTimes({ enabled, range, lessons, clock }: {
  enabled: boolean;
  range: DateRange | null;
  /** The range's lessons, once they are here. */
  lessons: Lesson[] | undefined;
  clock: SchoolClock;
}): OpenTimes {
  const { today } = clock;
  const from = range && today && range.start < today ? today : range?.start;
  const asking = Boolean(enabled && range && today && from && from <= range.end);

  const settings = useQuery({
    queryKey: ['scheduling-settings'],
    queryFn: () => schedulingApi.getSchedulingSettings(),
    enabled: asking,
  });
  const duration = Number(settings.data?.defaultLessonDuration) || 0;

  // find-slots reads the school's day of each instant, so it can answer for a
  // day too many at either end; bookableTimes keeps to the range.
  const slots = useQuery({
    queryKey: [...OPEN_TIMES_KEY, from, range?.end, duration],
    queryFn: () => schedulingApi.findAvailableSlots({ startDate: `${from}T00:00:00Z`, endDate: `${range!.end}T23:59:59Z`, duration }),
    enabled: asking && duration > 0,
    placeholderData: keepPreviousData,
  });

  const named = [...new Set((slots.data ?? []).map((s) => s.instructorId))].sort();
  const timeOff = useQueries({
    queries: named.map((id) => ({
      queryKey: ['time-off', id],
      queryFn: () => schedulingApi.getInstructorTimeOff(id),
      enabled: asking,
    })),
  });

  if (!asking) return { times: [], failed: false };
  if (settings.isError || slots.isError || timeOff.some((q) => q.isError)) return { times: [], failed: true };
  if (!slots.data || !lessons || timeOff.some((q) => !q.data)) return { times: [], failed: false };
  return {
    times: bookableTimes(slots.data, {
      lessons,
      timeOff: timeOff.flatMap((q) => q.data ?? []),
      buffer: Number(settings.data?.bufferTimeBetweenLessons) || 0,
      range: range!,
      clock,
    }),
    failed: false,
  };
}
