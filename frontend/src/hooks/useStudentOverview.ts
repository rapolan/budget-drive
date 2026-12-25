import { useEffect, useMemo } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { studentsApi } from '@/api';
import type { OverviewQuery, OverviewStudent } from '@/api/students';

/**
 * The students a filter finds, 50 at a time (docs/ARCHITECTURE.md §108). Under
 * ['students', ...], so whatever refreshes the students refreshes this, and
 * §101 empties it. A key per filter: a late answer can't land under another.
 */
export function useStudentOverview(query: OverviewQuery, today: string | null, enabled = true) {
  const result = useInfiniteQuery({
    // `today`: at the school's midnight every step can be another one.
    queryKey: ['students', 'overview', query, today],
    queryFn: ({ pageParam }) => studentsApi.getOverview(query, pageParam),
    initialPageParam: 1,
    getNextPageParam: ({ pagination: { page, totalPages } }) => (page < totalPages ? page + 1 : undefined),
    // Keeps the counts to choose from while another list loads; never its rows.
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
    // Coming back from a student finds every page that was loaded.
    gcTime: 60 * 60 * 1000,
    enabled: enabled && today !== null,
  });
  const { data, isPlaceholderData, isFetching, refetch } = result;

  const rows = useMemo(() => {
    if (!data || isPlaceholderData) return undefined;
    // A student who moved between two pages while they loaded would be there twice.
    const byId = new Map<string, OverviewStudent>();
    for (const page of data.pages) for (const row of page.data) if (!byId.has(row.id)) byId.set(row.id, row);
    return [...byId.values()];
  }, [data, isPlaceholderData]);

  // ... and one who moved the other way would be missing: read all of it again.
  const totals = new Set(data?.pages.map((p) => p.pagination.total));
  const moved = !isPlaceholderData && !isFetching && totals.size > 1;
  useEffect(() => {
    if (moved) void refetch();
  }, [moved, refetch]);

  return { ...result, rows, last: data?.pages[data.pages.length - 1] };
}
