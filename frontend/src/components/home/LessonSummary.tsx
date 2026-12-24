import React from 'react';
import { Button } from '@/components/common/Button';
import { ModalShell } from '@/components/common/ModalShell';
import { stateWord, type HomeLesson } from '@/utils/homeDay';
import { format12Hour } from '@/utils/timeFormat';
import { FocusTrap } from './FocusTrap';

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
  <ModalShell maxWidth="max-w-sm">
    <FocusTrap label="Lesson" onEscape={onClose} fallbackRef={fallbackRef} className="p-6">
      <h2 className="break-words text-lg font-semibold text-tx-primary">{student}</h2>
      <p className="mt-1 text-sm text-tx-secondary">
        {day && `${day}, `}
        {format12Hour(lesson.startTime)} to {format12Hour(lesson.endTime)}
      </p>
      <p className="text-sm text-tx-secondary">{instructor}</p>
      <p className="mt-2 text-sm font-medium text-tx-primary">{stateWord(state, false)}</p>
      <Button variant="secondary" onClick={onClose} className="mt-5 w-full">
        Close
      </Button>
    </FocusTrap>
  </ModalShell>
);
