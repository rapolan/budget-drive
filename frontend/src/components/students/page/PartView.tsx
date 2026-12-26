import React from 'react';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadError } from '@/components/home/ListCard';
import { HeadingsDown } from './headingsDown';
import type { Part } from './useStudentParts';

type HeadingProps = React.HTMLAttributes<HTMLHeadingElement> & { level: 1 | 2 | 3; 'data-student'?: string };
/** A heading of the student's own page: an h1, h2 or h3 there, and one lower beside the list. */
export const Heading = React.forwardRef<HTMLHeadingElement, HeadingProps>(({ level, ...rest }, ref) => {
  const Tag = `h${level + React.useContext(HeadingsDown)}` as 'h1' | 'h2' | 'h3' | 'h4';
  return <Tag ref={ref} {...rest} />;
});
Heading.displayName = 'Heading';

/** Nothing is claimed about what isn't here: a grey line while it loads, and what failed with "Try again". */
export function PartView<T>({ part, what, lines = 2, children }: { part: Part<T>; what: string; lines?: number; children: (data: T) => React.ReactNode }) {
  return (
    <>
      {part.failed && <div className="-mx-[18px]"><LoadError what={what} onRetry={part.retry} inCard /></div>}
      {part.data !== undefined
        ? children(part.data)
        : !part.failed && (
            <div role="status" aria-label={`Loading ${what[0].toLowerCase()}${what.slice(1)}`} className="space-y-2.5 py-1.5">
              {Array.from({ length: lines }, (_, i) => <Skeleton key={i} height={16} width={i % 2 ? '45%' : '70%'} />)}
            </div>
          )}
    </>
  );
}

/** "Birth date   Dec 22, 2010". `links`: beside a WordLink, whose line is taller. */
export const Fact: React.FC<{ name: string; links?: boolean; children: React.ReactNode }> = ({ name, links, children }) => (
  <div className={`flex flex-wrap gap-x-4 text-[15px] leading-5 ${links ? '' : 'py-1'}`}>
    <dt className={`w-[88px] shrink-0 text-tx-secondary ${links ? 'pt-3' : ''}`}>{name}</dt>
    <dd className="min-w-0 flex-1 basis-32 break-words text-tx-primary [overflow-wrap:anywhere]">{children}</dd>
  </div>
);

export const Quiet: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="py-1 text-[15px] leading-5 text-tx-secondary">{children}</p>;

export const LINK_LOOK = 'rounded font-medium text-primary underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
/** An email too long for its line goes on after the @, not in the middle of a word. */
export const EmailWords: React.FC<{ children: string }> = ({ children }) => {
  const at = children.indexOf('@') + 1;
  return <span className="min-w-0">{children.slice(0, at)}<wbr />{children.slice(at)}</span>;
};

/** The size a finger needs, and really that size: under one another, none reaches into the next. */
export const LINK_ROOM = 'inline-flex min-h-[44px] min-w-[44px] items-center';
export const WordLink: React.FC<React.AnchorHTMLAttributes<HTMLAnchorElement>> = ({ children, ...rest }) => (
  <a {...rest} className={`${LINK_LOOK} ${LINK_ROOM}`}>{children}</a>
);
