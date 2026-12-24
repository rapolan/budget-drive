import React from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { pickupCity } from '@/utils/lessonsCalendar';
import { byTime, STATE_WORDS, stateWord, type HomeLesson } from '@/utils/homeDay';
import { format12Hour } from '@/utils/timeFormat';

interface TodayListProps {
  lessons: HomeLesson[];
  canMark: boolean;
  onOpen: (lesson: HomeLesson) => void;
  onMark: (lesson: HomeLesson) => void;
  /** Lessons only (§105): what the list is called. Also turns on its look. */
  calendarLabel?: string;
}

/** Today below 1024px: a list in time order (docs/ARCHITECTURE.md §104). */
export const TodayList: React.FC<TodayListProps> = ({ lessons, canMark, onOpen, onMark, calendarLabel }) => (
  <ol aria-label={calendarLabel ?? "Today's lessons"} className="page-card divide-y divide-edge">
    {[...lessons].sort(byTime).map((item) => {
      const { lesson, student, instructor, state } = item;
      const [clock, half] = format12Hour(lesson.startTime).split(' ');
      const closed = state === 'cancelled' || state === 'no_show';
      // The same lessons the schedule widget offers its buttons on.
      const markable = canMark && (state === 'mark' || (state === 'now' && !calendarLabel));
      const city = calendarLabel ? pickupCity(lesson.pickupAddress) : null;
      return (
        <li key={lesson.id} data-state={state} className="flex items-center gap-3 py-1.5 pl-4 pr-4">
          <button
            type="button"
            onClick={() => onOpen(item)}
            className="flex min-h-[60px] min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="w-[46px] shrink-0 leading-tight">
              <span className={`block text-[15px] ${closed ? 'text-tx-muted' : 'font-semibold text-tx-primary'}`}>{clock}</span>{' '}
              <span className={calendarLabel ? 'sr-only' : 'block text-[13px] text-tx-secondary'}>{half}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate ${closed ? 'text-sm text-tx-muted' : 'text-base font-semibold text-tx-primary'}`}>{student}</span>{' '}
              <span className="block truncate text-sm text-tx-secondary">
                {instructor}
                {city && `, ${city}`}
                {markable && state === 'now' && `, ${STATE_WORDS.now}`}
              </span>
            </span>
            {!markable && (
              <span className={`shrink-0 text-sm ${state === 'now' ? 'font-semibold text-primary' : 'text-tx-secondary'}`}>
                {calendarLabel && state === 'done' && <Check aria-hidden="true" className="mr-1 inline h-4 w-4 align-[-3px]" />}
                {stateWord(state, canMark)}
              </span>
            )}
          </button>
          {markable && (
            <Button
              variant={calendarLabel ? 'secondary' : 'soft'}
              aria-label={`Mark ${student}`}
              onClick={() => onMark(item)}
              className={calendarLabel ? 'shrink-0 !border-transparent !bg-status-warning-bg !text-status-warning-text hover:brightness-95' : 'shrink-0'}
            >
              Mark
            </Button>
          )}
        </li>
      );
    })}
  </ol>
);
