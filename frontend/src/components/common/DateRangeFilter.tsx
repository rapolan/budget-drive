import React from 'react';
import { Calendar, X } from 'lucide-react';
import { Button } from './Button';
import { FilterButton } from './FilterButton';
import { FILTER_FIELD } from './pieceLook';

export type DateRangePreset = 'all' | 'today' | 'this_week' | 'this_month' | 'custom';

export interface DateRangeValue {
  start: string;
  end: string;
  preset: DateRangePreset;
}

interface DateRangeFilterProps {
  value: DateRangeValue;
  onChange: (range: DateRangeValue) => void;
  // Tenant-timezone-resolved boundaries (YYYY-MM-DD) - this component stays
  // presentational and never derives "today"/week/month itself, so it
  // never needs date-fns's Date-based boundary helpers or the browser's
  // own clock (see docs/ARCHITECTURE.md §7).
  tenantToday: string;
  tenantWeekStart: string;
  tenantWeekEnd: string;
  tenantMonthStart: string;
  tenantMonthEnd: string;
}

const presetButtons: { label: string; value: DateRangePreset }[] = [
  { label: 'All Time', value: 'all' },
  { label: 'Today', value: 'today' },
  { label: 'This Week', value: 'this_week' },
  { label: 'This Month', value: 'this_month' },
  { label: 'Custom', value: 'custom' },
];

export const DateRangeFilter: React.FC<DateRangeFilterProps> = ({
  value,
  onChange,
  tenantToday,
  tenantWeekStart,
  tenantWeekEnd,
  tenantMonthStart,
  tenantMonthEnd,
}) => {
  const handlePresetClick = (preset: DateRangePreset) => {
    let start = '';
    let end = '';

    switch (preset) {
      case 'today':
        start = tenantToday;
        end = tenantToday;
        break;
      case 'this_week':
        start = tenantWeekStart;
        end = tenantWeekEnd;
        break;
      case 'this_month':
        start = tenantMonthStart;
        end = tenantMonthEnd;
        break;
      case 'all':
      case 'custom':
      default:
        start = '';
        end = '';
        break;
    }

    onChange({ start, end, preset });
  };

  const handleCustomDateChange = (field: 'start' | 'end', dateValue: string) => {
    onChange({
      ...value,
      [field]: dateValue,
      preset: 'custom',
    });
  };

  const clearCustomDates = () => {
    onChange({ start: '', end: '', preset: 'all' });
  };

  return (
    <div className="page-card flex flex-col sm:flex-row sm:items-center gap-3 p-4">
      <div className="flex items-center gap-2">
        <Calendar className="h-4 w-4 text-tx-muted" />
        <span className="text-sm font-medium text-tx-secondary">Date:</span>
      </div>

      {/* Preset Buttons */}
      <div className="flex flex-wrap gap-2">
        {presetButtons.map((preset) => (
          <FilterButton key={preset.value} label={preset.label} isActive={value.preset === preset.value} onClick={() => handlePresetClick(preset.value)} />
        ))}
      </div>

      {/* Custom Date Inputs */}
      {value.preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 mt-2 sm:mt-0 sm:ml-2 sm:border-l sm:pl-4">
          <input
            type="date"
            value={value.start}
            onChange={(e) => handleCustomDateChange('start', e.target.value)}
            className={FILTER_FIELD}
            title="Start date"
          />
          <span className="text-tx-muted">to</span>
          <input
            type="date"
            value={value.end}
            onChange={(e) => handleCustomDateChange('end', e.target.value)}
            className={FILTER_FIELD}
            title="End date"
          />
          {(value.start || value.end) && (
            <Button
              variant="ghost"
              onClick={clearCustomDates}
              className="!w-11 shrink-0 !px-0"
              title="Clear dates"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
