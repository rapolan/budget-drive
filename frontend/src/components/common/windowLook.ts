/** The fields of a window (docs/ARCHITECTURE.md §133). 16px on a phone too: with less an iPhone zooms in. */
export const WINDOW_FIELD =
  'block min-h-[48px] w-full rounded-2xl border border-edge-strong bg-surface px-3.5 py-2.5 text-base text-tx-primary placeholder:text-tx-secondary focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
export const WINDOW_LABEL = 'mb-1.5 block text-[0.9375rem] font-semibold leading-5 text-tx-primary';
/** One of a few that can be chosen, with a real radio button or checkbox in it. */
export const windowChoice = (on: boolean) =>
  `flex min-h-[48px] cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-2 text-[0.9375rem] leading-5 text-tx-primary transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface ${on ? 'border-primary bg-accent-soft' : 'border-edge-strong hover:bg-surface2'}`;
