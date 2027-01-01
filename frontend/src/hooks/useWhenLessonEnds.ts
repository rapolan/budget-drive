import { useEffect, useRef } from 'react';
import { useSchoolClock } from './useSchoolClock';

/**
 * A lesson that ends while a page is open has to be marked from that minute on:
 * the server decides, so ask it again (docs/ARCHITECTURE.md §108). `endsAt`: the
 * school's time today (HH:MM:SS) as the last answer had it. While the answer stays
 * the same it is asked again every minute.
 */
export function useWhenLessonEnds(endsAt: string | null | undefined, refresh: () => void) {
  const { time } = useSchoolClock();
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (endsAt && time >= endsAt.slice(0, 5)) latest.current();
  }, [time, endsAt]);
}
