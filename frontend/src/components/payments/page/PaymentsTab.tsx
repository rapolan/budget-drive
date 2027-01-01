import React, { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { paymentsApi } from '@/api';
import { FilterSelect } from '@/components/common';
import { Button } from '@/components/common/Button';
import { SearchField } from '@/components/common/SearchField';
import { useTenant } from '@/contexts/TenantContext';
import { useDebounce } from '@/hooks/useDebounce';
import type { PaymentLine } from '@/types';
import { format12Hour, getMonthBoundaries } from '@/utils/timeFormat';
import { formatMoney, signedMoney } from '@/utils/moneyFormat';
import { getPaymentMethodLabel } from '@/utils/paymentMethods';
import type { PaymentPeriod } from '@/utils/paymentPeriod';
import { dayHeading, lineWords } from '@/utils/paymentWords';
import { HowTheyPaid } from './HowTheyPaid';
import { FOCUS, MoneyList, NoList, Nothing, Pager } from './listLook';

const METHODS = ['cash', 'check', 'credit', 'debit', 'stripe_card', 'zelle', 'venmo', 'paypal'] as const;
const CHOICES: readonly (readonly [string, string])[] = [['', 'Every method'], ...METHODS.map((m) => [m, getPaymentMethodLabel(m)] as const)];

const Line: React.FC<{ line: PaymentLine }> = ({ line }) => {
  const back = line.kind !== 'payment';
  const counts = line.amount !== 0;
  const words = lineWords(line);
  const clock = line.time && format12Hour(line.time);
  const cell = 'hidden min-w-0 truncate text-[15px] text-tx-secondary lg:block';
  return (
    <li>
      <Link
        to={`/payments/${line.paymentId}`}
        className={`flex min-h-[64px] items-center gap-3 rounded-[21px] py-2 pl-[18px] pr-4 hover:bg-surface2 lg:grid lg:min-h-[52px] lg:grid-cols-[5.25rem_minmax(0,1.3fr)_minmax(0,1fr)_9.5rem_minmax(0,8rem)_6.5rem_1.25rem] ${FOCUS}`}
      >
        <span className={cell}>{clock}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold leading-6 text-tx-primary [overflow-wrap:anywhere]">{line.studentName}</span>
          <span className="block text-sm leading-5 text-tx-secondary lg:hidden">
            <span className={back ? 'text-status-danger-text' : ''}>{words}</span>{clock && `, ${clock}`}
          </span>
        </span>
        <span className={`hidden min-w-0 text-[15px] lg:block ${back ? 'text-status-danger-text' : 'text-tx-primary'}`}>{words}</span>
        <span className={cell}>{line.receiptNumber}</span>
        <span className={cell} title={line.byName ?? undefined}>{line.byName}</span>
        <span className={`shrink-0 text-right text-base font-semibold tabular-nums ${counts ? 'text-tx-primary' : 'text-tx-muted'}`}>{signedMoney(line.shownAmount)}</span>
        <ChevronRight className="h-5 w-5 shrink-0 text-tx-secondary" aria-hidden="true" />
      </Link>
    </li>
  );
};

export interface PaymentsLook { search: string; method: string; page: number }
interface PaymentsTabProps {
  look: PaymentsLook;
  onLook: (change: Partial<PaymentsLook>) => void;
  period: PaymentPeriod | null;
  /** In words, for "How they paid". */
  periodName: string;
  isThisMonth: boolean;
  /** Owner and admin. */
  seesInstructors: boolean;
  /** On a phone beside the search; on a laptop it is in the page's header. */
  periodChoice?: React.ReactNode;
  exportButton?: React.ReactNode;
}

/** Payments, refunds and voids by day, newest first (docs/ARCHITECTURE.md §136). */
export const PaymentsTab: React.FC<PaymentsTabProps> = ({ look, onLook, period, periodName, isThisMonth, seesInstructors, periodChoice, exportButton }) => {
  const navigate = useNavigate();
  const { tenantNow } = useTenant();
  const today = tenantNow?.today ?? '';
  const [howOpen, setHowOpen] = useState(false);
  const search = useDebounce(look.search.trim());
  const ready = period !== null && period.kind !== 'none';

  const asked = { period: period!, search, method: look.method, page: look.page };
  const lines = useQuery({
    queryKey: ['payments', 'lines', asked],
    queryFn: () => paymentsApi.getLines(asked),
    enabled: ready,
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({
    queryKey: ['payments', 'period-summary', ...(period?.kind === 'dates' ? [period.start, period.end] : ['all-time'])],
    queryFn: () => (period?.kind === 'dates' ? paymentsApi.getPeriodSummary(period.start, period.end) : paymentsApi.getAllTimeSummary()),
    enabled: ready,
  });
  const lastMonth = tenantNow && getMonthBoundaries(tenantNow.today, -1);
  const before = useQuery({
    queryKey: ['payments', 'period-summary', lastMonth?.start, lastMonth?.end],
    queryFn: () => paymentsApi.getPeriodSummary(lastMonth!.start, lastMonth!.end),
    enabled: Boolean(lastMonth) && isThisMonth,
  });

  const money = summary.data?.data;
  const net = before.data?.data?.net;
  const more = money && net !== undefined ? money.net - net : null;
  const days: PaymentLine[][] = [];
  for (const line of lines.data?.data ?? []) {
    if (days[days.length - 1]?.[0].day === line.day) days[days.length - 1].push(line);
    else days.push([line]);
  }
  const narrowed = Boolean(search || look.method);

  return (
    <div className="space-y-5">
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="min-w-[9.5rem] flex-1 lg:max-w-[340px]">
            <SearchField value={look.search} onChange={(typed) => onLook({ search: typed, page: 1 })} placeholder="Name or receipt" clearName="Clear the search" />
          </div>
          {periodChoice}
          <FilterSelect label="Method" value={look.method} options={CHOICES} onChange={(method) => onLook({ method, page: 1 })} className="hidden lg:block" />
          <div className="flex flex-wrap gap-2 max-lg:w-full max-lg:[&>*]:flex-1">
            <Button variant="soft" className="whitespace-nowrap lg:!border lg:!border-edge-strong lg:!bg-surface lg:!text-tx-primary" onClick={() => setHowOpen(true)} disabled={!ready}>How they paid</Button>
            {seesInstructors && <Button variant="soft" className="whitespace-nowrap lg:!border lg:!border-edge-strong lg:!bg-surface lg:!text-tx-primary" onClick={() => navigate('/payments/by-instructor')}>By instructor</Button>}
            {exportButton}
          </div>
        </div>
        {money && (
          <p className="px-0.5 text-sm text-tx-secondary">
            {periodName}: {formatMoney(money.collected.amount)} collected, {formatMoney(money.refunded.amount)} refunded or voided, {formatMoney(money.net)} kept.
            {isThisMonth && more !== null && net !== undefined && ` Last month ${formatMoney(net)}, so ${more === 0 ? 'the same' : `${formatMoney(Math.abs(more))} ${more > 0 ? 'more' : 'less'} now`}.`}
          </p>
        )}
      </div>

      {period?.kind === 'none' ? (
        <div role="status"><Nothing>{period.message}</Nothing></div>
      ) : !lines.data || lines.isError ? (
        <NoList failed={lines.isError} what="The payments" onRetry={() => void lines.refetch()} />
      ) : days.length === 0 ? (
        <Nothing>{narrowed ? 'No payment found. Try another name, receipt, method or period.' : 'No payments in this period.'}</Nothing>
      ) : (
        <div className={`space-y-5 ${lines.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={lines.isPlaceholderData}>
          {days.map((ofDay) => (
            <MoneyList key={ofDay[0].day} title={dayHeading(ofDay[0].day, today)} sum={`${signedMoney(ofDay[0].dayTotal)}${narrowed ? ' found' : ''}`}>
              {ofDay.map((line) => <Line key={line.id} line={line} />)}
            </MoneyList>
          ))}
          <Pager {...lines.data.pagination} onPage={(page) => {
            onLook({ page });
            document.querySelector<HTMLElement>('main h1')?.focus();
          }} />
        </div>
      )}
      {howOpen && <HowTheyPaid period={periodName} summary={money} failed={summary.isError} onRetry={() => void summary.refetch()} onClose={() => setHowOpen(false)} />}
    </div>
  );
};
