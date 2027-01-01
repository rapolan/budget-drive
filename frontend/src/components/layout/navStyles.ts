import clsx from 'clsx';

/** One item of the rail or the bar: the icon above its name. */
export const tileClasses = (place: 'rail' | 'bar', selected: boolean): string =>
  clsx(
    'flex flex-col items-center justify-center gap-1 text-center font-medium transition-colors',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
    place === 'rail'
      ? 'min-h-[58px] w-full shrink-0 py-1 rounded-[18px] text-sm leading-tight'
      : 'h-[54px] min-w-0 flex-1 rounded-[27px] px-0.5 text-[11px] leading-[1.15]',
    selected ? 'bg-accent-soft text-primary' : 'text-tx-primary hover:bg-surface3/50'
  );

/** A row in More, the account menu and the phone sheet. */
export const rowClasses = (selected = false): string =>
  clsx(
    'flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[15px] font-medium transition-colors',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
    selected ? 'bg-accent-soft text-primary' : 'text-tx-primary hover:bg-surface3/50'
  );
