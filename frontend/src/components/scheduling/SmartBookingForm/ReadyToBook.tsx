import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Loader2 } from 'lucide-react';
import { studentsApi } from '@/api';
import { Button } from '@/components/common';
import { Skeleton } from '@/components/common/Skeleton';
import { studentName, toBookLine } from '@/utils/studentCards';
import { LINK, WRAP } from './parts';

/** The first of them; the search has everybody. */
const SHOWN = 20;

/** A student to press, in either list of "Who is the lesson for?". */
export const PersonRow: React.FC<{ name: string; text: string; busy: boolean; disabled: boolean; onChoose: () => void }> = ({ name, text, busy, disabled, onChoose }) => (
  <li className="border-t border-edge first:border-t-0">
    <button
      type="button"
      disabled={disabled}
      onClick={onChoose}
      className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-surface2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
    >
      <span className={WRAP}>
        <span className="block text-base font-semibold leading-[1.375rem] text-tx-primary">{name}</span>
        <span className="block text-sm leading-[1.1875rem] text-tx-secondary">{text}</span>
      </span>
      {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
    </button>
  </li>
);

interface Props {
  /** The school's date; null when it didn't load. */
  today: string | null;
  /** The date is on its way. */
  waiting: boolean;
  /** The one that was pressed and is on its way. */
  opening: string | null;
  onChoose: (id: string) => void;
  /** To the search field. */
  onSearch: () => void;
}

/**
 * The students who have a lesson to book, as the Students page finds them with "To
 * book" (docs/ARCHITECTURE.md §108, §129). Who that is, how many and in what order
 * is the server's to say; one request, whatever the size of the school.
 */
export const ReadyToBook: React.FC<Props> = ({ today, waiting, opening, onChoose, onSearch }) => {
  const { data, isError, isFetching, refetch } = useQuery({
    // Under ['students', ...]: a booking makes it old. `today`: at midnight the steps can be others.
    queryKey: ['students', 'overview', 'ready-to-book', today],
    queryFn: () => studentsApi.getOverview({ status: 'active', step: 'book' }, 1, SHOWN),
    enabled: !waiting,
  });
  const failed = isError && !data && !isFetching;
  const total = data?.pagination.total;
  const nobody = 'Nobody is waiting for a lesson. Search for a student.';

  return (
    <section aria-labelledby="ready-to-book" className="pb-4 pt-5">
      <h3 id="ready-to-book" aria-label={total ? `Ready to book, ${total}` : undefined} className="mb-2 flex items-baseline justify-between gap-3 px-0.5 text-[17px] font-semibold leading-6 text-tx-primary">
        Ready to book{total ? <span className="text-sm font-normal tabular-nums text-tx-secondary">{total.toLocaleString('en-US')}</span> : null}
      </h3>
      <p role="status" className="sr-only">{total === undefined ? '' : total === 0 ? nobody : `${total} ready to book`}</p>
      {failed ? (
        <div role="alert" className="page-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <p className={`text-[15px] leading-5 text-status-danger-text ${WRAP}`}>The students who are ready to book didn&apos;t load. You can still search.</p>
          <Button variant="secondary" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : !data ? (
        <div className="page-card overflow-hidden" data-testid="ready-loading" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex min-h-[60px] flex-col justify-center gap-2 border-t border-edge px-4 first:border-t-0">
              <Skeleton width="45%" height={15} className="motion-reduce:animate-none" />
              <Skeleton width="30%" height={12} className="motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      ) : data.data.length === 0 ? (
        <p aria-hidden="true" className={`page-card px-4 py-4 text-[15px] leading-5 text-tx-secondary ${WRAP}`}>{nobody}</p>
      ) : (
        <>
          <ul aria-label="Ready to book" className="page-card overflow-hidden">
            {data.data.map((s) => (
              <PersonRow key={s.id} name={studentName(s)} text={toBookLine(s, today)} busy={opening === s.id} disabled={opening !== null} onChoose={() => onChoose(s.id)} />
            ))}
          </ul>
          {total! > data.data.length && (
            <button type="button" className={`${LINK} mt-2`} onClick={onSearch}>
              Search for anybody else <ChevronRight className="ml-1 h-4 w-4 -rotate-90" aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </section>
  );
};
