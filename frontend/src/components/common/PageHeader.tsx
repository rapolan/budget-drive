import React from 'react';

interface PageHeaderProps {
  title: React.ReactNode;
  /** One or two lines under the title. */
  subtitle?: React.ReactNode;
  /** A <BackButton>, beside the title. */
  back?: React.ReactNode;
  /** The page's own buttons: under the title on a phone, at the right otherwise. */
  actions?: React.ReactNode;
  /** Controls on the title's own row, before the actions (Lessons). */
  tools?: React.ReactNode;
  className?: string;
}

/**
 * The one page title (docs/ARCHITECTURE.md section 103). Below 1024px it keeps
 * 64px free on the right for the avatar that AppLayout puts there: beside the
 * title on a phone, beside the buttons too from the sm breakpoint.
 */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, back, actions, tools, className = '' }) => (
  <div className={className}>
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:max-lg:pr-16">
      <div className={`min-w-0 max-sm:pr-16 ${back ? 'flex items-start gap-3' : ''}`}>
        {back}
        <div className="min-w-0">
        <h1 tabIndex={-1} className="rounded text-4xl font-semibold !leading-[1.05] tracking-[-0.035em] text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:text-[34px]">{title}</h1>
        {subtitle && <p className="mt-1.5 text-base leading-snug text-tx-secondary lg:text-[15px]">{subtitle}</p>}
        </div>
      </div>
      {tools && <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-3">{tools}</div>}
      {actions && <div className="flex flex-wrap items-center gap-3 sm:shrink-0 sm:justify-end">{actions}</div>}
    </div>
  </div>
);
