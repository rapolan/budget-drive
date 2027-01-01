import { isAxiosError } from 'axios';
import { queryOptions } from '@tanstack/react-query';
import { studentsApi } from '@/api';

/** Another school's, a deleted one's, or no id at all: the server says no more than that, and neither do we. */
const isGone = (error: unknown) => isAxiosError(error) && [400, 403, 404].includes(error.response?.status ?? 0);

/**
 * One student as the server has them now: for their own page (docs/ARCHITECTURE.md §111)
 * and for the question before a program is finished (§108), which so are one and the same.
 * null: not found. An answer, so it isn't asked again and takes the place of what was there.
 */
export const studentOf = (id: string) =>
  queryOptions({
    queryKey: ['students', id, 'overview'],
    queryFn: () =>
      studentsApi.getOverviewOf(id).catch((error: unknown) => {
        if (isGone(error)) return null;
        throw error;
      }),
    refetchOnMount: 'always',
  });
