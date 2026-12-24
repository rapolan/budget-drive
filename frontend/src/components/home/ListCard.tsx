import React from 'react';
import { Button } from '@/components/common/Button';

/** A heading and the card under it: Home's one shape for a list. */
export const HomeSection = React.forwardRef<
  HTMLElement,
  { title: string; hideTitleOnLaptop?: boolean; aside?: React.ReactNode; className?: string; children: React.ReactNode }
>(({ title, hideTitleOnLaptop, aside, className = '', children }, ref) => (
  <section ref={ref} tabIndex={-1} aria-label={title} className={`min-w-0 focus:outline-none ${className}`}>
    <div className={`mb-2.5 flex items-baseline justify-between gap-3 ${hideTitleOnLaptop ? 'lg:max-[1599px]:sr-only' : ''}`}>
      <h2 className="text-lg font-semibold tracking-[-0.01em] text-tx-primary">{title}</h2>
      {aside}
    </div>
    {children}
  </section>
));
HomeSection.displayName = 'HomeSection';

export const CardMessage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="page-card px-[18px] py-5 text-sm text-tx-secondary">{children}</p>
);

/** Never an empty list in place of one that didn't load. */
export const LoadError: React.FC<{ what: string; onRetry: () => void }> = ({ what, onRetry }) => (
  <div role="alert" className="page-card flex flex-wrap items-center justify-between gap-3 px-[18px] py-2">
    <p className="text-sm text-status-danger-text">{what} didn&apos;t load.</p>
    <Button variant="secondary" onClick={onRetry}>
      Try again
    </Button>
  </div>
);
