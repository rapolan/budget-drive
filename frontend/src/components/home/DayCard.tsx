import React, { useEffect, useRef } from 'react';
import { Button } from '@/components/common/Button';
import { datesOf, longDay, weekOf } from '@/utils/lessonsCalendar';
import { WeekStrip } from './WeekStrip';

interface DayCardProps {
  /** The day in the card. */
  shown: string;
  today: string;
  /** Another day is on its way; until it is here this one stays. */
  waiting: boolean;
  countOf: (date: string) => number | null;
  onPick: (date: string) => void;
  onStep: (by: -1 | 1) => void;
  onToday: () => void;
  /** Goes up when the button that chose this day goes away with it: then the focus moves to the day's own button. */
  follow: number;
  /** Beside the name of the day. */
  note?: string;
  children: React.ReactNode;
}

/**
 * Home's day from 1024px up (docs/ARCHITECTURE.md §104): the week, and one day
 * of it. The page title always means today, so any other day is named here.
 */
export const DayCard: React.FC<DayCardProps> = ({ shown, today, waiting, countOf, onPick, onStep, onToday, follow, note, children }) => {
  const ref = useRef<HTMLElement>(null);
  const followed = useRef(follow);
  useEffect(() => {
    if (waiting || followed.current === follow) return;
    followed.current = follow;
    ref.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }, [follow, waiting, shown]);

  const name = shown === today ? 'Today' : longDay(shown);
  return (
    <section ref={ref} aria-label={name} aria-busy={waiting || undefined} className="page-card flex min-h-0 min-w-0 flex-col">
      <WeekStrip dates={datesOf(weekOf(shown))} shown={shown} today={today} countOf={countOf} onPick={onPick} onStep={onStep} />
      <div className="flex shrink-0 items-center gap-x-3 px-4">
        <h2 className={shown === today ? 'sr-only' : 'pt-2 text-lg font-semibold leading-6 tracking-[-0.01em] text-tx-primary'}>{name}</h2>
        {note && <p className="pt-2 text-sm leading-6 text-tx-secondary">{note}</p>}
        {shown !== today && (
          // A full-size button in a low row: a laptop has no height to spare.
          <Button variant="secondary" onClick={onToday} className="relative z-20 -mb-3 ml-auto !text-tx-primary">
            Today
          </Button>
        )}
      </div>
      {children}
    </section>
  );
};
