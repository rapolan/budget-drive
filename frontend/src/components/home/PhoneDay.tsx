import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { HeadingButton, HomeSection } from './ListCard';
import { sharedProgress, stateWord, type DayGroups, type HomeLesson } from '@/utils/homeDay';
import { format12Hour } from '@/utils/timeFormat';

/** Today on a phone (docs/ARCHITECTURE.md §104): what is going on, and the rest of the day in lines that open. */

const RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary';
export const ROW = `flex min-h-[52px] w-full min-w-0 items-center gap-x-3 px-4 py-2 text-left ${RING}`;

type Open = (lesson: HomeLesson) => void;
const lessons = (n: number) => `${n} ${n === 1 ? 'lesson' : 'lessons'}`;
/** "1 lesson, 7:00 PM", "4 lessons, from 4:30 PM" */
export const howMany = (n: number, first: string, before: string) => `${lessons(n)}, ${n === 1 ? '' : `${before} `}${format12Hour(first)}`;

/** Lessons as rows, in time order: with their time where they don't share one, and their state where it isn't plain. */
const Rows: React.FC<{ label: string; items: HomeLesson[]; time?: boolean; state?: boolean; onOpen: Open }> = ({ label, items, time, state, onOpen }) => (
  <ol aria-label={label} className="divide-y divide-edge border-t border-edge">
    {items.map((item) => (
      <li key={item.lesson.id}>
        <button type="button" data-lesson={item.lesson.id} onClick={() => onOpen(item)} className={`${ROW} flex-wrap !gap-x-2`}>
          {time && <span className="w-[4.6rem] shrink-0 text-sm text-tx-secondary">{format12Hour(item.lesson.startTime)}</span>}{time && ' '}
          {/* Large text: the state, then the name, takes a line of its own. */}
          <span className="min-w-0 flex-[1_1_6rem]">
            <span className="block break-words text-[0.9375rem] font-semibold leading-snug text-tx-primary">{item.student}</span>{' '}
            <span className="block break-words text-sm text-tx-secondary">{item.instructor}</span>
          </span>
          {state && ' '}
          {state && <span className="ml-auto text-sm font-medium text-tx-secondary">{stateWord(item.state, false)}</span>}
        </button>
      </li>
    ))}
  </ol>
);

const Arrow: React.FC<{ open: boolean }> = ({ open }) => (
  <ChevronDown aria-hidden="true" className={`h-[18px] w-[18px] shrink-0 text-tx-primary ${open ? 'rotate-180' : ''}`} />
);

interface NowCardProps {
  groups: DayGroups;
  time: string;
  /** "Next at 2:45 PM" is open. */
  nextOpen: boolean;
  onNextOpen: (open: boolean) => void;
  onOpen: Open;
}

