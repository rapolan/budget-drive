import React, { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { useKeepFocus } from '@/hooks/useKeepFocus';
import { useSamePlace } from '@/hooks/useSamePlace';
import { groupDay, type HomeLesson } from '@/utils/homeDay';
import { NowCard, RestOfDay } from './PhoneDay';
import { ToDo } from './ToDo';

interface PhoneHomeProps {
  today: string;
  time: string;
  /** Today's lessons, or what stands in their place: loading, failed, or a day without any. */
  lessons: HomeLesson[] | React.ReactElement;
  canWrite: boolean;
  onOpen: (lesson: HomeLesson) => void;
  onFindStudent: () => void;
  onTakePayment: () => void;
  todo: Omit<React.ComponentProps<typeof ToDo>, 'today' | 'canWrite' | 'all' | 'onAll'>;
  nextDay: { date: string; name: string; detail: string } | null;
  nextDayProblem?: React.ReactNode;
}

const CLOSED = { next: false, later: false, earlier: false, todo: false };

/** Home below 1024px (docs/ARCHITECTURE.md §104): now, then what to do, then the rest of the day. */
export const PhoneHome: React.FC<PhoneHomeProps> = ({ today, time, lessons, canWrite, onOpen, onFindStudent, onTakePayment, todo, nextDay, nextDayProblem }) => {
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  /** What somebody opened stays open, whatever the clock or a refresh changes, and also after coming back. */
  const [opened, setOpened] = useSamePlace(ref, CLOSED);
  useKeepFocus(ref);
  const set = (line: keyof typeof CLOSED) => (open: boolean) => setOpened((now) => ({ ...now, [line]: open }));
  const calendar = (date: string) => () => navigate('/lessons', { state: { openDay: date } });
  const groups = Array.isArray(lessons) ? groupDay(lessons) : null;

  return (
    <div ref={ref} className="space-y-5">
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          {/* Looks like the box it opens. */}
          <button
            type="button"
            onClick={onFindStudent}
            className="flex min-h-[48px] flex-[10_1_11rem] items-center gap-3 rounded-full border border-edge-strong bg-surface/70 px-4 py-2 text-left text-base text-tx-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Search aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-tx-primary" />
            Find a student
          </button>
          <Button variant="secondary" onClick={onTakePayment} className="min-h-[48px] flex-[1_1_auto] !text-[0.9375rem] !font-semibold !text-tx-primary">
            Take payment
          </Button>
        </div>
      )}
      {groups ? <NowCard groups={groups} time={time} nextOpen={opened.next} onNextOpen={set('next')} onOpen={onOpen} /> : (lessons as React.ReactElement)}
      <ToDo {...todo} today={today} canWrite={canWrite} all={opened.todo} onAll={() => set('todo')(true)} />
      {groups && (
        <RestOfDay
          groups={groups}
          laterOpen={opened.later}
          earlierOpen={opened.earlier}
          onLaterOpen={set('later')}
          onEarlierOpen={set('earlier')}
          onOpen={onOpen}
          nextDay={nextDay && { ...nextDay, onOpen: canWrite ? calendar(nextDay.date) : undefined }}
          problem={nextDayProblem}
          onOpenCalendar={canWrite ? calendar(today) : undefined}
        />
      )}
    </div>
  );
};
