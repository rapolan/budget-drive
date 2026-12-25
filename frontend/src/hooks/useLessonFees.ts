import { useQuery } from '@tanstack/react-query';
import { feeFlagsApi } from '@/api/feeFlags';
import { sortFees } from '@/utils/lessonFees';

/**
 * The fees a lesson has right now, for a decision about them: always asked for
 * again, and `fees` stays undefined until that answer is in (§107).
 */
export function useLessonFees(lesson: { id: string; studentId: string }, enabled: boolean) {
  const query = useQuery({
    queryKey: ['fee-flags', 'student', lesson.studentId, 'history'],
    queryFn: () => feeFlagsApi.getHistoryForStudent(lesson.studentId),
    enabled,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const history = query.isFetching || query.isError ? undefined : query.data?.data;
  return {
    fees: history && sortFees(history.filter((fee) => fee.lessonId === lesson.id)),
    failed: enabled && !query.isFetching && !history,
    retry: () => void query.refetch(),
  };
}
