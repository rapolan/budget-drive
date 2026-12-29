import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { MoreBelow, useMoreBelow } from '@/components/common/MoreBelow';
import { format12Hour } from '@/utils/timeFormat';
import { LOOK } from './lessonLook';
import { pickupCity } from '@/utils/lessonsCalendar';
import {
  hourLabel,
  layoutDay,
  shortTime,
  stateWord,
  toMinutes,
  type GridBlock,
  type GridOpen,
  type HomeLesson,
  type LessonState,
  type OpenBlock,
} from '@/utils/homeDay';

interface DayGridProps {
  lessons: HomeLesson[];
  /** The school's time, HH:MM. */
  time: string;
  canMark: boolean;
  onOpen: (lesson: HomeLesson) => void;
  calendar: CalendarOptions;
  /**
   * Home's sizes (§104), drawn inside a card of its own: a day on a laptop, one
   * on a big monitor (with the pickup city), and Tomorrow under it. Absent:
   * Lessons' Day (§105), which is its own card.
   */
  home?: HomeSize;
}

type HomeSize = 'laptop' | 'monitor' | 'tomorrow';

interface CalendarOptions {
  /** What the list of lessons is called. */
  label: string;
  /** Rows to show even without a lesson. */
  instructors: { id: string; name: string }[];
  /** Whether `time` falls on the day shown. */
  isToday: boolean;
  open: OpenBlock[];
  onBook: (open: OpenBlock) => void;
  /** Hours to show also when nothing needs them: those of the day above, so the two line up. */
  hours?: { fromHour: number; toHour: number };
  selectedId?: string | null;
}

/** Lessons: a day of up to this many hours is drawn in the width there is. */
const FITS_HOURS = 13;

/**
 * Below this an hour is too narrow for a one-hour lesson's words, so the card
 * scrolls sideways. 8 AM to 9 PM fits from 1366px, also in 1600px's narrower
 * card, where a tall block has a second line for the state.
 */
const HOME_HOUR_PX: Record<HomeSize, number> = { laptop: 76, monitor: 56, tomorrow: 56 };
const HOME_BLOCK: Record<HomeSize, string> = { laptop: '[--block:50px]', monitor: '[--block:84px]', tomorrow: '[--block:44px]' };
/** Beside the hours: the instructors' names. */
const NAMES_PX = 124;

const BLOCK =
  'relative block h-full w-full overflow-hidden transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';

const isClosed = (state: LessonState) => state === 'cancelled' || state === 'no_show';

/**
 * A day, one row per instructor (docs/ARCHITECTURE.md §104, §105). The rows and hours
 * are a drawing. The lessons lie over it as one list in time order, so the Tab
 * key and a screen reader go through the day, not instructor by instructor.
 */
