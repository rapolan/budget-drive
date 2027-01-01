import React from 'react';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { formatMoney } from '@/utils/moneyFormat';
import { getPaymentMethodLabel } from '@/utils/paymentMethods';
import { count } from '@/utils/paymentWords';
import type { PaymentPeriodSummary } from '@/types';

interface HowTheyPaidProps {
  /** "This month", "All time", "Dec 1 to Dec 15". */
  period: string;
  summary: PaymentPeriodSummary | undefined;
  failed: boolean;
  onRetry: () => void;
  onClose: () => void;
}

/** What was collected in the chosen period, by method: before refunds, as it always was (docs/ARCHITECTURE.md §136). */
export const HowTheyPaid: React.FC<HowTheyPaidProps> = ({ period, summary, failed, onRetry, onClose }) => {
  const rows = summary?.collectedByMethod ?? [];
  const most = Math.max(...rows.map((r) => r.amount), 1);
  return (
    <GlassWindow title="How they paid" line={period} justShows onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {failed && !summary ? (
        <>
          <WindowProblem>How they paid didn&apos;t load.</WindowProblem>
          <WindowCard><Button variant="secondary" onClick={onRetry}>Try again</Button></WindowCard>
        </>
      ) : !summary ? (
        <WindowCard><p role="status">Loading...</p></WindowCard>
      ) : rows.length === 0 ? (
        <WindowCard><p>No payments in this period.</p></WindowCard>
      ) : (
        <>
          <WindowCard>
            <ul className="space-y-4">
              {rows.map((row) => (
                <li key={row.paymentMethod}>
                  <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-base font-semibold text-tx-primary">{getPaymentMethodLabel(row.paymentMethod)}</span>
                    <span className="tabular-nums"><span className="text-base font-semibold text-tx-primary">{formatMoney(row.amount)}</span>, {count(row.count, 'payment')}</span>
                  </p>
                  <div aria-hidden="true" className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface2">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${(row.amount / most) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </WindowCard>
          <WindowCard>
            <p>Collected {formatMoney(summary.collected.amount)}. {summary.refunded.amount > 0 && `${formatMoney(summary.refunded.amount)} was refunded or voided, which is not taken off here.`}</p>
          </WindowCard>
        </>
      )}
    </GlassWindow>
  );
};
