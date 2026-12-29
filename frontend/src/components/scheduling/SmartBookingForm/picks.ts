import { useMemo, useRef } from 'react';
import { useQueries } from '@tanstack/react-query';
import { schedulingApi } from '@/api';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import type { RankedTimeSlot } from '@/types';
import { startTimes, type StartTime } from '@/utils/bookingTimes';
import type { Pickup } from '@/utils/studentPickupAddress';

/** The most that can be picked at once, for everybody (§129). The server takes more. */
export const MOST_AT_ONCE = 3;

/** A time that is picked, and everyone who is free then. */
export interface Picked {
  date: string;
  start: string;
  options: RankedTimeSlot[];
  instructorId: string;
  /** Moving a lesson: somebody chose this instructor, rather than the form. A new lesson always keeps who it is with (§130). */
  byHand: boolean;
  /** The details it was found with; null for a time that was clicked on a calendar. */
  foundWith: string | null;
  /** One of several can have a place of its own (§128). */
  pickup?: Pickup;
}

export const idOf = ({ date, start }: { date: string; start: string }) => `${date} ${start}`;
export const byDate = <T extends { date: string; start: string }>(a: T, b: T) => idOf(a).localeCompare(idOf(b));
export const slotOf = (pick: Picked) => pick.options.find((o) => o.instructorId === pick.instructorId);
export const sameOptions = (a: RankedTimeSlot[], b: RankedTimeSlot[]) =>
  a === b || (a.length === b.length && a.every((o, i) => o.instructorId === b[i].instructorId && o.proximityScore === b[i].proximityScore && o.endTimeLocal === b[i].endTimeLocal));

/** What a day was looked up with. */
interface Look {
  date: string;
  zip: string;
}
export interface DayAnswer {
  /** What is open next to what is picked; the picks themselves among it. The last answer while a new one loads. */
  times: StartTime[] | null;
  /** This is the answer for exactly what is picked now. */
  answered: boolean;
  failed: boolean;
}

/**
 * Asks the server which times still go together with what is picked: one search
 * for each day that has picks, with the picks (docs/ARCHITECTURE.md §128). Which
 * rules that takes is the server's to know; nothing here does. A pick with a
 * place of its own is looked up from there too, for the order of the instructors.
 */
export function usePickedDays({ picks, studentId, zip, zipOf, addressOf, duration, refused, clock, enabled }: {
  picks: Picked[];
  studentId: string;
  zip: string | null;
  zipOf: (pick: Picked) => string | null;
  addressOf: (pick: Picked) => string | null;
  duration: number;
  refused: string[];
  clock: SchoolClock;
  enabled: boolean;
}) {
  const looks: Look[] = [];
  for (const pick of zip ? [...picks].sort(byDate) : []) {
    for (const from of [zip!, zipOf(pick) ?? zip!]) {
      if (!looks.some((l) => l.date === pick.date && l.zip === from)) looks.push({ date: pick.date, zip: from });
    }
  }
  const pickedOn = (date: string) =>
    [...picks].sort(byDate).filter((p) => p.date === date).flatMap((p) => {
      const slot = slotOf(p);
      return slot ? [{ date, startTime: `${p.start}:00`, endTime: `${endOf(p.start, duration)}:00`, instructorId: p.instructorId, pickupAddress: addressOf(p) }] : [];
    });
  const queries = useQueries({
    queries: looks.map(({ date, zip: from }) => {
      const picked = pickedOn(date);
      return {
        // Under 'availability': whatever changes a lesson makes all of these old.
        queryKey: ['availability', 'booking', 'picked', studentId, from, duration, picked],
        queryFn: async () => (await schedulingApi.findRankedAvailableSlots({ studentId, pickupZip: from, duration, startDate: date, endDate: date, picked })).slots,
        enabled,
        staleTime: 60_000,
        retry: false,
      };
    }),
  });

  // What was last known of a day stays on the screen until the new answer is there.
  const last = useRef(new Map<string, RankedTimeSlot[]>());
  const about = (look: Look) => JSON.stringify([studentId, look.zip, duration, look.date]);
  looks.forEach((look, i) => {
    const { data } = queries[i];
    if (data) last.current.set(about(look), data);
  });
  const known = looks.map((look, i) => queries[i].data ?? last.current.get(about(look)));
  const { today, time } = clock;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the answers themselves, one by one
  const times = useMemo(() => known.map((slots) => slots && startTimes(slots, { today, time }, refused)), [...padded(known), today, time, refused]);

  const answerFor = (date: string, from: string | null): DayAnswer => {
    const i = looks.findIndex((l) => l.date === date && l.zip === from);
    const query = queries[i];
    if (!query) return { times: null, answered: false, failed: false };
    return { times: times[i] ?? null, answered: enabled && query.isSuccess && !query.isFetching, failed: query.isError && !query.isFetching };
  };
  return {
    /** From the place that all lessons share. */
    ofDay: (date: string) => answerFor(date, zip),
    from: answerFor,
    failed: queries.some((q) => q.isError && !q.isFetching),
    tryAgain: () => queries.forEach((q) => { if (q.isError) void q.refetch(); }),
    /** Changes with every answer. */
    version: queries.map((q) => `${q.dataUpdatedAt}${q.fetchStatus}`).join(),
  };
}

/** Each pick from two places at most: the list of what a memo depends on must not change its length. */
const padded = <T,>(list: T[]): (T | undefined)[] => Array.from({ length: 2 * MOST_AT_ONCE }, (_, i) => list[i]);

/** Wall-clock arithmetic within one day; the server's own end times are what is sent when booking. */
function endOf(start: string, minutes: number): string {
  const [h, m] = start.split(':').map(Number);
  const all = Math.min(h * 60 + m + minutes, 24 * 60 - 1);
  return `${String(Math.floor(all / 60)).padStart(2, '0')}:${String(all % 60).padStart(2, '0')}`;
}
