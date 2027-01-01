/**
 * The look of what is on every page (docs/ARCHITECTURE.md §134 "The pieces"):
 * the black switch, the filter pill, a field in a row of filters. Fields of a
 * form and their labels: windowLook.ts.
 */

/** The black switch. Drawn by common/SwitchRow.tsx only: Tabs and ViewSwitch. */
export const SWITCH_ROW =
  'relative flex w-fit max-w-full overflow-x-auto overscroll-x-contain rounded-full border border-edge-strong bg-surface/60 p-[2px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [--l:0px] [--r:0px] data-[more-left]:[--l:36px] data-[more-right]:[--r:36px] data-[more-left]:[mask-image:linear-gradient(to_right,transparent,#000_var(--l),#000_calc(100%-var(--r)),transparent)] data-[more-right]:[mask-image:linear-gradient(to_right,transparent,#000_var(--l),#000_calc(100%-var(--r)),transparent)]';
/** The focus line is inside the button: the row scrolls, and would cut off a ring around it. */
export const switchLook = (on: boolean) =>
  `min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-[17px] text-sm font-medium transition-colors focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-current ${
    on ? 'bg-action text-on-action' : 'text-tx-primary hover:bg-surface2'
  }`;

/** A filter, also with a hidden radio button in it (students/overview/FilterPanel.tsx). */
export const pillLook = (on: boolean) =>
  `inline-flex min-h-[44px] cursor-pointer items-center rounded-full border px-4 text-[15px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface ${
    on ? 'border-primary bg-accent-soft text-primary' : 'border-edge-strong bg-surface text-tx-primary hover:bg-surface2'
  }`;

/** A date, number or text in a row of filters. A list is <FilterSelect>. */
export const FILTER_FIELD =
  'min-h-[44px] min-w-0 rounded-full border border-edge-strong bg-surface px-4 text-base text-tx-primary placeholder:text-tx-secondary focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
/** A search: common/SearchField.tsx only. */
export const SEARCH_BOX =
  'flex min-h-[44px] items-center gap-2 rounded-full border border-edge-strong bg-surface pl-4 pr-1 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary';
export const SEARCH_INPUT = 'h-[42px] min-w-0 flex-1 border-none bg-transparent text-base text-tx-primary outline-none placeholder:text-tx-secondary focus:ring-0';
