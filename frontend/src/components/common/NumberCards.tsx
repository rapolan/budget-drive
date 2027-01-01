import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { Skeleton } from './Skeleton';

export interface NumberCard {
  icon: LucideIcon;
  /** The tint of the icon, on a laptop. */
  tone: keyof typeof TONES;
  label: string;
  /** The label on a phone, when it is another one. */
  short?: string;
  /** As it is shown: "1,204", "$12,345". */
  value?: string;
  /** Beside the number: "+5 on last month". */
  extra?: string;
  shortExtra?: string;
  /** An extra as long as it usually is, when there always is one: a phone keeps its place free from the start. */
  room?: string;
  /** What a screen reader hears in place of all of it. */
  sentence?: string;
  /** When it comes from another place than the others, and one of them can fail. */
  state?: CardState;
}
type CardState = 'loading' | 'failed' | 'ready';

const TONES = {
  accent: 'bg-accent-soft text-primary',
  violet: 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
  success: 'bg-status-success-bg text-status-success-text',
  quiet: 'bg-surface2 text-tx-secondary',
};

/**
 * Small number cards under a page's title (docs/ARCHITECTURE.md §132). They only
 * show: nothing to press. All sizes of text are in rem, so larger text makes a
 * card higher, or puts fewer beside each other; nothing is ever cut off.
 */
export const NumberCards: React.FC<{
  /** What the list is called: "Students in numbers". */
  label: string;
  cards: NumberCard[];
  state: CardState;
}> = ({ label, cards, state: ofAll }) => {
  const wide = useMediaQuery('(min-width: 1024px)');

  return (
    // role: without it Safari doesn't call a list without bullets a list.
    <ul role="list" aria-label={label} className="flex shrink-0 flex-wrap gap-2 lg:gap-3">
      {cards.map(({ icon: Icon, tone, label: name, short = name, value, extra, shortExtra = extra, room, sentence, state = ofAll }) => {
        const ready = state === 'ready';
        const figure = ready ? value : state === 'failed' ? '–' : <Skeleton width="1.75rem" height="0.875rem" />;
        return (
          <li key={name} className={`page-card flex ${wide ? 'min-h-[56px] flex-[1_1_12rem] items-center px-4 py-1.5' : 'min-h-[58px] flex-[1_1_5.5rem] items-start rounded-[18px] py-2 pl-2.5 pr-1 max-[359px]:pl-2'}`}>
            {wide ? (
              <div aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-3">
                <span className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[11px] ${TONES[tone]}`}>
                  <Icon className="h-[17px] w-[17px]" />
                </span>
                <div className="flex min-h-[1.75rem] shrink-0 items-center whitespace-nowrap text-xl font-semibold tabular-nums text-tx-primary">{figure}</div>
                {/* What doesn't fit beside the label goes below it. */}
                <div className="flex flex-1 flex-wrap items-baseline justify-between gap-x-3 text-tx-secondary">
                  <span className="text-[0.9375rem] leading-5">{name}</span>
                  {ready && extra && <span className="whitespace-nowrap text-sm leading-[1.125rem] tabular-nums">{extra}</span>}
                </div>
              </div>
            ) : (
              <div aria-hidden="true" className="min-w-0 flex-1 text-sm leading-[1.125rem] text-tx-secondary">
                <div>{short}</div>
                <div className="grid">
                  <div className="flex flex-wrap [grid-area:1/1] items-baseline gap-x-1">
                    <div className="flex min-h-[1.375rem] items-center whitespace-nowrap text-lg font-semibold leading-[1.375rem] tabular-nums text-tx-primary">{figure}</div>
                    {ready && shortExtra && <span className="whitespace-nowrap tabular-nums">{shortExtra}</span>}
                  </div>
                  {/* Keeps the height that number and extra need, so the page doesn't move when they come. */}
                  {room && (
                    <div className="invisible flex flex-wrap items-baseline gap-x-1 [grid-area:1/1]">
                      <span data-room="00" className="text-lg font-semibold leading-[1.375rem] tabular-nums before:content-[attr(data-room)]" />
                      <span data-room={room} className="whitespace-nowrap tabular-nums before:content-[attr(data-room)]" />
                    </div>
                  )}
                </div>
              </div>
            )}
            <span className="sr-only">{ready ? sentence : `${name}: ${state === 'loading' ? 'loading' : "couldn't be loaded"}`}</span>
          </li>
        );
      })}
    </ul>
  );
};
