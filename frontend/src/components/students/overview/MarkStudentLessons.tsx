import React, { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { MarkLessons } from '@/components/home/MarkLessons';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { studentName } from '@/utils/studentCards';

interface MarkStudentLessonsProps {
  student: OverviewStudent;
  clock: SchoolClock;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}

/**
 * The lessons of one student one after another, as on Home (docs/ARCHITECTURE.md
 * §104, §108). Which of them still wait says the Review Queue, as it does there.
 */
export const MarkStudentLessons: React.FC<MarkStudentLessonsProps> = ({ student, clock, fallbackRef, onClose }) => {
  const queue = useQuery({ queryKey: ['dashboard', 'review-queue'], queryFn: () => dashboardApi.getReviewQueue(), refetchOnMount: 'always' });
  const [lessons] = useState(() => (student.lessonsToMark ?? []).map((l) => ({ ...l, studentId: student.id, studentName: studentName(student), instructorName: l.instructorName ?? '' })));
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(false);

  // What was kept from an earlier visit to Home may be older than this student.
  const fresh = queue.isSuccess && queue.isFetchedAfterMount ? queue.data.data?.days.flatMap((day) => day.lessons) : undefined;
  const waiting = (fresh ?? lessons).filter((l) => l.studentId === student.id && !marked.has(l.id));

  return (
    <MarkLessons
      lessons={lessons}
      waiting={(id) => waiting.some((l) => l.id === id)}
      readAt={queue.dataUpdatedAt}
      left={waiting.length}
      clock={clock}
      busyRef={busy}
      hasPlace={false}
      fallbackRef={fallbackRef}
      onMarked={({ id }) => setMarked((before) => new Set(before).add(id))}
      onClose={onClose}
    />
  );
};
