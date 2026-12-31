import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { feeFlagsApi } from '@/api';
import type { FeeToCollect } from '@/api/feeFlags';

/**
 * What the instructor is asked to collect for a colleague (§72), by their own
 * lesson. The server decides which lessons, by the school's day: `today` asks
 * again when a page stays open past midnight.
 */
export function useFeesToCollect(instructorId: string, today: string | null | undefined) {
  const { data } = useQuery({
    queryKey: ['fees-to-collect', instructorId, today],
    queryFn: () => feeFlagsApi.getToCollect(instructorId),
    enabled: Boolean(instructorId && today),
  });
  return useMemo(() => {
    const byLesson = new Map<string, FeeToCollect[]>();
    for (const fee of data?.data ?? []) byLesson.set(fee.lessonId, [...(byLesson.get(fee.lessonId) ?? []), fee]);
    return byLesson;
  }, [data]);
}
