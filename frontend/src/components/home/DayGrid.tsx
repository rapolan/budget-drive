import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { format12Hour } from '@/utils/timeFormat';
import {
  hourLabel,
  layoutDay,
  shortTime,
  stateWord,
  toMinutes,
  type GridBlock,
  type HomeLesson,
  type LessonState,
} from '@/utils/homeDay';

interface DayGridProps {
  lessons: HomeLesson[];
  /** The school's time, HH:MM. */
  time: string;
  canMark: boolean;
  onOpen: (lesson: HomeLesson) => void;
}

/** Below this an hour is too narrow for a one-hour lesson's words, so the card scrolls sideways. */
const MIN_HOUR_PX = 112;
const GAP = 5;

const LOOK: Record<LessonState, string> = {
  done: 'border-transparent bg-surface3/70 text-tx-primary',
  mark: 'border-status-warning-strong bg-status-warning-bg text-status-warning-text',
  now: 'border-primary bg-surface text-tx-primary',
  upcoming: 'border-transparent bg-accent-soft text-primary',
  cancelled: 'border-dashed border-edge-strong bg-surface text-tx-muted',
  no_show: 'border-dashed border-edge-strong bg-surface text-tx-muted',
};

const isClosed = (state: LessonState) => state === 'cancelled' || state === 'no_show';

/**
 * Today, one row per instructor (docs/ARCHITECTURE.md §104). The rows and hours
 * are a drawing. The lessons lie over it as one list in time order, so the Tab
 * key and a screen reader go through the day, not instructor by instructor.
 */
export const DayGrid: React.FC<DayGridProps> = ({ lessons, time, canMark, onOpen }) => {
  const { fromHour, toHour, rows, blocks } = useMemo(() => layoutDay(lessons), [lessons]);
  const hours = Array.from({ length: toHour - fromHour }, (_, i) => fromHour + i);
  const percent = (minutes: number) => ((minutes - fromHour * 60) / (hours.length * 60)) * 100;

  const now = toMinutes(time);
  const showNow = now >= fromHour * 60 && now <= toHour * 60;

  const scrollRef = useRef<HTMLDivElement>(null);
  const nowRef = useRef<HTMLDivElement>(null);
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
    const at = line.offsetLeft + 124;
    if (at > box.clientWidth * 0.8) box.scrollLeft = at - box.clientWidth / 2;
  }, []);

  /** Lanes above this row, in full rows' worth of blocks and gaps. */
  const lanesBefore = (row: number) => rows.slice(0, row).reduce((sum, r) => sum + r.lanes, 0);
  const top = ({ row, lane }: GridBlock) => {
    const above = lanesBefore(row) + lane;
    return `calc(var(--block) * ${above} + ${above * GAP + row * (GAP + 1) + GAP + 1}px)`;
  };
  const rowHeight = (lanes: number) => `calc(var(--block) * ${lanes} + ${lanes * GAP + GAP + 1}px)`;

  return (
    <div className="page-card px-4 pb-2.5 [--block:48px] min-[1600px]:[--block:74px]">
      <div ref={scrollRef} onScroll={measure} className="overflow-x-auto [scroll-padding-left:132px]" data-testid="day-grid">
        <div className="flex" style={{ minWidth: 124 + hours.length * MIN_HOUR_PX }}>
          <div className="sticky left-0 z-10 w-[124px] shrink-0 bg-surface" aria-hidden="true">
            <div className="h-[38px]" />
            {rows.map((row) => (
              <div
                key={row.instructorId}
                data-testid="grid-row"
                className="flex items-center border-t border-edge pr-3 text-[15px] font-semibold leading-tight text-tx-primary"
                style={{ height: rowHeight(row.lanes) }}
              >
                <span className="line-clamp-2 min-w-0 break-words" title={row.name}>{row.name}</span>
              </div>
            ))}
          </div>

          <div className="relative min-w-0 flex-1">
            <div className="flex h-[38px] items-center text-[13px] text-tx-secondary" aria-hidden="true">
              {hours.map((hour) => (
                <span key={hour} className="min-w-0 flex-1 whitespace-nowrap">{hourLabel(hour)}</span>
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
            <ol aria-label="Today's lessons" className="absolute inset-x-0 bottom-0 top-[38px]">
              {blocks.map((block) => {
                const { lesson, student, instructor, state, start, end, drawStart, drawEnd } = block;
                const word = stateWord(state, canMark);
                const widened = drawEnd - drawStart > end - start;
                return (
                  <li
                    key={lesson.id}
                    className="absolute h-[var(--block)] pr-1"
                    style={{ top: top(block), left: `${percent(drawStart)}%`, width: `${((drawEnd - drawStart) / (hours.length * 60)) * 100}%` }}
                  >
                    <button
                      type="button"
                      onClick={() => onOpen(block)}
                      data-state={state}
                      title={student}
                      aria-label={`${student}, ${format12Hour(lesson.startTime)} to ${format12Hour(lesson.endTime)}, ${instructor}, ${word.toLowerCase()}`}
                      className={`relative block h-full w-full overflow-hidden rounded-xl border text-left transition hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${drawEnd - drawStart > 60 ? 'px-2.5' : 'px-[7px] tracking-tight'} ${LOOK[state]}`}
                    >
                      <span className={`block truncate leading-[18px] ${isClosed(state) ? 'text-xs' : 'text-sm font-semibold'}`}>{student}</span>
                      <span data-testid="block-state" className={`block truncate leading-[17px] ${isClosed(state) ? 'text-[11px]' : 'text-xs'}`}>
                        {shortTime(lesson.startTime)}, {word}
                      </span>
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
      {later > 0 && (
        <div className="-mb-1.5 flex justify-end" aria-hidden="true">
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
