import React, { useState } from 'react';
import { Button } from '@/components/common';
import type { Lesson } from '@/types';
import { hoursOf } from '@/utils/instructorDay';
import { shortTime } from '@/utils/homeDay';

/** A heading with how many there are, and the card under it. */
export const DaySection: React.FC<{ title: string; count?: number; hint?: string; amber?: boolean; children: React.ReactNode }> = ({ title, count, hint, amber, children }) => (
  <section aria-label={title} className="min-w-0">
    <h2 className="mb-2.5 text-lg font-semibold tracking-[-0.01em] text-tx-primary">
      {title}
      {count !== undefined && <span className="font-normal text-tx-secondary"> {count}</span>}
    </h2>
    {hint && <p className="-mt-1.5 mb-2.5 text-sm text-tx-secondary">{hint}</p>}
    <div className={`page-card ${amber ? '!border-status-warning-border !bg-status-warning-bg' : ''}`}>{children}</div>
  </section>
);

const FIRST = 5;

/** Lessons as rows. A long list opens with its first five. */
export const LessonRows: React.FC<{ lessons: Lesson[]; amber?: boolean; row: (lesson: Lesson) => React.ReactNode }> = ({ lessons, amber, row }) => {
  const [all, setAll] = useState(false);
  const shown = all ? lessons : lessons.slice(0, FIRST);
  return (
    <>
      <ul className={`divide-y ${amber ? 'divide-status-warning-border' : 'divide-edge'}`}>{shown.map(row)}</ul>
      {shown.length < lessons.length && (
        <Button variant="ghost" onClick={() => setAll(true)} className={`w-full !rounded-b-[21px] !rounded-t-none border-t !font-semibold !text-primary ${amber ? 'border-status-warning-border' : 'border-edge'}`}>
          Show {lessons.length - shown.length} more
        </Button>
      )}
    </>
  );
};

/** One lesson: its start, who, a line about it, and what can be done. */
export const LessonRow: React.FC<{ lesson: Lesson; line?: React.ReactNode; extra?: React.ReactNode; children?: React.ReactNode }> = ({ lesson, line, extra, children }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-[18px] py-3">
    <p className="w-11 min-w-fit shrink-0 text-base font-semibold tabular-nums text-tx-primary">
      <span aria-hidden="true">{shortTime(lesson.startTime)}</span>
      <span className="sr-only">{hoursOf(lesson)}</span>
    </p>
    <div className="min-w-0 flex-1 basis-28">
      <p className="break-words text-base font-semibold leading-[1.375rem] text-tx-primary [overflow-wrap:anywhere]">{lesson.studentName || 'Unknown Student'}</p>
      {line && <p className="line-clamp-2 break-words text-[0.9375rem] leading-5 text-tx-secondary [overflow-wrap:anywhere]">{line}</p>}
      {extra}
    </div>
    {children && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">{children}</div>}
  </li>
);
