import React from 'react';
import { LayoutGrid, LayoutList } from 'lucide-react';
import { Button } from './Button';

type Shape = 'table' | 'cards';
const SHAPES = [
  { shape: 'table', name: 'Table view', Icon: LayoutList },
  { shape: 'cards', name: 'Card view', Icon: LayoutGrid },
] as const;

/** The same list as a table or as cards. */
export const TableOrCards: React.FC<{ value: Shape; onChange: (shape: Shape) => void }> = ({ value, onChange }) => (
  <div role="group" aria-label="View" className="flex items-center rounded-full border border-edge-strong bg-surface/60 p-[2px]">
    {SHAPES.map(({ shape, name, Icon }) => (
      <Button key={shape} variant={value === shape ? 'soft' : 'ghost'} aria-pressed={value === shape} title={name} className="!w-11 !px-0" onClick={() => onChange(shape)}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </Button>
    ))}
  </div>
);
