import React from 'react';
import type { DateRangeValue } from '@/components/common/DateRangeFilter';
import { FILTER_FIELD } from '@/components/common/pieceLook';

/** The two days of "Choose dates". */
export const PeriodDates: React.FC<{ range: DateRangeValue; onChange: (range: DateRangeValue) => void }> = ({ range, onChange }) => (
  <div className="flex flex-wrap items-center gap-2">
    {(['start', 'end'] as const).map((end) => (
      <label key={end} className="flex min-w-[10rem] flex-1 items-center gap-2 text-sm text-tx-secondary sm:flex-none">
        {end === 'start' ? 'From' : 'To'}
        <input type="date" value={range[end]} onChange={(e) => onChange({ ...range, [end]: e.target.value })} className={`${FILTER_FIELD} w-full`} />
      </label>
    ))}
  </div>
);
