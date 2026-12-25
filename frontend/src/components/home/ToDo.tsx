import React, { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import type { ReviewQueueLesson } from '@/api/dashboard';
import { Button } from '@/components/common/Button';
import { firstRows, useDismissNoShow, type NeedsYou } from '@/hooks/useNeedsYou';
import { addCalendarDays, formatCalendarDate, parseLocalDate, toDateOnlyString } from '@/utils/timeFormat';
import { CardMessage, HomeSection, LoadError } from './ListCard';
import { ROW } from './PhoneDay';

const ROWS = 5;

/** "Oldest from Monday": a weekday only while there is one like it. */
function since(date: string, today: string): string {
  if (date === today) return 'today';
  if (date === addCalendarDays(today, -1)) return 'yesterday';
  if (date > addCalendarDays(today, -7)) return parseLocalDate(date).toLocaleDateString('en-US', { weekday: 'long' });
  return date.slice(0, 4) === today.slice(0, 4) ? parseLocalDate(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : formatCalendarDate(date);
}

interface ToDoProps {
  today: string;
  /** The Review Queue's lessons, oldest first; undefined until they are in. */
  toMark: ReviewQueueLesson[] | undefined;
  queueFailed: boolean;
  onRetryQueue: () => void;
  needsYou: NeedsYou;
  canWrite: boolean;
  onMark: () => void;
  /** The rows behind "3 more" are shown. */
  all: boolean;
  onAll: () => void;
}

const Words: React.FC<{ title: string; detail?: string }> = ({ title, detail }) => (
  <span className="min-w-0 flex-1">
    <span className="block break-words text-base font-semibold leading-snug text-tx-primary">{title}</span>{' '}
    {detail && <span className="block break-words text-sm text-tx-secondary">{detail}</span>}
  </span>
);

/** Below 1024px: everything that waits for someone, in one list (docs/ARCHITECTURE.md §104). */
export const ToDo: React.FC<ToDoProps> = ({ today, toMark, queueFailed, onRetryQueue, needsYou, canWrite, onMark, all, onAll }) => {
  const navigate = useNavigate();
  const dismiss = useDismissNoShow();

  const waiting = toMark && toMark.length > 0 ? toMark : null;
  const markRow = waiting && {
    key: 'mark',
    title: `${waiting.length} ${waiting.length === 1 ? 'lesson' : 'lessons'} to mark`,
    detail: `Oldest from ${since(toDateOnlyString(waiting[0].date), today)}`,
    urgent: false,
  };
  const rows = [...(markRow ? [markRow] : []), ...needsYou.rows];
  const shown = all ? rows : firstRows(rows, ROWS);
  const hidden = rows.filter((r) => !shown.includes(r));

  const listRef = useRef<HTMLUListElement>(null);
  const firstNew = useRef<string | null>(null);
  useEffect(() => {
    if (!all || !firstNew.current) return;
    const key = firstNew.current;
    firstNew.current = null;
    [...(listRef.current?.children ?? [])].find((li) => (li as HTMLElement).dataset.row === key)?.querySelector('button')?.focus();
  }, [all]);

  const failed = needsYou.failed || queueFailed;
  const loading = needsYou.loading || (!toMark && !queueFailed);

  return (
    <HomeSection title="To do">
      <div className="space-y-3">
        {rows.length > 0 && (
          <div className="page-card divide-y divide-edge overflow-hidden">
            <ul ref={listRef} className="divide-y divide-edge">
              {shown.map((row) => {
                if (row === markRow) {
                  return (
                    <li key={row.key} data-row={row.key} className="flex flex-wrap items-center">
                      {canWrite ? (
                        <>
                          <button type="button" onClick={() => navigate('/review-queue')} className={`${ROW} flex-[1_1_10rem]`}>
                            <Words title={row.title} detail={row.detail} />
                          </button>
                          <Button
                            variant="secondary"
                            aria-label={`Mark ${waiting!.length} ${waiting!.length === 1 ? 'lesson' : 'lessons'}`}
                            onClick={(event) => {
                              // Safari doesn't focus a button that is tapped, and the panel gives the focus back.
                              event.currentTarget.focus({ preventScroll: true });
                              onMark();
                            }}
                            className="my-1 ml-auto mr-3 shrink-0 !border-transparent !bg-status-warning-border/60 !text-[0.9375rem] !font-semibold !text-status-warning-text hover:brightness-95"
                          >
                            Mark
                          </Button>
                        </>
                      ) : (
                        // The Review Queue is not a viewer's page.
                        <p className={ROW}>
                          <Words title={row.title} detail={row.detail} />
                        </p>
                      )}
                    </li>
                  );
                }
                const need = row as NeedsYou['rows'][number];
                return (
                  <li key={need.key} data-row={need.key}>
                    <div className="flex flex-wrap items-center">
                      <button type="button" onClick={() => navigate(need.to, { state: need.state })} className={`${ROW} flex-[1_1_10rem]`}>
                        <Words title={need.title} detail={need.detail} />
                        {!need.dismissId && <ChevronRight aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-tx-primary" />}
                      </button>
                      {need.dismissId && (
                        <Button variant="ghost" disabled={dismiss.isPending} aria-label="Dismiss no-show alert" onClick={() => dismiss.mutate(need.dismissId!)} className="ml-auto mr-1 shrink-0 !px-3">
                          Dismiss
                        </Button>
                      )}
                    </div>
                    {need.dismissId && dismiss.isError && (
                      <p role="alert" className="px-4 pb-2 text-sm text-status-danger-text">That didn&apos;t save. Try again.</p>
                    )}
                  </li>
                );
              })}
            </ul>
            {hidden.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  firstNew.current = hidden[0].key;
                  onAll();
                }}
                className={`${ROW} text-base font-semibold text-primary`}
              >
                {hidden.length} more
              </button>
            )}
          </div>
        )}
        {failed && (
          <LoadError
            what="Part of this list"
            onRetry={() => {
              if (needsYou.failed) needsYou.retry();
              if (queueFailed) onRetryQueue();
            }}
          />
        )}
        {rows.length === 0 && !failed && <CardMessage>{loading ? 'Checking...' : 'Nothing needs you right now'}</CardMessage>}
      </div>
    </HomeSection>
  );
};
