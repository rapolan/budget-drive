import React from 'react';
import { Button } from '@/components/common';
import { ProgressRing } from '@/components/students/overview/ProgressRing';
import type { Lesson } from '@/types';
import { hoursOf, type LessonStudent } from '@/utils/instructorDay';
import { monthDay } from '@/utils/lessonsCalendar';
import { format12Hour } from '@/utils/timeFormat';
import { CallAndDirections } from './CallAndDirections';

interface NextLessonProps {
  lesson: Lesson;
  now: boolean;
  student: LessonStudent;
  /** "Owes you $50 ..." (§72), on the student's next lesson only. */
  owes?: React.ReactNode;
  onFinish: () => void;
  onNoShow: () => void;
  onCancel: () => void;
  onDetails: () => void;
}

/** The lesson an instructor is on the way to, or in: when, who, where and what was practised last time. */
export const NextLesson: React.FC<NextLessonProps> = ({ lesson, now, student: { ring, place, lastNote }, owes, onFinish, onNoShow, onCancel, onDetails }) => {
  const name = lesson.studentName || 'Unknown Student';
  return (
    <section aria-label={now ? 'Now' : 'Next lesson'} className="page-card p-[18px] shadow-[0_8px_24px_rgba(11,18,32,0.08)]">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[0.9375rem] font-semibold leading-5 text-primary">{now ? `Now, until ${format12Hour(lesson.endTime)}` : `Next, ${hoursOf(lesson)}`}</p>
          <h2 className="mt-1 break-words text-2xl font-semibold leading-[1.875rem] tracking-[-0.02em] text-tx-primary [overflow-wrap:anywhere]">{name}</h2>
          <p className="flex flex-wrap items-center gap-x-3 text-[0.9375rem] leading-5 text-tx-secondary">
            {place}
            <Button
              variant="ghost"
              onClick={onDetails}
              aria-label={`Details of the lesson with ${name}`}
              className="-my-3 -ml-2 min-w-[44px] !px-2 !text-[0.9375rem] !text-primary"
            >
              Details
            </Button>
          </p>
        </div>
        {ring && <ProgressRing ring={ring} />}
      </div>
      {owes}
      <p className="mt-2 break-words text-base leading-snug text-tx-primary [overflow-wrap:anywhere]">{lesson.pickupAddress?.trim() || 'No pickup address'}</p>
      <CallAndDirections lesson={lesson} />
      {lastNote && (
        <p className="mt-3 line-clamp-6 whitespace-pre-line break-words rounded-2xl bg-surface2 px-3.5 py-3 text-[0.9375rem] leading-[1.375rem] text-tx-secondary [overflow-wrap:anywhere]">
          <strong className="font-semibold text-tx-primary">Last time, {monthDay(lastNote.date)}:</strong> {lastNote.note}
        </p>
      )}
      {now && (
        <div className="mt-3.5">
          <Button onClick={onFinish} className="!min-h-[50px] w-full !text-base !font-semibold">Finish lesson</Button>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Button variant="ghost" onClick={onNoShow} className="flex-1 basis-32 !text-[0.9375rem] !text-tx-secondary">Didn&apos;t show up</Button>
            <Button variant="ghost" onClick={onCancel} className="flex-1 basis-32 !text-[0.9375rem] !text-status-danger-text">Cancel lesson</Button>
          </div>
        </div>
      )}
    </section>
  );
};
