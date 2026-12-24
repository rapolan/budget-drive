import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Button } from '@/components/common/Button';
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
  /** What Lessons adds (§105). Absent on Home, which stays as it is. */
  calendar?: CalendarOptions;
}

interface CalendarOptions {
  /** What the list of lessons is called. */
  label: string;
  /** Rows to show even without a lesson. */
  instructors: { id: string; name: string }[];
  /** Whether `time` falls on the day shown. */
  isToday: boolean;
  open: OpenBlock[];
  onBook: (open: OpenBlock) => void;
  selectedId: string | null;
}

/** A day of up to this many hours is drawn in the width there is. */
const FITS_HOURS = 13;

/** Below this an hour is too narrow for a one-hour lesson's words, so the card scrolls sideways. */
const MIN_HOUR_PX = 112;
const GAP = 5;

const BLOCK =
  'relative block h-full w-full overflow-hidden transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';

const isClosed = (state: LessonState) => state === 'cancelled' || state === 'no_show';

/**
 * Today, one row per instructor (docs/ARCHITECTURE.md §104). The rows and hours
 * are a drawing. The lessons lie over it as one list in time order, so the Tab
 * key and a screen reader go through the day, not instructor by instructor.
 */
export const DayGrid: React.FC<DayGridProps> = ({ lessons, time, canMark, onOpen, calendar }) => {
  const { instructors, open } = calendar ?? {};
  const { fromHour, toHour, rows, blocks, openings } = useMemo(() => layoutDay(lessons, { instructors, open }), [lessons, instructors, open]);
  const hours = Array.from({ length: toHour - fromHour }, (_, i) => fromHour + i);
  const percent = (minutes: number) => ((minutes - fromHour * 60) / (hours.length * 60)) * 100;

  const now = toMinutes(time);
  const showNow = calendar?.isToday !== false && now >= fromHour * 60 && now <= toHour * 60;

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
  const top = ({ row, lane }: GridBlock | GridOpen) => {
    const above = lanesBefore(row) + lane;
    return `calc(var(--block) * ${above} + ${above * GAP + row * (GAP + 1) + GAP + 1}px)`;
  };
  const rowHeight = (lanes: number) => `calc(var(--block) * ${lanes} + ${lanes * GAP + GAP + 1}px)`;

  // A stable sort: lessons at one time keep their own order, before an open one.
  const inOrder = [...blocks, ...openings].sort((a, b) => a.start - b.start);

  const minHour = !calendar ? MIN_HOUR_PX : hours.length > FITS_HOURS ? 72 : null;
  /** Home names every hour in full; here only the first, noon and midnight. */
  const hourName = (hour: number, i: number) => (!calendar || i === 0 || hour % 12 === 0 ? hourLabel(hour) : String(hour % 12));
  const doneOf = (instructorId: string) => {
    const counted = blocks.filter((b) => b.lesson.instructorId === instructorId && !isClosed(b.state));
    return counted.length > 0 ? `${counted.filter((b) => b.state === 'done').length} of ${counted.length} done` : 'No lessons';
  };
  const box = (block: GridBlock | GridOpen) => ({
    top: top(block),
    left: `${percent(block.drawStart)}%`,
    width: `${((block.drawEnd - block.drawStart) / (hours.length * 60)) * 100}%`,
  });

  return (
    <div className={`page-card px-4 pb-2.5 ${calendar ? '[--block:92px]' : '[--block:48px] min-[1600px]:[--block:74px]'}`}>
      <div ref={scrollRef} onScroll={measure} className="overflow-x-auto [scroll-padding-left:132px]" data-testid="day-grid">
        <div className="flex" style={{ minWidth: minHour ? 124 + hours.length * minHour : undefined }}>
          <div className={`sticky left-0 z-10 ${calendar ? 'w-[108px]' : 'w-[124px]'} shrink-0 bg-surface`} aria-hidden="true">
            <div className="h-[38px]" />
            {rows.map((row) => (
              <div
                key={row.instructorId}
                data-testid="grid-row"
                className={`flex border-t border-edge text-[15px] font-semibold leading-tight text-tx-primary ${calendar ? 'flex-col justify-center pr-1' : 'items-center pr-3'}`}
                style={{ height: rowHeight(row.lanes) }}
              >
                <span className="line-clamp-2 min-w-0 break-words" title={row.name}>{row.name}</span>
                {calendar && <span className="mt-1 text-[13px] font-normal text-tx-secondary">{doneOf(row.instructorId)}</span>}
              </div>
            ))}
          </div>

          <div className="relative min-w-0 flex-1">
            <div className="flex h-[38px] items-center text-[13px] text-tx-secondary" aria-hidden="true">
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
            <ol aria-label={calendar?.label ?? "Today's lessons"} className="absolute inset-x-0 bottom-0 top-[38px]">
              {inOrder.map((block) => {
                if ('open' in block) {
                  const { start, end } = block.open;
                  return (
                    <li key={`${block.open.instructorId}-${start}`} className="absolute h-[var(--block)] pr-1" style={box(block)}>
                      <button
                        type="button"
                        onClick={() => calendar?.onBook(block.open)}
                        aria-label={`Open time, ${format12Hour(start)} to ${format12Hour(end)}, ${block.instructor}. Book it`}
                        className={`${BLOCK} rounded-xl border border-dashed border-primary/60 bg-surface px-1.5 text-[13px] font-semibold leading-tight text-primary hover:bg-accent-soft`}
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
                const selected = calendar?.selectedId === lesson.id;
                const short = drawEnd - drawStart <= 60;
                const city = calendar && !short ? pickupCity(lesson.pickupAddress) : null;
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
                        calendar ? (short ? 'px-[5px] tracking-tighter' : 'px-2') : short ? 'px-[7px] tracking-tight' : 'px-2.5'
                      } ${LOOK[state]} ${selected ? 'shadow-[0_0_0_3px_var(--color-primary)]' : ''}`}
                    >
                      {calendar ? (
                        <>
                          <span className={`line-clamp-2 break-words leading-[17px] ${isClosed(state) ? 'text-xs' : `text-sm ${state === 'done' ? 'font-medium text-tx-secondary' : 'font-semibold'}`}`}>{student}</span>
                          <span data-testid="block-state" className={`block leading-[17px] ${state === 'done' ? 'text-tx-secondary' : ''} ${short ? 'text-[11px]' : 'text-xs tracking-tight'}`}>
                            {state === 'done' && <Check aria-hidden="true" className="mr-0.5 inline h-3.5 w-3.5 align-[-2px]" />}
                            {shortTime(lesson.startTime)}
                            {state !== 'done' && state !== 'upcoming' && (short ? <span className="block text-[10px]">{state === 'mark' ? 'Mark' : word}</span> : `, ${word}`)}
                          </span>
                          {city && <span className={`block truncate text-xs leading-[17px] ${state === 'done' ? 'text-tx-secondary' : ''}`}>{city}</span>}
                        </>
                      ) : (
                        <>
                          <span className={`block truncate leading-[18px] ${isClosed(state) ? 'text-xs' : 'text-sm font-semibold'}`}>{student}</span>
                          <span data-testid="block-state" className={`block truncate leading-[17px] ${isClosed(state) ? 'text-[11px]' : 'text-xs'}`}>
                            {shortTime(lesson.startTime)}, {word}
                          </span>
                        </>
                      )}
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
