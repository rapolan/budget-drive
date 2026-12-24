import { useQuery } from '@tanstack/react-query';
import { approvalsApi } from '@/api';

/**
 * The count beside Approvals: for owner/admin (and staff allowed to approve
 * certificates) what is waiting for them; for staff, their own open requests.
 * Only office roles may ask the server for it, so the others pass false.
 */
export function useApprovalsCount(enabled: boolean): { count: number; label: string } {
  const { data } = useQuery({
    queryKey: ['approvals', 'summary'],
    queryFn: () => approvalsApi.summary(),
    staleTime: 30_000,
    enabled,
  });
  const count = (enabled && data && (data.waiting || data.myPending)) || 0;
  return { count, label: data?.waiting ? 'waiting for approval' : 'of your requests waiting' };
}
