import React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { paymentsApi } from '@/api';
import { FilterSelect, PageHeader } from '@/components/common';
import { Button } from '@/components/common/Button';
import { RoundBack } from '@/components/common/RoundBack';
import { NoList, Nothing } from '@/components/payments/page/listLook';
import { PeriodDates } from '@/components/payments/page/PeriodDates';
import { useTenant } from '@/contexts/TenantContext';
import { shortMoney } from '@/utils/moneyFormat';
import { resolvePaymentPeriod, type PaymentPeriod } from '@/utils/paymentPeriod';
import { count } from '@/utils/paymentWords';
import { getMonthBoundaries, parseLocalDate } from '@/utils/timeFormat';

type Shown = 'month' | 'all' | 'custom';
const SHOWN: readonly (readonly [Shown, string])[] = [['month', 'One month'], ['all', 'All time'], ['custom', 'Choose dates']];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const hoursOf = (hours: number) => hours.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** /payments/by-instructor (docs/ARCHITECTURE.md §136), owner and admin: what each instructor's lessons cost, never what they are paid (§72). */
export const ByInstructorPage: React.FC = () => {
  const { tenantNow } = useTenant();
  const [params, setParams] = useSearchParams();
  const thisMonth = tenantNow?.today.slice(0, 7) ?? '';
  const asked = params.get('month') ?? '';
  const month = MONTH.test(asked) && asked <= thisMonth ? asked : thisMonth;
  const shown: Shown = params.get('show') === 'all' ? 'all' : params.get('show') === 'dates' ? 'custom' : 'month';
  const range = { start: params.get('start') ?? '', end: params.get('end') ?? '', preset: 'custom' as const };
  const go = (next: Record<string, string>) => setParams(next, { replace: true });

  const period: PaymentPeriod | null = shown === 'all' ? { kind: 'all' } : shown === 'custom' ? resolvePaymentPeriod(range) : month ? { kind: 'dates', ...getMonthBoundaries(`${month}-01`, 0) } : null;
  const { data: rows, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['payments', 'by-instructor', period],
    queryFn: () => paymentsApi.getByInstructor(period!),
    enabled: period !== null && period.kind !== 'none',
    placeholderData: keepPreviousData,
  });
  const turn = (by: -1 | 1) => go({ month: getMonthBoundaries(`${month}-01`, by).start.slice(0, 7) });
  const sum = (of: 'lessons' | 'hours' | 'lessonValue') => Math.round((rows ?? []).reduce((all, row) => all + row[of], 0) * 100) / 100;
  const all = [...(rows ?? []), { instructorId: 'together', instructorName: 'Together', lessons: sum('lessons'), hours: sum('hours'), lessonValue: sum('lessonValue') }];
  const arrow = '!w-11 shrink-0 !px-0 !text-tx-primary';
  const number = 'hidden px-4 py-3.5 text-right text-base tabular-nums text-tx-primary sm:table-cell';

  return (
    <div className="max-w-[56rem] space-y-4">
      <PageHeader title="By instructor" back={<RoundBack otherwise="/payments" />} />
      <div className="flex flex-wrap items-center gap-3">
        {shown === 'month' && month && (
          <div className="flex items-center gap-3">
            <Button variant="secondary" aria-label="Previous month" className={arrow} onClick={() => turn(-1)}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></Button>
            <p aria-live="polite" className="text-lg font-semibold text-tx-primary">{parseLocalDate(`${month}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
            <Button variant="secondary" aria-label="Next month" className={arrow} disabled={month >= thisMonth} onClick={() => turn(1)}><ChevronRight className="h-5 w-5" aria-hidden="true" /></Button>
          </div>
        )}
        <FilterSelect label="Which lessons" value={shown} options={SHOWN} onChange={(next) => go(next === 'all' ? { show: 'all' } : next === 'custom' ? { show: 'dates' } : {})} />
      </div>
      {shown === 'custom' && <PeriodDates range={range} onChange={({ start, end }) => go({ show: 'dates', ...(start && { start }), ...(end && { end }) })} />}

      {period?.kind === 'none' ? <div role="status"><Nothing>{period.message}</Nothing></div>
        : !rows || isError ? <NoList failed={isError} what="The lessons" onRetry={() => void refetch()} />
        : rows.length === 0 ? <Nothing>No instructors yet.</Nothing> : (
          <div className={`page-card overflow-hidden ${isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={isPlaceholderData}>
            <table className="w-full">
              <thead className="max-sm:sr-only">
                <tr className="text-sm text-tx-secondary">
                  <th scope="col" className="px-6 py-3 text-left font-normal">Instructor</th>
                  <th scope="col" className="px-4 py-3 text-right font-normal">Lessons</th>
                  <th scope="col" className="px-4 py-3 text-right font-normal">Hours</th>
                  <th scope="col" className="px-6 py-3 text-right font-semibold">Lesson value</th>
                </tr>
              </thead>
              <tbody>
                {all.map((row) => {
                  const last = row.instructorId === 'together';
                  return (
                    <tr key={row.instructorId} className={last ? 'border-t border-edge-strong bg-surface2 font-semibold' : 'border-t border-edge'}>
                      <th scope="row" className="px-[18px] py-3 text-left sm:px-6">
                        <span className="block text-base font-semibold text-tx-primary [overflow-wrap:anywhere]">{row.instructorName}</span>
                        <span className="block text-sm font-normal text-tx-secondary sm:hidden">{count(row.lessons, 'lesson')}, {hoursOf(row.hours)} {row.hours === 1 ? 'hour' : 'hours'}</span>
                      </th>
                      <td className={number}>{row.lessons.toLocaleString('en-US')}</td>
                      <td className={number}>{hoursOf(row.hours)}</td>
                      <td className="whitespace-nowrap px-[18px] py-3 text-right align-top text-base font-semibold tabular-nums text-tx-primary sm:px-6 sm:align-middle">{shortMoney(row.lessonValue)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      <p className="px-1 text-sm text-tx-secondary">Lesson value is the price of lessons taught. It is not the money received, and not what instructors are paid.</p>
    </div>
  );
};