/** The lessons going on now, as tiles, and the next ones under them; or the next ones as tiles. */
export const NowCard: React.FC<NowCardProps> = ({ groups: { now, next }, time, nextOpen, onNextOpen, onOpen }) => {
  const tiles = now.length > 0 ? now : next;
  const title = now.length > 0 ? 'Now' : next.length > 0 ? 'Next' : 'No more lessons today';
  const passed = sharedProgress(now, time);
  const until = (item: HomeLesson) => `until ${format12Hour(item.lesson.endTime)}`;
  const aside = passed !== null ? until(now[0]) : now.length === 0 && next.length > 0 ? `at ${format12Hour(next[0].lesson.startTime)}` : null;
  const nextTitle = next.length > 0 ? `Next at ${format12Hour(next[0].lesson.startTime)}` : '';

  return (
    <section aria-label={title} className="page-card overflow-hidden">
      <div className={`px-4 pt-3 ${tiles.length > 0 ? '' : 'pb-3'}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 tabIndex={-1} className="rounded text-lg font-semibold tracking-[-0.01em] text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{title}</h2>
          {aside && <p className="text-sm text-tx-secondary">{aside}</p>}
        </div>
        {passed !== null && (
          <div data-testid="now-bar" aria-hidden="true" className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface3">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(passed * 100)}%` }} />
          </div>
        )}
      </div>
      {tiles.length > 0 && (
        // Two in a row. A tile is never narrower than the longest word in it, so
        // one with a long name takes a row of its own.
        <ul aria-label={title} className="flex flex-wrap gap-2 px-3 pb-3 pt-3">
          {tiles.map((item) => (
            <li key={item.lesson.id} className="flex max-w-full flex-[1_1_calc(50%-4px)]">
              <button
                type="button"
                data-lesson={item.lesson.id}
                onClick={() => onOpen(item)}
                className={`flex min-h-[60px] w-full flex-col rounded-2xl bg-accent-soft px-3 py-2 text-left ${RING}`}
              >
                <span className="block break-words text-base font-semibold leading-snug text-tx-primary">{item.student}</span>{' '}
                <span className="block break-words text-sm text-tx-secondary">{item.instructor}</span>
                {now.length > 0 && passed === null && ' '}
                {now.length > 0 && passed === null && <span className="block text-sm text-tx-secondary">{until(item)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {now.length > 0 && next.length > 0 && (
        <>
          <button type="button" aria-expanded={nextOpen} onClick={() => onNextOpen(!nextOpen)} className={`${ROW} justify-between pb-3`}>
            <span className="min-w-0">
              <span className="block text-base font-semibold leading-snug text-tx-primary">{nextTitle}</span>{' '}
              {!nextOpen && <span className="block break-words text-sm text-tx-secondary">{next.map((l) => l.student).join(', ')}</span>}
            </span>
            <Arrow open={nextOpen} />
          </button>
          {nextOpen && <Rows label={nextTitle} items={next} onOpen={onOpen} />}
        </>
      )}
    </section>
  );
};

const earlierWords = (items: HomeLesson[]) => {
  const count = (state: HomeLesson['state'], one: string, many = one) => {
    const n = items.filter((l) => l.state === state).length;
    return n > 0 && `${n} ${n === 1 ? one : many}`;
  };
  return [count('done', 'done'), count('mark', 'to mark'), count('no_show', 'no-show', 'no-shows'), count('cancelled', 'cancelled')].filter(Boolean).join(', ');
};

const LineWords: React.FC<{ name: string; detail: string }> = ({ name, detail }) => (
  <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
    <span className="text-base font-semibold text-tx-primary">{name}</span>{' '}
    <span className="text-sm text-tx-secondary">{detail}</span>
  </span>
);

interface RestOfDayProps {
  groups: DayGroups;
  laterOpen: boolean;
  earlierOpen: boolean;
  onLaterOpen: (open: boolean) => void;
  onEarlierOpen: (open: boolean) => void;
  onOpen: Open;
  /** The next day with lessons. Without `onOpen` it is only read. */
  nextDay: { name: string; detail: string; onOpen?: () => void } | null;
  /** Under the lines: the next day could not be loaded. */
  problem?: React.ReactNode;
  /** Absent for whoever has no Lessons page. */
  onOpenCalendar?: () => void;
}

/** Later, Earlier and the next day, a line each. A line without lessons is left out. */
export const RestOfDay: React.FC<RestOfDayProps> = ({ groups: { later, earlier }, laterOpen, earlierOpen, onLaterOpen, onEarlierOpen, onOpen, nextDay, problem, onOpenCalendar }) => (
  <HomeSection title="Rest of the day" aside={onOpenCalendar && <HeadingButton onClick={onOpenCalendar}>Open calendar</HeadingButton>}>
    {(later.length > 0 || earlier.length > 0 || nextDay || problem) && (
      <div className="page-card divide-y divide-edge overflow-hidden">
        {later.length > 0 && (
          <div>
            <button type="button" aria-expanded={laterOpen} onClick={() => onLaterOpen(!laterOpen)} className={ROW}>
              <LineWords name="Later" detail={howMany(later.length, later[0].lesson.startTime, 'from')} />
              <Arrow open={laterOpen} />
            </button>
            {laterOpen && <Rows label="Later" items={later} time onOpen={onOpen} />}
          </div>
        )}
        {earlier.length > 0 && (
          <div>
            <button type="button" aria-expanded={earlierOpen} onClick={() => onEarlierOpen(!earlierOpen)} className={ROW}>
              <LineWords name="Earlier" detail={earlierWords(earlier)} />
              <Arrow open={earlierOpen} />
            </button>
            {earlierOpen && <Rows label="Earlier" items={earlier} time state onOpen={onOpen} />}
          </div>
        )}
        {nextDay &&
          (nextDay.onOpen ? (
            <button type="button" onClick={nextDay.onOpen} className={ROW}>
              <LineWords name={nextDay.name} detail={nextDay.detail} />
              <ChevronRight aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-tx-primary" />
            </button>
          ) : (
            <p className={ROW}>
              <LineWords name={nextDay.name} detail={nextDay.detail} />
            </p>
          ))}
        {problem}
      </div>
    )}
  </HomeSection>
);
