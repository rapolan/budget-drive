import React from 'react';
import { Search, X } from 'lucide-react';
import { Button } from './Button';
import { SEARCH_BOX, SEARCH_INPUT } from './pieceLook';

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Also its name for a screen reader. */
  placeholder: string;
  /** The name of the X that empties it. Without one there is no X. */
  clearName?: string;
}

/** The search above a list (docs/ARCHITECTURE.md §134). */
export const SearchField: React.FC<SearchFieldProps> = ({ value, onChange, placeholder, clearName }) => (
  <div className={SEARCH_BOX}>
    <Search className="h-5 w-5 flex-shrink-0 text-tx-muted" aria-hidden="true" />
    <input type="text" aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="nope" className={SEARCH_INPUT} />
    {clearName && value && (
      <Button variant="ghost" title={clearName} className="!w-11 shrink-0 !px-0" onClick={() => onChange('')}>
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    )}
  </div>
);
