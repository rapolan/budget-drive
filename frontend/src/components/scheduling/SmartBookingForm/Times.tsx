import React, { useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/common';
import { PARTS, partOfDay, type StartTime } from '@/utils/bookingTimes';
import { dayNumber, longDay, shortName, shortWeekday, weekdayAndDay } from '@/utils/lessonsCalendar';
import { format12Hour } from '@/utils/timeFormat';

/** The week of open times of the booking form: days and times on a phone, one table on a laptop (§117). */

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const spokenDay = (date: string, open: number) => `${longDay(date)}, ${open === 0 ? 'no open times' : count(open, 'open time')}`;

export const WeekNav: React.FC<{ title: string; busy: boolean; canGoBack: boolean; onStep: (by: -1 | 1) => void; spread?: boolean }> = ({
  title, busy, canGoBack, onStep, spread,
}) => (
  <div className={`flex items-center gap-3.5 ${spread ? 'justify-between' : ''}`}>
    <Button variant="secondary" aria-label="The week before" disabled={!canGoBack} onClick={() => onStep(-1)} className="!w-11 shrink-0 !px-0 !text-tx-primary">
      <ChevronLeft className="h-5 w-5" aria-hidden="true" />
    </Button>
    <p className="flex min-w-0 items-center justify-center gap-2 text-center text-base font-semibold text-tx-primary">
      {title}
      {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" data-testid="times-busy" />}
    </p>
    <Button variant="secondary" aria-label="The week after" onClick={() => onStep(1)} className="!w-11 shrink-0 !px-0 !text-tx-primary">
      <ChevronRight className="h-5 w-5" aria-hidden="true" />
    </Button>
  </div>
);

interface TimesProps {
  /** Sunday to Saturday. */
  dates: string[];
  /** The times of this week only. */
  times: StartTime[];
  picked: { date: string; start: string } | null;
  onPick: (time: StartTime) => void;
  /** Newer times are on their way: these can't be picked. */
  busy: boolean;
}

const idOf = ({ date, start }: { date: string; start: string }) => `${date} ${start}`;

/**
 * One stop for the Tab key, however many times there are: the arrow keys go from
 * one to the next. `days` says which ones are above and beside each other.
 */
function useArrowKeys(days: StartTime[][], picked: TimesProps['picked']) {
  const [last, setLast] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const all = days.flat().map(idOf);
  const stop = [last, picked && idOf(picked)].find((id) => id && all.includes(id)) ?? all[0];

  const onKeyDown = (event: React.KeyboardEvent) => {
    const id = (event.target as HTMLElement).dataset.time;
    const day = days.findIndex((d) => d.some((t) => idOf(t) === id));
    if (day < 0) return;
    const at = days[day].findIndex((t) => idOf(t) === id);
    const beside = (by: -1 | 1) => {
      const next = days[day + by];
      if (!next) return days.length === 1 ? days[day][at + by] : undefined;
      // The first one that isn't earlier, or the day's last.
      return next.find((t) => t.start >= days[day][at].start) ?? next[next.length - 1];
    };
    const keysTo: Record<string, (() => StartTime | undefined) | undefined> = {
      ArrowDown: () => days[day][at + 1],
      ArrowUp: () => days[day][at - 1],
      ArrowRight: () => beside(1),
      ArrowLeft: () => beside(-1),
      Home: () => days[day][0],
      End: () => days[day][days[day].length - 1],
    };
    const to = keysTo[event.key]?.();
    if (!to) return;
    event.preventDefault();
    setLast(idOf(to));
    box.current?.querySelector<HTMLElement>(`[data-time="${idOf(to)}"]`)?.focus();
  };
  return { box, onKeyDown, stop, onFocus: (id: string) => setLast(id) };
}
type Keys = ReturnType<typeof useArrowKeys>;

const Time: React.FC<{ time: StartTime; picked: boolean; onPick: () => void; keys: Keys; wide?: boolean }> = ({ time, picked, onPick, keys, wide }) => {
  const who = time.options.length === 1 ? time.options[0].instructorName : `${time.options.length} instructors`;
  const id = idOf(time);
  return (
    <button
      type="button"
      data-time={id}
      tabIndex={id === keys.stop ? 0 : -1}
      onFocus={() => keys.onFocus(id)}
      onClick={onPick}
      aria-label={[wide && longDay(time.date), format12Hour(time.start), who, picked && 'picked'].filter(Boolean).join(', ')}
      className={`relative min-h-[52px] w-full min-w-0 break-words rounded-2xl border text-left transition-colors motion-reduce:transition-none [overflow-wrap:anywhere] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
        wide ? 'px-2 py-1.5' : 'px-3.5 py-2.5'
      } ${picked ? 'border-action bg-action text-on-action' : 'border-edge-strong bg-surface text-tx-primary hover:bg-surface2'}`}
    >
      <span className={`block text-[15px] font-semibold leading-5 ${picked && !wide ? 'pr-7' : ''}`}>{format12Hour(time.start)}</span>
      <span className={`block hyphens-auto text-sm leading-[1.125rem] ${picked ? '' : 'text-tx-secondary'}`}>{wide && time.options.length === 1 ? shortName(who) : who}</span>
      {picked && !wide && (
        <span aria-hidden="true" className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-on-action text-action">
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      )}
    </button>
  );
};

const isPicked = (time: StartTime, picked: TimesProps['picked']) => picked?.date === time.date && picked.start === time.start;
const HINT = 'The arrow keys go from one time to the next.';

/** Phone and tablet: the seven days, and the times of one of them. */
export const DayTimes: React.FC<TimesProps & { day: string; onDay: (date: string) => void; menu: React.ReactNode }> = ({ dates, times, picked, onPick, busy, day, onDay, menu }) => {
  const ofDay = times.filter((t) => t.date === day);
  const keys = useArrowKeys([ofDay], picked);

  return (
    <>
      <div role="group" aria-label="Days" className={`mt-3.5 flex flex-wrap gap-1 ${busy ? 'opacity-50' : ''}`}>
        {dates.map((date) => {
          const open = times.filter((t) => t.date === date).length;
          const chosen = date === day && open > 0;
          return (
            <button
              key={date}
              type="button"
              disabled={open === 0}
              aria-pressed={chosen}
              aria-label={spokenDay(date, open)}
              onClick={() => onDay(date)}
              className={`flex min-h-[72px] min-w-fit flex-1 basis-0 flex-col items-center justify-center rounded-[20px] text-sm leading-[1.125rem] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                chosen ? 'bg-action text-on-action' : open === 0 ? 'text-tx-secondary' : 'border border-edge-strong bg-surface text-tx-primary hover:bg-surface2'
              }`}
            >
              <span>{shortWeekday(date)}</span>
              <span className="text-lg font-semibold leading-[1.375rem]">{dayNumber(date)}</span>
              <span>{open || 'none'}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className="text-[17px] font-semibold text-tx-primary">{ofDay.length > 0 ? weekdayAndDay(day) : ''}</h3>
        {menu}
      </div>
      <div ref={keys.box} role="group" aria-label={spokenDay(day, ofDay.length)} aria-describedby="booking-times-hint" onKeyDown={keys.onKeyDown} aria-busy={busy} className={busy ? 'opacity-50' : ''}>
        <span id="booking-times-hint" hidden>{HINT}</span>
        {PARTS.map((part) => {
          const of = ofDay.filter((t) => partOfDay(t.start) === part);
          return of.length === 0 ? null : (
            <div key={part} role="group" aria-label={part} className="mt-3">
              <p aria-hidden="true" className="mb-1.5 text-sm font-semibold text-tx-secondary">{part}</p>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,9.5rem),1fr))] gap-2">
                {of.map((t) => (
                  <div key={idOf(t)} className="flex min-w-0" data-picked={isPicked(t, picked) || undefined}>
                    <Time time={t} picked={isPicked(t, picked)} onPick={() => !busy && onPick(t)} keys={keys} />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
};

const listed = (words: string[]) => words.join(', ').replace(/, ([^,]*)$/, ' and $1');

/** Laptop: every day with times is a column; the others are named below. */
export const WeekTimes: React.FC<TimesProps & { today: string }> = ({ dates, times, picked, onPick, busy, today }) => {
  const days = dates.map((date) => times.filter((t) => t.date === date)).filter((d) => d.length > 0);
  const keys = useArrowKeys(days, picked);
  const without = dates.filter((date) => date >= today && !days.some(([first]) => first.date === date));
  const columns = { gridTemplateColumns: `76px repeat(${days.length}, minmax(0, 1fr))`, maxWidth: 76 + days.length * 180 };

  return (
    <div className={busy ? 'opacity-50' : ''}>
      <div ref={keys.box} role="group" aria-label="Open times" aria-describedby="booking-times-hint" onKeyDown={keys.onKeyDown} aria-busy={busy}>
        <span id="booking-times-hint" hidden>{HINT}</span>
        <div className="sticky top-0 z-[1] grid gap-x-2 border-b border-edge bg-surface pb-1.5 pt-1" style={columns} aria-hidden="true">
          <span />
          {days.map(([{ date }]) => (
            <p key={date} className="text-center text-[15px] font-semibold text-tx-primary">{shortWeekday(date)} {dayNumber(date)}</p>
          ))}
        </div>
        {PARTS.filter((part) => times.some((t) => partOfDay(t.start) === part)).map((part) => (
          <div key={part} role="group" aria-label={part} className="grid gap-x-2 border-b border-edge py-2.5 last:border-b-0" style={columns}>
            <p aria-hidden="true" className="pt-4 text-sm font-semibold text-tx-secondary">{part}</p>
            {days.map((day) => (
              <div key={day[0].date} className="flex min-w-0 flex-col gap-2">
                {day.filter((t) => partOfDay(t.start) === part).map((t) => (
                  <Time key={t.start} wide time={t} picked={isPicked(t, picked)} onPick={() => !busy && onPick(t)} keys={keys} />
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      {without.length > 0 && (
        <p className="py-2 text-[15px] text-tx-secondary">
          No open times on {without.length === 1 ? weekdayAndDay(without[0]) : listed(without.map((d) => `${longDay(d).split(',')[0]} ${dayNumber(d)}`))}
        </p>
      )}
    </div>
  );
};
