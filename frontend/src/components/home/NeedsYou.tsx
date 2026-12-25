import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { dashboardApi } from '@/api';
import { Button } from '@/components/common/Button';
import type { NeedsYou as NeedsYouData, NeedsYouRow } from '@/hooks/useNeedsYou';
import { CardMessage, HeadingButton, HomeSection, LoadError } from './ListCard';

/** The first `limit` rows in their own order, but every urgent one, however many. */
function firstRows(rows: NeedsYouRow[], limit: number): NeedsYouRow[] {
  let room = limit - rows.filter((r) => r.urgent).length;
  return rows.filter((r) => r.urgent || room-- > 0);
}

interface NeedsYouProps {
  data: NeedsYouData;
  /** Show this many, with the rest behind "2 more". Absent: all. */
  limit?: number;
}

/** The one list of warnings, with one button each (docs/ARCHITECTURE.md §104). */
export const NeedsYou = React.forwardRef<HTMLElement, NeedsYouProps>(({ data: { rows, loading, failed, retry }, limit }, ref) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const dismiss = useMutation({
    mutationFn: (notificationId: string) => dashboardApi.dismissAlert(notificationId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['dashboard', 'no-show-alerts'] }),
  });

  /** The first row that "more" brought; null until it is pressed. */
  const [opened, setOpened] = useState<string | null>(null);
  const openedRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (opened) openedRef.current?.focus();
  }, [opened]);
  const shown = limit === undefined || opened ? rows : firstRows(rows, limit);
  const hidden = rows.filter((r) => !shown.includes(r));

  return (
    <HomeSection
      title="Needs you"
      ref={ref}
      aside={hidden.length > 0 && <HeadingButton onClick={() => setOpened(hidden[0].key)}>{hidden.length} more</HeadingButton>}
    >
      <div className="space-y-3">
        {rows.length > 0 && (
          <ul className="page-card divide-y divide-edge">
            {shown.map((row) => (
              <li
                key={row.key}
                ref={row.key === opened ? openedRef : undefined}
                tabIndex={row.key === opened ? -1 : undefined}
                className="flex items-center justify-between gap-3 py-2 pl-[18px] lg:py-1.5 pr-3.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
              >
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
    </HomeSection>
  );
});
NeedsYou.displayName = 'NeedsYou';
