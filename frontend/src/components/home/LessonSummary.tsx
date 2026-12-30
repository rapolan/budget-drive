import React from 'react';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard } from '@/components/common/GlassWindow';
import { stateWord, type HomeLesson } from '@/utils/homeDay';
import { format12Hour } from '@/utils/timeFormat';

/**
 * What a viewer gets for a lesson: the words already on Home, in full. The
 * office's LessonDetailsPanel edits, and shows a phone number and a balance.
 */
export const LessonSummary: React.FC<{
  item: HomeLesson;
  /** Absent on Home, where every lesson is today's. */
  day?: string;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}> = ({ item: { lesson, student, instructor, state }, day, fallbackRef, onClose }) => (
  <GlassWindow title={student} label="Lesson" width="sm" justShows onClose={onClose} fallbackRef={fallbackRef} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <WindowCard>
      <p>
        {day && `${day}, `}
        {format12Hour(lesson.startTime)} to {format12Hour(lesson.endTime)}
      </p>
      <p>{instructor}</p>
      <p className="mt-2 font-semibold text-tx-primary">{stateWord(state, false)}</p>
    </WindowCard>
  </GlassWindow>
);
