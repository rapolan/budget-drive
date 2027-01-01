import React from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { DotsMenu, MenuRows, type MenuRow } from './DotsMenu';

interface EditDeleteMenuProps {
  /** Whose menu it is: on a phone it covers the row, and a screen reader hears it. */
  of: string;
  onEdit: () => void;
  /** Left out for who may not delete. It only asks: nothing is deleted here. */
  onDelete?: () => void;
}

/** The "…" of an instructor or a vehicle: the same menu as a student's (docs/ARCHITECTURE.md §126, §134). */
export const EditDeleteMenu: React.FC<EditDeleteMenuProps> = ({ of, onEdit, onDelete }) => {
  const rows: MenuRow[] = [
    { key: 'edit', label: 'Edit', icon: Pencil, run: onEdit },
    ...(onDelete ? [{ key: 'delete', label: 'Delete', icon: Trash2, run: onDelete, danger: true }] : []),
  ];
  return (
    // The row or card under it opens when it is pressed, and this is inside of it.
    <span className="inline-flex shrink-0" onClick={(event) => event.stopPropagation()}>
      <DotsMenu
        label={`Actions for ${of}`}
        triggerClassName="h-11 w-11 shrink-0"
        header={() => <p className="min-w-0 flex-1 self-center break-words px-2.5 py-1 text-base font-semibold leading-5 text-tx-primary [overflow-wrap:anywhere]">{of}</p>}
      >
        {(choose) => <MenuRows rows={rows} choose={choose} />}
      </DotsMenu>
    </span>
  );
};
