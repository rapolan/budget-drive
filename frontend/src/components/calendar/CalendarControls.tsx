import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Skeleton } from '@/components/common/Skeleton';
import { SwitchRow } from '@/components/common/SwitchRow';

/** Day / Week / Month / List (Lessons); Cards / List (Students). */
export const ViewSwitch = <View extends string>({ view, views, onChange }: { view: View; views: [View, string][]; onChange: (view: View) => void }) => (
  <SwitchRow
    items={views.map(([value, name]) => ({ value, name }))}
    chosen={view}
    onChange={onChange}
    row={{ role: 'group', 'aria-label': 'View' }}
    button={(_, on) => ({ 'aria-pressed': on })}
  />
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
          className={`flex min-h-[62px] flex-col items-center justify-center rounded-[18px] text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 ${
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
