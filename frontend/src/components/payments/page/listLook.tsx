import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadError } from '@/components/home/ListCard';

/** The lists of the Payments page (docs/ARCHITECTURE.md §136): a heading with what it adds up to, and a card with rows. */
export const MoneyList: React.FC<{
  title: string;
  /** Beside the title: "2 students, $250". */
  sum?: React.ReactNode;
  tone?: 'warning';
  children: React.ReactNode;
}> = ({ title, sum, tone, children }) => (
  <section aria-label={title} className="min-w-0">
    <h2 className="mb-2.5 px-0.5 text-lg font-semibold tracking-[-0.01em] text-tx-primary">
      {title}
      {sum && <span className="font-normal text-tx-secondary"> {sum}</span>}
    </h2>
    <ul role="list" className={`page-card divide-y ${tone ? 'divide-status-warning-border !border-status-warning-border !bg-status-warning-bg' : 'divide-edge'}`}>{children}</ul>
  </section>
);

export const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary';

/** A person in a list: a press on the name opens their payments; the amount, the button and the "…" stand beside it. */
export const PersonRow: React.FC<{
  name: string;
  /** What a screen reader hears that the press does. */
  opens: string;
  onOpen: () => void;
  under: React.ReactNode;
  underTone?: string;
  amount: React.ReactNode;
  /** Only on a laptop, between the name and the amount. */
  middle?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ name, opens, onOpen, under, underTone = 'text-tx-secondary', amount, middle, children }) => (
  <li className="flex flex-wrap items-center gap-x-2 py-1 pl-[18px] pr-2.5">
    <button type="button" onClick={onOpen} aria-label={opens} className={`min-h-[56px] min-w-[7rem] flex-1 rounded-2xl py-1.5 text-left [overflow-wrap:anywhere] ${FOCUS}`}>
      <span className="block text-base font-semibold leading-6 text-tx-primary">{name}</span>
      <span className={`block text-sm leading-5 ${underTone}`}>{under}</span>
    </button>
    {middle}
    <div className="ml-auto flex items-center gap-2">
      <span className="text-right text-base font-semibold tabular-nums text-tx-primary">{amount}</span>
      {children}
    </div>
  </li>
);

/** Instead of a list that didn't load, or isn't there yet: never an empty one, never $0. */
export const NoList: React.FC<{ failed: boolean; what: string; onRetry: () => void }> = ({ failed, what, onRetry }) =>
  failed ? <LoadError what={what} onRetry={onRetry} /> : (
    <div role="status" aria-label={`${what}: loading`} className="page-card space-y-5 px-[18px] py-5">
      {[0, 1, 2].map((n) => <Skeleton key={n} height="1.5rem" />)}
    </div>
  );

export const Nothing: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="page-card px-[18px] py-5 text-[15px] text-tx-secondary">{children}</p>;

/** "1 to 50 of 240", and the round arrows. Nothing when it all fits on one page. */
export const Pager: React.FC<{ page: number; limit: number; total: number; totalPages: number; onPage: (page: number) => void }> = ({ page, limit, total, totalPages, onPage }) => {
  if (totalPages <= 1) return null;
  const first = (page - 1) * limit + 1;
  const arrow = '!w-11 !px-0 !text-tx-primary';
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3">
      <p aria-live="polite" className="text-sm text-tx-secondary">
        {first.toLocaleString('en-US')} to {Math.min(first + limit - 1, total).toLocaleString('en-US')} of {total.toLocaleString('en-US')}
      </p>
      <div className="flex gap-2.5">
        <Button variant="secondary" aria-label="Previous page" className={arrow} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </Button>
        <Button variant="secondary" aria-label="Next page" className={arrow} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
};

/** The first fifty of a long list, and a button for more. */
export function useShowMore<T>(rows: T[], step = 50): { shown: T[]; more: React.ReactNode } {
  const [upTo, setUpTo] = useState(step);
  const left = rows.length - upTo;
  return {
    shown: rows.slice(0, upTo),
    more: left > 0 && (
      <li className="p-2">
        <Button variant="ghost" className="w-full !text-primary" onClick={() => setUpTo((n) => n + step)}>Show {Math.min(step, left)} more</Button>
      </li>
    ),
  };
}
