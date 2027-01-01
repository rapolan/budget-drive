import React from 'react';
import { pillLook } from './pieceLook';

interface FilterButtonProps {
  label: string;
  isActive: boolean;
  onClick: () => void;
  count?: number;
}

/** A filter: shows fewer of the same things (docs/ARCHITECTURE.md §134). One color for all; the word says which. */
export const FilterButton: React.FC<FilterButtonProps> = ({ label, isActive, onClick, count }) => (
  <button type="button" aria-pressed={isActive} onClick={onClick} className={pillLook(isActive)}>
    {label}
    {count !== undefined && <>{' '}<span className="ml-1.5 font-normal">{count}</span></>}
  </button>
);
