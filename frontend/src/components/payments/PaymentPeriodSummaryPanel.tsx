import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { DollarSign, Undo2, TrendingUp, CreditCard, Wallet } from 'lucide-react';
import { paymentsApi } from '@/api';
import { Button, DateRangeFilter } from '@/components/common';
import type { DateRangeValue } from '@/components/common';
import { useTenant } from '@/contexts/TenantContext';
import { formatMoney } from '@/utils/moneyFormat';
import { resolvePaymentPeriod } from '@/utils/paymentPeriod';

interface PaymentPeriodSummaryPanelProps {
  // null until the school's own dates are known (see Payments.tsx).
  range: DateRangeValue | null;
  onRangeChange: (range: DateRangeValue) => void;
}

const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  credit: 'Card',
  debit: 'Card (debit)',
  stripe_card: 'Card (Stripe)',
  check: 'Check',
  paypal: 'PayPal',
  venmo: 'Venmo',
  zelle: 'Zelle',
  bsv: 'BSV',
  mnee: 'MNEE',
};

/**
 * Period summary - chips (All Time/Today/This Week/This Month/Custom, reusing the
 * existing DateRangeFilter, which is already tenant-timezone-aware - never
 * the browser clock) plus Collected/Refunded/Net/Outstanding/Paid-not-yet-
 * scheduled cards and a "Collected by method" bar breakdown for the
 * selected period.
 *
 * The figures always match the selected chip (fix/payments-all-time,
 * docs/ARCHITECTURE.md section 98): All Time asks the server for no date
 * limits, and a Custom range with a missing date (or an end before its
 * start) asks for nothing and says so - no other period is ever put in its
 * place. A failed request shows an error with Retry, never $0.00. Payments.tsx
 * owns `range`, because the CSV export covers the same period.
 */
export const PaymentPeriodSummaryPanel: React.FC<PaymentPeriodSummaryPanelProps> = ({
  range,
  onRangeChange,
}) => {
  const { tenantNow } = useTenant();

  const period = range && resolvePaymentPeriod(range);

  // Dated keys are ['payments', 'period-summary', start, end], shared with
  // the page's own month card; 'all-time' can never equal one of those.
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey:
      period?.kind === 'dates'
        ? ['payments', 'period-summary', period.start, period.end]
        : ['payments', 'period-summary', period?.kind === 'all' ? 'all-time' : 'none'],
    queryFn: () =>
      period?.kind === 'dates'
        ? paymentsApi.getPeriodSummary(period.start, period.end)
        : paymentsApi.getAllTimeSummary(),
    enabled: period?.kind === 'dates' || period?.kind === 'all',
  });

  // An amount is only ever shown from an answer the server gave; until then
  // it is a dash.
  const summary = data?.data;
  const money = (amount: number | undefined) => (amount === undefined ? '—' : formatMoney(amount));

  return (
    <div className="space-y-4">
      {tenantNow && range && (
        <DateRangeFilter
          value={range}
          onChange={onRangeChange}
          tenantToday={tenantNow.today}
          tenantWeekStart={tenantNow.weekStart}
          tenantWeekEnd={tenantNow.weekEnd}
          tenantMonthStart={tenantNow.monthBoundaries.start}
          tenantMonthEnd={tenantNow.monthBoundaries.end}
        />
      )}

      {period?.kind === 'none' ? (
        <div role="status" className="bg-surface rounded-xl shadow-sm border border-edge p-4 text-sm text-tx-secondary">
          {period.message}
        </div>
      ) : isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 bg-status-danger-bg rounded-xl border border-status-danger-border p-4 text-sm text-status-danger-text"
        >
          <span>Could not load the payment totals.</span>
          <Button variant="secondary" size="sm" loading={isFetching} onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-surface rounded-xl shadow-sm border border-edge p-4">
              <div className="p-2 bg-status-success-bg rounded-lg w-fit">
                <DollarSign className="h-5 w-5 text-status-success-text" />
              </div>
              <div className="mt-3">
                <p className="text-2xl font-bold text-status-success-text">
                  {money(summary?.collected.amount)}
                </p>
                <p className="text-sm text-tx-muted">
                  Collected {summary && `(${summary.collected.count})`}
                </p>
              </div>
            </div>

            <div className="bg-surface rounded-xl shadow-sm border border-edge p-4">
              <div className="p-2 bg-status-warning-bg rounded-lg w-fit">
                <Undo2 className="h-5 w-5 text-status-warning-text" />
              </div>
              <div className="mt-3">
                <p className="text-2xl font-bold text-status-warning-text">
                  {money(summary?.refunded.amount)}
                </p>
                <p className="text-sm text-tx-muted">
                  Refunded {summary && `(${summary.refunded.count})`}
                </p>
              </div>
            </div>

            <div className="bg-surface rounded-xl shadow-sm border border-edge p-4">
              <div className="p-2 bg-status-info-bg rounded-lg w-fit">
                <TrendingUp className="h-5 w-5 text-primary" />
              </div>
              <div className="mt-3">
                <p className="text-2xl font-bold text-tx-primary">
                  {money(summary?.net)}
                </p>
                <p className="text-sm text-tx-muted">Net</p>
              </div>
            </div>

            <div className="bg-surface rounded-xl shadow-sm border border-edge p-4">
              <div className="p-2 bg-status-danger-bg rounded-lg w-fit">
                <CreditCard className="h-5 w-5 text-status-danger-text" />
              </div>
              <div className="mt-3">
                <p className="text-2xl font-bold text-status-danger-text">
                  {money(summary?.outstanding)}
                </p>
                <p className="text-sm text-tx-muted">Outstanding</p>
              </div>
            </div>

            <div className="bg-surface rounded-xl shadow-sm border border-edge p-4">
              <div className="p-2 bg-status-info-bg rounded-lg w-fit">
                <Wallet className="h-5 w-5 text-primary" />
              </div>
              <div className="mt-3">
                <p className="text-2xl font-bold text-tx-primary">
                  {money(summary?.paidNotYetScheduled)}
                </p>
                <p className="text-sm text-tx-muted">Paid, Not Yet Scheduled</p>
              </div>
            </div>
          </div>

          {/* Collected by method - simple proportional bars, period-scoped. */}
          {summary && summary.collectedByMethod.length > 0 && (
            <div className="bg-surface rounded-xl shadow-sm border border-edge p-4">
              <h3 className="text-sm font-semibold text-tx-primary mb-3">Collected by Method</h3>
              <div className="space-y-2">
                {summary.collectedByMethod.map((row) => {
                  const maxAmount = Math.max(...summary.collectedByMethod.map((r) => r.amount), 1);
                  const widthPercent = (row.amount / maxAmount) * 100;
                  return (
                    <div key={row.paymentMethod} className="flex items-center gap-3 text-sm">
                      <span className="w-28 flex-shrink-0 text-tx-secondary truncate">
                        {METHOD_LABELS[row.paymentMethod] || row.paymentMethod}
                      </span>
                      <div className="flex-1 h-5 bg-surface2 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-primary rounded-full transition-all"
                          style={{ width: `${widthPercent}%` }}
                        />
                      </div>
                      <span className="w-28 flex-shrink-0 text-right font-medium text-tx-primary">
                        {formatMoney(row.amount)} ({row.count})
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
