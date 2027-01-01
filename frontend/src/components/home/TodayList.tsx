import React from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { pickupCity } from '@/utils/lessonsCalendar';
import { byTime, stateWord, type HomeLesson } from '@/utils/homeDay';
import { format12Hour } from '@/utils/timeFormat';

interface TodayListProps {
  lessons: HomeLesson[];
  canMark: boolean;
  onOpen: (lesson: HomeLesson) => void;
  onMark: (lesson: HomeLesson) => void;
  /** What the list is called. */
  calendarLabel: string;
}

/** A day of Lessons below 1024px: a list in time order (docs/ARCHITECTURE.md §105). */
export const TodayList: React.FC<TodayListProps> = ({ lessons, canMark, onOpen, onMark, calendarLabel }) => (
  <ol aria-label={calendarLabel} className="page-card divide-y divide-edge">
    {[...lessons].sort(byTime).map((item) => {
      const { lesson, student, instructor, state } = item;
      const [clock, half] = format12Hour(lesson.startTime).split(' ');
      const closed = state === 'cancelled' || state === 'no_show';
      const markable = canMark && state === 'mark';
      const city = pickupCity(lesson.pickupAddress);
      return (
        <li key={lesson.id} data-state={state} className="flex items-center gap-3 py-1.5 pl-4 pr-4">
          <button
            type="button"
            onClick={() => onOpen(item)}
            className="flex min-h-[60px] min-w-0 flex-1 items-center gap-3 rounded-2xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="w-[46px] shrink-0 leading-tight">
              <span className={`block text-[15px] ${closed ? 'text-tx-muted' : 'font-semibold text-tx-primary'}`}>{clock}</span>{' '}
              <span className="sr-only">{half}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate ${closed ? 'text-sm text-tx-muted' : 'text-base font-semibold text-tx-primary'}`}>{student}</span>{' '}
              <span className="block truncate text-sm text-tx-secondary">
                {instructor}
                {city && `, ${city}`}
              </span>
            </span>
            {!markable && (
              <span className={`shrink-0 text-sm ${state === 'now' ? 'font-semibold text-primary' : 'text-tx-secondary'}`}>
                {state === 'done' && <Check aria-hidden="true" className="mr-1 inline h-4 w-4 align-[-3px]" />}
                {stateWord(state, canMark)}
              </span>
            )}
          </button>
          {markable && (
            <Button
              variant="secondary"
              aria-label={`Mark ${student}`}
              onClick={() => onMark(item)}
              className="shrink-0 !border-transparent !bg-status-warning-bg !text-status-warning-text hover:brightness-95"
            >
              Mark
            </Button>
          )}
        </li>
      );
    })}
  </ol>
);