export const DayGrid: React.FC<DayGridProps> = ({ lessons, time, canMark, onOpen, calendar, home }) => {
  const { instructors, open } = calendar;
  const gap = home ? 4 : 5;
  const { rows, blocks, openings, ...needed } = useMemo(() => layoutDay(lessons, { instructors, open }), [lessons, instructors, open]);
  const fromHour = Math.min(needed.fromHour, calendar.hours?.fromHour ?? 24);
  const toHour = Math.max(needed.toHour, calendar.hours?.toHour ?? 0);
  const hours = Array.from({ length: toHour - fromHour }, (_, i) => fromHour + i);
  const percent = (minutes: number) => ((minutes - fromHour * 60) / (hours.length * 60)) * 100;

  const now = toMinutes(time);
  const showNow = calendar.isToday && now >= fromHour * 60 && now <= toHour * 60;

  const scrollRef = useRef<HTMLDivElement>(null);
  const nowRef = useRef<HTMLDivElement>(null);
  const more = useMoreBelow(scrollRef);
  // How many lessons lie past the right edge: a sideways scroll is easy to miss.
  const [later, setLater] = useState(0);
  const measure = useCallback(() => {
    const box = scrollRef.current;
    if (!box) return;
    const edge = box.getBoundingClientRect().right;
    setLater([...box.querySelectorAll('li')].filter((li) => li.getBoundingClientRect().left > edge - 40).length);
  }, []);
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, blocks]);

  // Late in a long day, open at the present instead of at 8 AM.
  useEffect(() => {
    const [box, line] = [scrollRef.current, nowRef.current];
    if (!box || !line) return;
    const at = line.offsetLeft + NAMES_PX;
    if (at > box.clientWidth * 0.8) box.scrollLeft = at - box.clientWidth / 2;
  }, []);

  /** Lanes above this row, in full rows' worth of blocks and gaps. */
  const lanesBefore = (row: number) => rows.slice(0, row).reduce((sum, r) => sum + r.lanes, 0);
  const top = ({ row, lane }: GridBlock | GridOpen) => {
    const above = lanesBefore(row) + lane;
    return `calc(var(--block) * ${above} + ${above * gap + row * (gap + 1) + gap + 1}px)`;
  };
  // Lessons: the rows grow into the height the card has, by the scroller's own size (§131).
  const allLanes = lanesBefore(rows.length);
  const block = home || allLanes === 0 ? undefined : `clamp(92px, calc((100cqh - ${38 + allLanes * gap + rows.length * (gap + 1)}px) / ${allLanes}), 140px)`;
  const rowHeight = (lanes: number) => `calc(var(--block) * ${lanes} + ${lanes * gap + gap + 1}px)`;

  // A stable sort: lessons at one time keep their own order, before an open one.
  const inOrder = [...blocks, ...openings].sort((a, b) => a.start - b.start);

  const minHour = home ? HOME_HOUR_PX[home] : hours.length > FITS_HOURS ? 72 : null;
  /** Only the first, noon and midnight are named in full. */
  const hourName = (hour: number, i: number) => (i === 0 || hour % 12 === 0 ? hourLabel(hour) : String(hour % 12));
  const doneOf = (instructorId: string) => {
    const counted = blocks.filter((b) => b.lesson.instructorId === instructorId && !isClosed(b.state));
    return counted.length > 0 ? `${counted.filter((b) => b.state === 'done').length} of ${counted.length} done` : home ? null : 'No lessons';
  };
  const box = (block: GridBlock | GridOpen) => ({
    top: top(block),
    left: `${percent(block.drawStart)}%`,
    width: `${((block.drawEnd - block.drawStart) / (hours.length * 60)) * 100}%`,
  });

  /** What stands in a lesson's block. */
  const words = ({ lesson, student, state, drawStart, drawEnd }: GridBlock) => {
    const length = drawEnd - drawStart;
    const short = length <= 60;
    // A low block has one line for the name and one for the rest.
    const low = home === 'laptop' || home === 'tomorrow';
    const quiet = state === 'done' ? 'text-tx-secondary' : '';
    const city = low || (short && !home) ? null : pickupCity(lesson.pickupAddress);
    const tag = state === 'mark' && canMark && short ? 'Mark' : stateWord(state, canMark);
    // No room for both: the hours above say when.
    const wordOnly = low && ((isClosed(state) && length <= 90) || (short && tag === 'To mark'));

    let when: React.ReactNode = shortTime(lesson.startTime);
    if (wordOnly) when = tag;
    else if (state !== 'done' && state !== 'upcoming') when = <>{when}{short && !low ? <span className="block text-[10px]">{tag}</span> : `, ${tag}`}</>;
    return (
      <>
        <span
          className={`${low || (home && short && city) ? 'block truncate' : 'line-clamp-2 break-words'} leading-[17px] ${
            isClosed(state) ? 'text-xs' : `text-sm ${state === 'done' ? 'font-medium text-tx-secondary' : 'font-semibold'}`
          }`}
        >
          {student}
        </span>
        <span data-testid="block-state" className={`block leading-[17px] ${low ? 'truncate' : ''} ${quiet} ${short ? 'text-[11px]' : 'text-xs tracking-tight'}`}>
          {state === 'done' && <Check aria-hidden="true" className="mr-0.5 inline h-3.5 w-3.5 align-[-2px]" />}
          {when}
        </span>
        {city && <span className={`block truncate text-xs leading-[17px] ${quiet}`}>{city}</span>}
      </>
    );
  };

  return (
    <div className={`flex flex-col px-4 pb-2.5 ${home ? `min-h-0 ${HOME_BLOCK[home]}` : 'page-card flex-1'}`}>
      {/* The hours and the names stay in view, whichever way it scrolls. */}
      <div className={`relative flex flex-col ${home ? 'min-h-0' : 'min-h-[320px] flex-[1_1_0px]'}`}>
        <div
          ref={scrollRef}
          onScroll={measure}
          className={`overflow-auto overscroll-x-contain [scroll-padding:42px_0_4px_132px] ${home ? 'min-h-0' : 'flex-1 [container-type:size]'}`}
          data-testid="day-grid"
        >
          <div className="flex" style={{ minWidth: minHour ? NAMES_PX + hours.length * minHour : undefined, '--block': block } as React.CSSProperties}>
            <div className={`sticky left-0 z-10 ${home ? 'w-[124px]' : 'w-[108px]'} shrink-0 bg-surface`} aria-hidden="true">
              <div className="sticky top-0 z-10 h-[38px] bg-surface" />
              {rows.map((row) => (
                <div
                  key={row.instructorId}
                  data-testid="grid-row"
                  className={`flex border-t border-edge text-[15px] font-semibold leading-tight text-tx-primary flex-col justify-center ${home ? 'pr-3' : 'pr-1'}`}
                  style={{ height: rowHeight(row.lanes) }}
                >
                  <span className={`min-w-0 ${home && home !== 'monitor' ? 'truncate' : 'line-clamp-2 break-words'}`} title={row.name}>{row.name}</span>
                  {home !== 'tomorrow' && doneOf(row.instructorId) && <span className="mt-1 text-[13px] font-normal text-tx-secondary">{doneOf(row.instructorId)}</span>}
                </div>
              ))}
            </div>

            <div className="relative min-w-0 flex-1">
              <div className="sticky top-0 z-[5] flex h-[38px] items-center bg-surface text-[13px] text-tx-secondary" aria-hidden="true">
                {hours.map((hour, i) => (
                  <span key={hour} className="min-w-0 flex-1 whitespace-nowrap">{hourName(hour, i)}</span>
                ))}
              </div>
              <div aria-hidden="true">
                {rows.map((row) => (
                  <div key={row.instructorId} className="border-t border-edge" style={{ height: rowHeight(row.lanes) }} />
                ))}
              </div>
              {showNow && (
                <div
                  ref={nowRef}
                  data-testid="now-line"
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 top-[34px] w-0.5 -translate-x-1/2 bg-primary"
                  style={{ left: `${percent(now)}%` }}
                />
              )}
              <ol aria-label={calendar.label} className="absolute inset-x-0 bottom-0 top-[38px]">
                {inOrder.map((block) => {
                  if ('open' in block) {
                    const { start, end } = block.open;
                    return (
                      <li key={`${block.open.instructorId}-${start}`} className="absolute h-[var(--block)] pr-1" style={box(block)}>
                        <button
                          type="button"
                          onClick={() => calendar.onBook(block.open)}
                          aria-label={`Open time, ${format12Hour(start)} to ${format12Hour(end)}, ${block.instructor}. Book it`}
                          className={`${BLOCK} rounded-xl border border-dashed border-primary/60 bg-surface ${home ? 'px-2.5 text-left' : 'px-1.5'} text-[13px] font-semibold leading-tight text-primary hover:bg-accent-soft`}
                        >
                          <span aria-hidden="true">+ </span>
                          <span>{shortTime(start)} open</span>
                        </button>
                      </li>
                    );
                  }
                  const { lesson, student, instructor, state, start, end, drawStart, drawEnd } = block;
                  const word = stateWord(state, canMark);
                  const widened = drawEnd - drawStart > end - start;
                  const selected = calendar.selectedId === lesson.id;
                  const short = drawEnd - drawStart <= 60;
                  return (
                    <li key={lesson.id} className="absolute h-[var(--block)] pr-1" style={box(block)}>
                      <button
                        type="button"
                        onClick={() => onOpen(block)}
                        data-state={state}
                        data-lesson={lesson.id}
                        title={student}
                        aria-current={selected || undefined}
                        aria-label={`${student}, ${format12Hour(lesson.startTime)} to ${format12Hour(lesson.endTime)}, ${instructor}, ${word.toLowerCase()}`}
                        className={`${BLOCK} rounded-xl border text-left hover:brightness-95 ${
                          short ? 'px-[5px] tracking-tighter' : home ? 'px-2.5' : 'px-2'
                        } ${LOOK[state]} ${selected ? 'shadow-[0_0_0_3px_var(--color-primary)]' : ''}`}
                      >
                        {words(block)}
                        {/* The real length of a lesson drawn wider than it is. */}
                        {widened && (
                          <span
                            data-testid="real-length"
                            aria-hidden="true"
                            className="absolute bottom-0 h-[3px] bg-current"
                            style={{ left: `${((start - drawStart) / (drawEnd - drawStart)) * 100}%`, width: `${((end - start) / (drawEnd - drawStart)) * 100}%` }}
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        </div>
        {more && <MoreBelow />}
      </div>
      {later > 0 && (
        <div className="-mb-1.5 flex shrink-0 justify-end" aria-hidden="true">
          <Button
            variant="ghost"
            tabIndex={-1}
            onClick={() => scrollRef.current?.scrollTo({ left: scrollRef.current.scrollWidth, behavior: 'smooth' })}
          >
            {later} later {later === 1 ? 'lesson' : 'lessons'}
            <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
};
