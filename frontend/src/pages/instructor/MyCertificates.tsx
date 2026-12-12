import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Award, ScanLine } from 'lucide-react';
import { certificateStockApi } from '@/api';
import { STATE_LABELS } from '@/api/certificateStock';
import { Button, EmptyState, LoadingSpinner } from '@/components/common';
import { formatCalendarDate } from '@/utils/timeFormat';

/**
 * An instructor's own certificate forms (docs/ARCHITECTURE.md §74),
 * read-only: the DL 400D forms they hold now, and what the office recorded
 * for the ones they handed back on a worksheet. Never a date of birth,
 * permit number or another instructor's forms - the server sends none.
 */
export const InstructorMyCertificatesPage: React.FC = () => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['certificate-stock', 'mine'],
    queryFn: () => certificateStockApi.mine(),
  });

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-tx-primary">My certificates</h1>
          <p className="mt-1 text-sm text-tx-muted">The blank DL 400D forms you hold, and what the office recorded from your worksheets.</p>
        </div>
        <Button variant="secondary" size="sm" disabled title="Coming soon">
          <ScanLine className="h-4 w-4" />
          Scan · coming soon
        </Button>
      </div>

      {isLoading && (
        <div className="flex justify-center py-12">
          <LoadingSpinner />
        </div>
      )}
      {isError && <p className="text-sm text-status-danger-text">Couldn&apos;t load your certificates.</p>}

      {data && (
        <>
          <section>
            <h2 className="text-sm font-semibold text-tx-primary mb-3">Forms you hold ({data.holding.length})</h2>
            {data.holding.length === 0 ? (
              <EmptyState icon={<Award className="h-10 w-10" />} title="You hold no blank forms" description="The office hands out DL 400D forms." />
            ) : (
              <ul className="rounded-xl border border-edge bg-surface divide-y divide-edge">
                {data.holding.map((h) => (
                  <li key={h.serialNumber} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="font-mono text-sm text-tx-primary">{h.serialNumber}</span>
                    <span className={`text-xs ${h.heldTooLong ? 'font-semibold text-status-warning-text' : 'text-tx-muted'}`}>
                      Since {formatCalendarDate(h.heldSince)} · {h.daysHeld} day{h.daysHeld === 1 ? '' : 's'}
                      {h.heldTooLong && ` - over ${data.heldTooLongDays} days, hand in your worksheet`}
                      {h.pendingApproval && ' · waiting for approval'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="text-sm font-semibold text-tx-primary mb-3">Recorded by the office</h2>
            {data.recorded.length === 0 ? (
              <p className="text-sm text-tx-muted">Nothing recorded yet.</p>
            ) : (
              <ul className="rounded-xl border border-edge bg-surface divide-y divide-edge">
                {data.recorded.map((r) => (
                  <li key={r.serialNumber} className="px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-sm text-tx-primary">{r.serialNumber}</span>
                      <span className="text-xs text-tx-secondary">
                        {STATE_LABELS[r.state]}
                        {r.stateOn ? ` · ${formatCalendarDate(r.stateOn)}` : ''}
                      </span>
                    </div>
                    {(r.studentName || r.note) && (
                      <p className="mt-1 text-xs text-tx-muted">{[r.studentName, r.note].filter(Boolean).join(' · ')}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
};
