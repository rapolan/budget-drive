import React, { useRef } from 'react';
import { Button } from '@/components/common/Button';
import { MoreBelow, useMoreBelow } from '@/components/common/MoreBelow';

/** A heading and the card under it: Home's one shape for a list. From 1024px it can be lower than its list: see ScrollCard. */
export const HomeSection: React.FC<{ title: string; aside?: React.ReactNode; children?: React.ReactNode }> = ({ title, aside, children }) => (
  <section aria-label={title} className="min-w-0 lg:flex lg:max-h-full lg:min-h-0 lg:flex-col">
    <div className="mb-2.5 flex shrink-0 items-baseline justify-between gap-3 max-lg:flex-wrap">
      <h2 tabIndex={-1} className="rounded text-lg font-semibold tracking-[-0.01em] text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{title}</h2>
      {aside}
    </div>
    {children}
  </section>
);

/** The card of a list that scrolls in itself when the page has less room for it (§131). Below 1024px the page scrolls. */
export const ScrollCard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const box = useRef<HTMLDivElement>(null);
  const more = useMoreBelow(box);
  return (
    <div className="page-card lg:flex lg:min-h-0 lg:flex-col">
      <div ref={box} className="lg:min-h-0 lg:overflow-y-auto lg:rounded-[21px] lg:[scroll-padding:6px_0]">{children}</div>
      {more && <MoreBelow />}
    </div>
  );
};

/** A button beside a section's heading, as high as a finger needs without making the heading higher. */
export const HeadingButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <Button variant="ghost" onClick={onClick} className="-my-3 -mr-1 shrink-0 !px-1 !font-semibold !text-primary">
    {children}
  </Button>
);

export const CardMessage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="page-card px-[18px] py-5 text-sm text-tx-secondary">{children}</p>
);

/** Never an empty list in place of one that didn't load. */
export const LoadError: React.FC<{ what: string; onRetry: () => void; inCard?: boolean }> = ({ what, onRetry, inCard }) => (
  <div role="alert" className={`${inCard ? '' : 'page-card '}flex flex-wrap items-center justify-between gap-3 px-[18px] py-2`}>
    <p className="text-sm text-status-danger-text">{what} didn&apos;t load.</p>
    <Button variant="secondary" onClick={onRetry}>
      Try again
    </Button>
  </div>
);
