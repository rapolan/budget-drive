import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { schedulingApi } from '@/api';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { firstLook, nextLook, startTimes, stillToCome, type StartTime } from '@/utils/bookingTimes';
import { covers, weekOf, type DateRange } from '@/utils/lessonsCalendar';
import { addCalendarDays } from '@/utils/timeFormat';

/** What the open times depend on. Anything else can change without searching again. */
export interface Search {
  studentId: string;
  pickupZip: string | null;
  duration: number;
  /** '' is any instructor. */
  instructorId: string;
}

/** Where it is: a week (its Sunday), or the first open time from a day on, looked for in a range. */
type At = { week: string } | { from: string; range: DateRange };

export interface Shown {
  /** Sunday to Saturday; null when nothing was found in the whole range. */
  week: DateRange | null;
  /** The first open time that was looked for is on this day. */
  opensOn?: string;
  /** What was searched. */
  range: DateRange;
  times: StartTime[];
  /** Instructors nobody could check. */
  failed: number;
}

/**
 * The open times of the booking form, a week at a time (docs/ARCHITECTURE.md
 * §117). It asks for two weeks at once, so the first steps need no request, and
 * for one week after that. Each answer belongs to its own question (the query
 * key), so one that comes late can't take the place of a newer one; until the
 * new one is there, the last times stay (`shown`) and `busy` says so.
 */
export function useBookingTimes({ search, refused, excludeLessonId, clock, startOn, enabled }: {
  search: Search;
  /** Times the server refused (slotKey): never offered again, whatever it finds. */
  refused: string[];
  excludeLessonId?: string;
  clock: SchoolClock;
  /** The day to start looking from; without one, the school's today. */
  startOn?: string;
  enabled: boolean;
}) {
  const { today } = clock;
  const [at, setAt] = useState<At | null>(startOn ? { week: weekOf(startOn).start } : null);
  /** Ranges asked for so far: a week inside one of them needs no search of its own. */
  const [looks, setLooks] = useState<DateRange[]>([]);

  const first = useRef<{ from: string; range: DateRange } | null>(null);
  if (!first.current && today && !startOn) first.current = { from: today, range: firstLook(today, today) };
  const now = at ?? first.current;

  const rangeFor = (week: string): DateRange | null => {
    const left = today && stillToCome(weekOf(week), today);
    if (!left) return null;
    return [...(first.current ? [first.current.range] : []), ...looks].find((look) => covers(look, left)) ?? left;
  };
  const range = !now ? null : 'week' in now ? rangeFor(now.week) : now.range;

  const { studentId, pickupZip, duration, instructorId } = search;
  const asking = Boolean(enabled && range && studentId && pickupZip);
  const query = useQuery({
    // Under 'availability': whatever changes a lesson makes all of these old.
    queryKey: ['availability', 'booking', studentId, pickupZip, duration, instructorId, excludeLessonId, range?.start, range?.end],
    queryFn: async () => {
      const { slots, failedInstructors } = await schedulingApi.findRankedAvailableSlots({
        studentId,
        pickupZip: pickupZip!,
        duration,
        startDate: range!.start,
        endDate: range!.end,
        instructorId: instructorId || undefined,
        excludeLessonId,
      });
      return { slots, failed: failedInstructors.length, range: range! };
    },
    enabled: asking,
    placeholderData: keepPreviousData,
    // Back to a week seen a moment ago: no second request.
    staleTime: 60_000,
    // The person is told, and tries again themselves.
    retry: false,
  });

  const { data } = query;
  const times = useMemo(() => (data ? startTimes(data.slots, clock, refused) : []), [data, clock, refused]);
  const answered = asking && Boolean(data) && !query.isPlaceholderData;

  const last = useRef<(Shown & { studentId: string }) | null>(null);
  // Another student's times are never on the screen, not even while theirs load.
  if (last.current && last.current.studentId !== studentId) last.current = null;
  if (answered && data && now) {
    const opening = 'from' in now ? times.find((t) => t.date >= now.from) : undefined;
    const week = 'week' in now ? weekOf(now.week) : opening ? weekOf(opening.date) : null;
    last.current = { week, opensOn: opening?.date, range: data.range, times, failed: data.failed, studentId };
  }
  const shown = last.current;

  const target = now && 'week' in now ? weekOf(now.week) : (shown?.week ?? null);
  const goTo = (week: string) => setAt({ week });
  const look = (from: string, to: DateRange) => {
    setLooks((before) => [...before, to]);
    setAt({ from, range: to });
  };

  return {
    shown,
    /** The week that was asked for, which `shown` may not be yet. */
    target,
    /** An answer for exactly these details is here. */
    answered: answered && !query.isFetching,
    busy: asking && query.isFetching,
    failedToLoad: asking && query.isError && !query.isFetching,
    tryAgain: () => void query.refetch(),
    /** No week that is all in the past. */
    canGoBack: Boolean(today && target && stillToCome(weekOf(addCalendarDays(target.start, -7)), today)),
    step: (by: -1 | 1) => target && goTo(addCalendarDays(target.start, by * 7)),
    goTo: (date: string) => goTo(weekOf(date).start),
    /** The first open time after what is on the screen: from what is known already, or eight weeks further. */
    lookAhead: () => {
      if (!shown) return;
      const end = shown.week?.end ?? shown.range.end;
      const later = shown.times.find((t) => t.date > end);
      if (later) goTo(weekOf(later.date).start);
      else look(addCalendarDays(end, 1), nextLook(end > shown.range.end ? end : shown.range.end));
    },
    /** The first open time after a day, wherever that is: in what was searched already, or in two weeks from there. */
    nextAfter: (date: string) => {
      const from = addCalendarDays(date, 1);
      const known = [...(first.current ? [first.current.range] : []), ...looks].find((to) => covers(to, { start: from, end: from }));
      if (known) setAt({ from, range: known });
      else look(from, firstLook(from, today ?? from));
    },
    /** From the day after a lesson that was just booked. */
    startAfter: (date: string) => {
      const from = addCalendarDays(date, 1);
      look(from, firstLook(from, today ?? from));
    },
  };
}
