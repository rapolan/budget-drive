import { ChevronDown } from 'lucide-react';

interface FilterSelectProps<T extends string> {
  label: string;
  /** For a page with the name in sight too, in its own <label>. */
  id?: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  className?: string;
}
/** A list in a row of filters: round, 44px (docs/ARCHITECTURE.md §134). In a form a list is WINDOW_FIELD. */
export const FilterSelect = <T extends string>({ label, id, value, options, onChange, className = '' }: FilterSelectProps<T>) => (
  <div className={`relative min-w-0 max-w-[200px] ${className}`}>
    <select
      id={id}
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
