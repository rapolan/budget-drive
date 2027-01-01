import React, { useEffect, useState } from 'react';
import type { ReviewQueueLesson } from '@/api/dashboard';
import { useHoldBadges } from '@/contexts/badgeMoment';
import { markedWords, type MarkAction } from '@/hooks/useLessonStatusActions';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { MarkLessonDialog, type MarkableLesson } from './MarkLessonDialog';

interface MarkLessonsProps {
  /** The Review Queue's lessons, in its order. Fixed when the panel opens. */
  lessons: Omit<ReviewQueueLesson, 'instructorId'>[];
  /** Whether a lesson still waits to be marked, by the newest answer. */
  waiting: (id: string) => boolean;
  /** When that answer came: a later one is looked at again, also when it says the same. */
  readAt: number;
  /** How many wait now, for the last screen. */
  left: number;
  clock: SchoolClock;
  busyRef: React.MutableRefObject<boolean>;
  /** Its place in the history is the page's own (useBackCloses). */
  hasPlace: boolean;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onMarked: (lesson: MarkableLesson) => void;
  onClose: () => void;
}

const noLonger = (names: string[]) =>
  names.length === 0 ? '' : names.length === 1 ? `${names[0]} no longer needs marking` : `${names.length} lessons no longer need marking`;

/**
 * Marking lessons one after another (docs/ARCHITECTURE.md §104): which lesson
 * is next. Every step of marking one is MarkLessonDialog's.
 */
export const MarkLessons: React.FC<MarkLessonsProps> = ({ lessons, waiting, readAt, left, clock, busyRef, hasPlace, fallbackRef, onMarked, onClose }) => {
  // The badges they earn come together, at the end.
  useHoldBadges();
  const [list] = useState(lessons);
  const [at, setAt] = useState(0);
  const [note, setNote] = useState('');
  const [did, setDid] = useState('');

  /** On to the next one that still waits; `passed`: found to be dealt with elsewhere. */
  const moveOn = (what: string, passed: string[] = []) => {
    const names = [...passed];
    let to = at + 1;
    for (; to < list.length && !waiting(list[to].id); to += 1) names.push(list[to].studentName);
    setAt(to);
    setNote(noLonger(names));
    setDid(what);
  };

  const current = at < list.length ? list[at] : undefined;
  const passed = current !== undefined && !waiting(current.id);
  useEffect(() => {
    // While its own save is running, the answer to that decides.
    if (passed && !busyRef.current) moveOn(did, [current.studentName]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passed, current, readAt]);

  const ended = current ? undefined : left === 0 ? 'All done' : `${left} ${left === 1 ? 'lesson' : 'lessons'} still to mark`;
  // The last one stays behind the last screen, which shows nothing of it.
  const { studentName, instructorName, ...lesson } = current ?? list[list.length - 1];
  const next = ended ?? `${did || note ? 'Next: ' : ''}${studentName}, ${at + 1} of ${list.length}`;

  return (
    <MarkLessonDialog
      lesson={{ ...lesson, student: studentName, instructor: instructorName }}
      clock={clock}
      fallbackRef={fallbackRef}
      onClose={onClose}
      onMarked={(marked: MarkableLesson, action: MarkAction) => {
        onMarked(marked);
        moveOn(markedWords(marked.student, action));
      }}
      series={{
        at: at + 1,
        of: list.length,
        ended,
        note: note || undefined,
        said: [did, note, next].filter(Boolean).join('. '),
        onSkip: () => moveOn('Skipped'),
        busyRef,
        hasPlace,
      }}
    />
  );
};
