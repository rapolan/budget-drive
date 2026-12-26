import { useMemo } from 'react';
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { certificatesApi, enrollmentsApi, feeFlagsApi, guardiansApi, instructorsApi, lessonsApi, paymentsApi } from '@/api';
import type { Certificate, Enrollment, Lesson, LinkedGuardian, Payment } from '@/types';
import type { FeeFlagHistoryEntry } from '@/api/feeFlags';
import { toDateOnlyString } from '@/utils/timeFormat';

/** One thing the page shows: undefined until it is here, whatever else is. */
export interface Part<T> {
  data: T | undefined;
  failed: boolean;
  retry: () => void;
}

const part = <R, T>(query: UseQueryResult<R>, pick: (answer: R) => T): Part<T> => ({
  data: query.data === undefined ? undefined : pick(query.data),
  failed: query.isError,
  retry: () => void query.refetch(),
});
const rows = <T,>(answer: { data?: T[] }): T[] => answer.data ?? [];
const inOrder = (a: Lesson, b: Lesson) => toDateOnlyString(a.date).localeCompare(toDateOnlyString(b.date)) || a.startTime.localeCompare(b.startTime);

/** The last lesson that took place. `lessons` oldest first. */
export const lastDone = (lessons: Lesson[]): Lesson | undefined => [...lessons].reverse().find((l) => l.status === 'completed');

export interface StudentParts {
  /** Oldest first. */
  lessons: Part<Lesson[]>;
  /** Newest first. */
  payments: Part<Payment[]>;
  fees: Part<FeeFlagHistoryEntry[]>;
  guardians: Part<LinkedGuardian[]>;
  enrollments: Part<Enrollment[]>;
  /** By enrollment. */
  certificates: Part<Record<string, Certificate>>;
  siblings: Part<{ id: string; fullName: string }[]>;
  /** null until the names are here, and for somebody who isn't among them. */
  instructorName: (lesson: Lesson) => string | null;
}

/**
 * What the student's own page reads besides the student (docs/ARCHITECTURE.md
 * §111): the calls the record already made, each for this one student and each
 * on its own, so one that is slow or fails leaves the others alone. `load`
 * false: only what is already here, and nothing is asked for.
 */
export function useStudentParts(id: string, canSeeMoney: boolean, load = true): StudentParts {
  const lessons = useQuery({ queryKey: ['lessons', 'student', id], queryFn: () => lessonsApi.getByStudent(id), enabled: load });
  const payments = useQuery({ queryKey: ['payments', 'student', id], queryFn: () => paymentsApi.getByStudent(id), enabled: load && canSeeMoney });
  const fees = useQuery({ queryKey: ['fee-flags', 'student', id, 'history'], queryFn: () => feeFlagsApi.getHistoryForStudent(id), enabled: load && canSeeMoney });
  const guardians = useQuery({ queryKey: ['students', id, 'guardians'], queryFn: () => guardiansApi.getForStudent(id), enabled: load });
  const enrollments = useQuery({ queryKey: ['students', id, 'enrollments'], queryFn: () => enrollmentsApi.getForStudent(id), enabled: load });
  const instructors = useQuery({ queryKey: ['instructors'], queryFn: () => instructorsApi.getAll(), enabled: load });

  const completed = (enrollments.data?.data ?? []).filter((e) => e.completed).map((e) => e.id);
  const certificates = useQuery({
    queryKey: ['students', id, 'certificates', completed.join(',')],
    queryFn: () => certificatesApi.getForEnrollments(completed),
    enabled: load && enrollments.isSuccess,
  });

  const family = useQueries({
    queries: (guardians.data?.data ?? []).map((g) => ({ queryKey: ['guardians', g.id, 'students'], queryFn: () => guardiansApi.getStudentsForGuardian(g.id), enabled: load })),
  });
  const siblings: StudentParts['siblings'] = {
    data:
      guardians.data && family.every((q) => q.data)
        ? [...new Map(family.flatMap((q) => q.data?.data ?? []).map((s) => [s.id, { id: s.id, fullName: s.fullName }])).values()].filter((s) => s.id !== id)
        : undefined,
    failed: family.some((q) => q.isError),
    retry: () => family.forEach((q) => q.isError && void q.refetch()),
  };

  const names = useMemo(() => instructors.data && new Map(rows(instructors.data).map((i) => [i.id, i.fullName])), [instructors.data]);
  const sorted = useMemo(() => lessons.data && [...rows(lessons.data)].sort(inOrder), [lessons.data]);

  return {
    lessons: { ...part(lessons, rows), data: sorted },
    payments: part(payments, rows),
    fees: part(fees, rows),
    guardians: part(guardians, rows),
    enrollments: part(enrollments, rows),
    certificates: part(certificates, (answer) => answer.data ?? {}),
    siblings,
    instructorName: (lesson) => names?.get(lesson.instructorId) ?? null,
  };
}
