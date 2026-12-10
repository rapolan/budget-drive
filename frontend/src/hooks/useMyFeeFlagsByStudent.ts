import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { feeFlagsApi } from '@/api';
import type { FeeFlagForInstructor } from '@/api/feeFlags';

/**
 * The instructor's own fee flags (§72), newest first: every fee from a lesson
 * they taught that is owed to them, whether or not the student is on their
 * roster. A fee owed to the school never reaches this list.
 */
export function useMyFeeFlags(instructorId: string): FeeFlagForInstructor[] | undefined {
  const { data } = useQuery({
    queryKey: ['instructor-fee-flags', instructorId],
    queryFn: () => feeFlagsApi.getForInstructor(instructorId),
    enabled: Boolean(instructorId),
  });
  return data?.data;
}

/** The same list, grouped by student. */
export function useMyFeeFlagsByStudent(instructorId: string) {
  const flags = useMyFeeFlags(instructorId);
  return useMemo(() => {
    const byStudent = new Map<string, FeeFlagForInstructor[]>();
    for (const flag of flags ?? []) {
      const list = byStudent.get(flag.studentId) ?? [];
      list.push(flag);
      byStudent.set(flag.studentId, list);
    }
    return byStudent;
  }, [flags]);
}
