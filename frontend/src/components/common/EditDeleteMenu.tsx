import React from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import type { MenuRow } from './DotsMenu';
import { RowMenu } from './RowMenu';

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
  return <RowMenu of={of} rows={rows} />;
};
