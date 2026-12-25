import React from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Skeleton } from '@/components/common/Skeleton';
import type { CalendarView } from '@/utils/lessonsCalendar';

/** Day / Week / Month / List; on a phone, Days / Month / List. */
export const ViewSwitch: React.FC<{ view: CalendarView; views: [CalendarView, string][]; onChange: (view: CalendarView) => void }> = ({ view, views, onChange }) => (
  <div role="group" aria-label="View" className="flex w-fit rounded-full border border-edge-strong bg-surface/60 p-[2px]">
    {views.map(([value, name]) => (
      <button
        key={value}
        type="button"
        aria-pressed={view === value}
        onClick={() => onChange(value)}
        className={`min-h-[44px] rounded-full px-[17px] text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface ${
          view === value ? 'bg-action text-on-action' : 'text-tx-primary hover:bg-surface2'
        }`}
      >
        {name}
      </button>
    ))}
  </div>
);

export const LessonsLoading = () => (
  <div role="status" aria-label="Loading lessons" className="page-card space-y-4 p-5">
    {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} width="100%" height={56} />)}
  </div>
);

export const ROUND = '!text-tx-primary !w-11 !px-0 shrink-0';

const ShownDates: React.FC<{ className: string; children: string }> = ({ className, children }) => (
  <span data-testid="shown-dates" aria-live="polite" className={`font-semibold text-tx-primary ${className}`}>{children}</span>
);

export const DateNav: React.FC<{
  /** What one step is: "day", "week", "month". */
  step: string;
  shown: string;
  onStep: (by: -1 | 1) => void;
  onToday: () => void;
  /** The name first and the buttons after it, over the whole width (Month on a phone). */
  nameFirst?: boolean;
}> = ({ step, shown, onStep, onToday, nameFirst }) => (
  <div className="flex items-center gap-2">
    {nameFirst && <ShownDates className="mr-auto text-[17px]">{shown}</ShownDates>}
    <Button variant="secondary" className={ROUND} aria-label={`Previous ${step}`} onClick={() => onStep(-1)}>
      <ChevronLeft className="h-5 w-5" aria-hidden="true" />
    </Button>
    {!nameFirst && <ShownDates className="min-w-[108px] px-1 text-center text-base">{shown}</ShownDates>}
    <Button variant="secondary" className={ROUND} aria-label={`Next ${step}`} onClick={() => onStep(1)}>
      <ChevronRight className="h-5 w-5" aria-hidden="true" />
    </Button>
    <Button variant="secondary" className="!text-tx-primary" onClick={onToday}>
      Today
    </Button>
  </div>
);

interface FilterSelectProps<T extends string> {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  className?: string;
}
export const FilterSelect = <T extends string>({ label, value, options, onChange, className = '' }: FilterSelectProps<T>) => (
  <div className={`relative min-w-0 max-w-[200px] ${className}`}>
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className="min-h-[44px] w-full cursor-pointer appearance-none truncate !rounded-full border border-edge-strong !bg-surface py-2 pl-4 pr-9 text-sm font-medium text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      {options.map(([id, name]) => (
        <option key={id} value={id}>{name}</option>
      ))}
    </select>
    <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-tx-primary" />
  </div>
);

export const InstructorFilter: React.FC<{ value: string; instructors: { id: string; name: string }[]; onChange: (id: string) => void }> = ({ value, instructors, onChange }) => (
  <FilterSelect label="Instructor" value={value} onChange={onChange} options={[['all', 'All instructors'], ...instructors.map(({ id, name }) => [id, name] as const)]} />
);

/** A phone's buttons for the days of one week. */
export const DayPicker: React.FC<{ dates: string[]; date: string; today: string; name: (date: string) => { weekday: string; day: number; full: string }; onPick: (date: string) => void }> = ({ dates, date, today, name, onPick }) => (
  <div role="group" aria-label="Day" className="grid auto-cols-fr grid-flow-col gap-1">
    {dates.map((d) => {
      const { weekday, day, full } = name(d);
      return (
        <button
          key={d}
          type="button"
          aria-pressed={d === date}
          aria-label={d === today ? `${full}, today` : full}
          onClick={() => onPick(d)}
          className={`flex min-h-[62px] flex-col items-center justify-center rounded-[18px] text-[13px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 ${
            d === date ? 'bg-action text-on-action' : `bg-surface/75 ${d === today ? 'text-primary' : 'text-tx-primary'}`
          }`}
        >
          <span>{weekday}</span>
          <span className="text-[17px] font-semibold leading-tight">{day}</span>
        </button>
      );
    })}
  </div>
);
