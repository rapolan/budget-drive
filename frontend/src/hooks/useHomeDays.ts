import { useState } from 'react';
import type { Lesson } from '@/types';
import { addCalendarDays, toDateOnlyString } from '@/utils/timeFormat';
import { covers, datesOf, takesPlace, weekOf } from '@/utils/lessonsCalendar';
import { useLessonsRange } from './useLessonsRange';

const DAYS_AHEAD = 7;

/** How many lessons a day has, by the title's rule: not the cancelled and no-show ones. */
export const countOn = (lessons: Lesson[], date: string) => lessons.filter((l) => takesPlace(l) && toDateOnlyString(l.date) === date).length;

/**
 * The days Home shows (docs/ARCHITECTURE.md §104): today, the day in the card,
 * and the next one with lessons. Every date comes from the school's `today`.
 */
export function useHomeDays(today: string | null, { calendar, ahead }: { calendar: boolean; ahead: boolean }) {
  /** null: today, also after midnight. */
  const [picked, setPicked] = useState<string | null>(null);
  // A picked day that has become today is today from then on.
  if (picked !== null && picked === today) setPicked(null);
  // A phone has no strip: it only ever shows today.
  const date = (calendar ? picked : null) ?? today;

  const todayQuery = useLessonsRange(today ? weekOf(today) : null);
  const shownQuery = useLessonsRange(date ? weekOf(date) : null, { keepLast: true });

  // Until the week asked for is here the last day stays, under its own name,
  // as in Lessons: what is loaded carries its own dates.
  const got = shownQuery.data;
  const [settled, setSettled] = useState<string | null>(null);
  const here = Boolean(date && got && covers(got, { start: date, end: date }));
  if (here && settled !== date) setSettled(date);
  const waiting = !here && shownQuery.isPlaceholderData && Boolean(got && settled && covers(got, { start: settled, end: settled }));
  const shown = waiting ? settled : date;

  // The next day with lessons: from this week when it can be, so that a week is
  // only ever asked for when it is needed.
  const thisWeek = todayQuery.data;
  const coming = ahead && today ? datesOf({ start: addCalendarDays(today, 1), end: addCalendarDays(today, DAYS_AHEAD) }) : [];
  const firstIn = (lessons: Lesson[] | undefined) => (lessons ? coming.find((d) => countOn(lessons, d) > 0) : undefined);
  const inThisWeek = firstIn(thisWeek?.lessons);
  const nextQuery = useLessonsRange(coming.length > 0 && thisWeek && !inThisWeek ? weekOf(coming[coming.length - 1]) : null);
  const next = inThisWeek ?? firstIn(nextQuery.data?.lessons) ?? null;

  return {
    todayQuery,
    shownQuery,
    nextQuery,
    /** The day asked for, and the one in the card: the strip shows its week. */
    date,
    shown,
    /** Another day was asked for and is on its way. */
    waiting,
    /** The lessons of the week shown, once they are here. */
    shownLessons: here || waiting ? got!.lessons : undefined,
    /** The next day with lessons, at most seven days ahead, and the lessons of its week. */
    next,
    nextLessons: inThisWeek ? thisWeek?.lessons : nextQuery.data?.lessons,
    pick: setPicked,
    step: (by: -1 | 1) => date && setPicked(addCalendarDays(date, 7 * by)),
  };
}
