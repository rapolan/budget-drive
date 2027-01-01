import React from 'react';
import { DotsMenu, MenuRows, type MenuRow } from './DotsMenu';

/** The "…" of a row in a list: the same menu as a student's (docs/ARCHITECTURE.md §126, §134). */
export const RowMenu: React.FC<{
  /** Whose menu it is: on a phone it covers the row, and a screen reader hears it. */
  of: string;
  rows: MenuRow[];
}> = ({ of, rows }) => (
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
