import React from 'react';
import { Button } from '@/components/common/Button';

/** A heading and the card under it: Home's one shape for a list. */
export const HomeSection = React.forwardRef<
  HTMLElement,
  { title: string; aside?: React.ReactNode; children: React.ReactNode }
>(({ title, aside, children }, ref) => (
  <section ref={ref} tabIndex={-1} aria-label={title} className="min-w-0 focus:outline-none">
    <div className="mb-2.5 flex items-baseline justify-between gap-3">
      <h2 className="text-lg font-semibold tracking-[-0.01em] text-tx-primary">{title}</h2>
      {aside}
    </div>
    {children}
  </section>
));
HomeSection.displayName = 'HomeSection';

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
