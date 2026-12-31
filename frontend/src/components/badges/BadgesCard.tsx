import React from 'react';
import { Skeleton } from '@/components/common/Skeleton';
import { Heading } from '@/components/students/page/PartView';
import { useStudentBadges } from '@/hooks/useStudentBadges';
import { Badges } from './Badges';

/**
 * The card "Badges" on a student's page, the office's and the instructor's.
 * Without badges, or when they can't load, there is no card and the page is
 * complete without it.
 */
export const BadgesCard: React.FC<{
  studentId: string;
  today: string;
  /** In a driving program; driver education has no badges. */
  drives: boolean;
  className?: string;
}> = ({ studentId, today, drives, className = '' }) => {
  const { data, isError } = useStudentBadges(studentId, drives);
  if (!drives || (data ? data.length === 0 : isError)) return null;
  return (
    <section aria-label="Badges" className={`page-card min-w-0 px-[18px] pb-3 pt-[15px] ${className}`}>
      <Heading level={2} className="mb-1.5 text-[17px] font-semibold tracking-[-0.01em] text-tx-primary">Badges</Heading>
      {data ? (
        <Badges badges={data} today={today} />
      ) : (
        // As high as what comes, so that nothing under it moves.
        <div role="status" aria-label="Loading badges" className="pb-1.5 pt-1"><Skeleton height="6.125rem" /></div>
      )}
    </section>
  );
};
