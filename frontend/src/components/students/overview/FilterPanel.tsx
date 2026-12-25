import React, { useId } from 'react';
import type { OverviewCounts } from '@/api/students';
import { Button } from '@/components/common/Button';
import type { StudentLifecycleStatus } from '@/types';
import { LIFECYCLE_STATUSES } from '@/utils/studentLifecycle';
import { Sheet } from './Sheet';
import { PROGRAMS, SORTS, type StudentFilters } from './filters';

interface ChoiceProps<T extends string> {
  title: string;
  value: T;
  options: readonly (readonly [T, string])[];
  /** Behind a name, when known. */
  count?: (value: T) => number | undefined;
  onChange: (value: T) => void;
}

const Choice = <T extends string>({ title, value, options, count, onChange }: ChoiceProps<T>) => {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="mt-4">
      <h3 id={id} className="mb-2 text-sm font-semibold text-tx-secondary">{title}</h3>
      <div className="flex flex-wrap gap-2">
        {options.map(([option, name]) => (
          <label
            key={option}
            className="inline-flex min-h-[44px] cursor-pointer items-center rounded-full border border-edge-strong px-4 text-sm font-medium text-tx-primary hover:bg-surface2 has-[:checked]:border-primary has-[:checked]:bg-accent-soft has-[:checked]:text-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface"
          >
            <input type="radio" name={id} checked={value === option} onChange={() => onChange(option)} className="sr-only" />
            {name}
            {count?.(option) !== undefined && <span className="ml-1.5 font-normal"> {count(option)}</span>}
          </label>
        ))}
      </div>
    </div>
  );
};

/** What isn't one of the four buttons. Each choice counts at once; "Done" only closes. */
export const FilterPanel: React.FC<{
  filters: StudentFilters;
  counts: OverviewCounts | undefined;
  onChange: (change: Partial<StudentFilters>) => void;
  onClear: () => void;
  onClose: () => void;
  fallbackRef: React.RefObject<HTMLElement | null>;
}> = ({ filters, counts, onChange, onClear, onClose, fallbackRef }) => (
  <Sheet title="Filters" onClose={onClose} fallbackRef={fallbackRef}>
    <Choice<StudentLifecycleStatus>
      title="Show"
      value={filters.status}
      options={LIFECYCLE_STATUSES.map(({ value, label }) => [value, label] as const)}
      count={(status) => counts?.lifecycle[status]}
      onChange={(status) => onChange({ status, step: '', only: '' })}
    />
    <Choice title="Program" value={filters.program} options={PROGRAMS} onChange={(program) => onChange({ program })} />
    <Choice title="Sort by" value={filters.sort} options={SORTS} onChange={(sort) => onChange({ sort })} />
    <div className="mt-6 flex justify-end gap-3">
      <Button variant="secondary" onClick={onClear}>Clear</Button>
      <Button onClick={onClose}>Done</Button>
    </div>
  </Sheet>
);
