import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { dashboardApi } from '@/api';
import { Button } from '@/components/common/Button';
import type { NeedsYou as NeedsYouData } from '@/hooks/useNeedsYou';
import { CardMessage, LoadError } from './ListCard';

/** The one list of warnings, with one button each (docs/ARCHITECTURE.md §104). */
export const NeedsYou: React.FC<{ data: NeedsYouData }> = ({ data: { rows, loading, failed, retry } }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const dismiss = useMutation({
    mutationFn: (notificationId: string) => dashboardApi.dismissAlert(notificationId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['dashboard', 'no-show-alerts'] }),
  });

  return (
    <div className="space-y-3">
      {rows.length > 0 && (
        <ul className="page-card divide-y divide-edge">
          {rows.map((row) => (
            <li key={row.key} className="flex items-center justify-between gap-3 py-2 pl-[18px] pr-3.5">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold leading-snug text-tx-primary">{row.title}</p>
                {row.detail && <p className="truncate text-[13px] text-tx-secondary" title={row.detail}>{row.detail}</p>}
                {row.dismissId && dismiss.isError && (
                  <p role="alert" className="text-[13px] text-status-danger-text">That didn&apos;t save. Try again.</p>
                )}
              </div>
              <div className="flex shrink-0 gap-1.5">
                {row.dismissId && (
                  <Button variant="ghost" disabled={dismiss.isPending} aria-label="Dismiss no-show alert" onClick={() => dismiss.mutate(row.dismissId!)} className="!px-3">
                    Dismiss
                  </Button>
                )}
                <Button variant="secondary" aria-label={`${row.button}: ${row.title}`} onClick={() => navigate(row.to, { state: row.state })}>
                  {row.button}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {failed && <LoadError what="Part of this list" onRetry={retry} />}
      {rows.length === 0 && !failed && <CardMessage>{loading ? 'Checking...' : 'Nothing needs you right now'}</CardMessage>}
    </div>
  );
};
