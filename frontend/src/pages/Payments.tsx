import React, { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { paymentsApi } from '@/api';
import { FilterSelect, PageHeader, Tabs, ToastContainer, tabPanel } from '@/components/common';
import type { DateRangeValue } from '@/components/common';
import { Button } from '@/components/common/Button';
import { OwedTab } from '@/components/payments/page/OwedTab';
import { PaymentNumbers } from '@/components/payments/page/PaymentNumbers';
import { PaymentsTab, type PaymentsLook } from '@/components/payments/page/PaymentsTab';
import { PeriodDates } from '@/components/payments/page/PeriodDates';
import { PERIODS, rangeOf } from '@/components/payments/page/period';
import { StudentsTab, type StudentsLook } from '@/components/payments/page/StudentsTab';
import { useStudentMoney } from '@/components/payments/page/useStudentMoney';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useSamePlace } from '@/hooks/useSamePlace';
import { useSessionState } from '@/hooks/useSessionState';
import { useToast } from '@/hooks/useToast';
import type { StudentsShown, StudentsSorted } from '@/types';
import { logProblem } from '@/utils/logProblem';
import { resolvePaymentPeriod } from '@/utils/paymentPeriod';
import { shortDay } from '@/utils/paymentWords';

const TABS = [{ value: 'payments', label: 'Payments' }, { value: 'students', label: 'Students' }, { value: 'owed', label: 'Owed' }] as const;
type Tab = (typeof TABS)[number]['value'];
const isTab = (value: string | null): value is Tab => TABS.some((tab) => tab.value === value);

/** What is there again on the way back from a payment or a student (§111): in memory only. */
interface Kept extends PaymentsLook, StudentsLook { range: DateRangeValue | null }
const FRESH: Kept = { search: '', method: '', page: 1, studentSearch: '', status: '', studentPage: 1, range: null };

const isShown = (v: string): v is StudentsShown => ['all', 'owes', 'ahead'].includes(v);
const isSorted = (v: string): v is StudentsSorted => ['owes_most', 'ahead_most', 'last_paid', 'name'].includes(v);

/** Payments (docs/ARCHITECTURE.md §136): what came in by day, what each student owes or paid ahead, and who still owes. */
export const PaymentsPage: React.FC = () => {
  const pageRef = useRef<HTMLDivElement>(null);
  const [kept, setKept] = useSamePlace<Kept>(pageRef, FRESH);
  const keep = (change: Partial<Kept>) => setKept((now) => ({ ...now, ...change }));
  const [show, setShow] = useSessionState<StudentsShown>('payments-students-shown', 'all', isShown);
  const [sort, setSort] = useSessionState<StudentsSorted>('payments-students-order', 'owes_most', isSorted);
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: Tab = isTab(asked) ? asked : 'payments';

  const { tenantNow } = useTenant();
  const { user } = useAuth();
  const manages = user?.role === 'owner' || user?.role === 'admin';
  const wide = useMediaQuery('(min-width: 1024px)');
  const money = useStudentMoney();
  const { toasts, error: toastError, removeToast } = useToast();
  const [exporting, setExporting] = useState(false);

  // "This month" until another one is chosen; nothing while the school's own days aren't known yet.
  const range = kept.range ?? (tenantNow ? rangeOf('this_month', tenantNow) : null);
  const period = range && resolvePaymentPeriod(range);
  const canExport = period !== null && period.kind !== 'none';
  const periodName = !range ? '' : range.preset !== 'custom' ? PERIODS.find(([preset]) => preset === range.preset)![1]
    : period?.kind === 'dates' && tenantNow ? `${shortDay(period.start, tenantNow.today)} to ${shortDay(period.end, tenantNow.today)}` : 'Chosen dates';

  const exportCsv = async () => {
    if (!period || period.kind === 'none') return;
    setExporting(true);
    try {
      const csv = period.kind === 'all' ? await paymentsApi.exportAllTimeCsv() : await paymentsApi.exportCsv(period.start, period.end);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = period.kind === 'all' ? 'payments-all-time.csv' : `payments-${period.start}-to-${period.end}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      logProblem('Failed to export payments:', err);
      toastError('Could not export payments', 'Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const tabs = (
    <Tabs
      name="payments"
      aria-label="Payments"
      items={TABS}
      activeValue={tab}
      onChange={(next) => setParams(next === 'payments' ? {} : { tab: next }, { replace: true })}
    />
  );
  const periodChoice = range && tenantNow && (
    <FilterSelect
      label="Period"
      value={range.preset}
      options={PERIODS}
      onChange={(preset) => keep({ range: rangeOf(preset, tenantNow, range), page: 1 })}
      className="shrink-0"
    />
  );
  const exportButton = (
    <Button variant={wide ? 'secondary' : 'soft'} className={wide ? '!text-tx-primary' : ''} onClick={() => void exportCsv()} disabled={!canExport} loading={exporting} title="Export the payments of the chosen period as CSV">
      Export
    </Button>
  );
  const dates = range?.preset === 'custom' && <PeriodDates range={range} onChange={(next) => keep({ range: next, page: 1 })} />;

  return (
    <div ref={pageRef}>
      <div className="space-y-4">
        <PageHeader
          title="Payments"
          tools={wide && tabs}
          actions={wide && <>{tab === 'payments' && <>{periodChoice}{exportButton}</>}<Button onClick={() => money.take(null)}>Take a payment</Button></>}
        />
        {wide && tab === 'payments' && dates}
        <PaymentNumbers />
        {!wide && (
          <div className="flex items-center justify-between gap-3">
            {tabs}
            <Button aria-label="Take a payment" title="Take a payment" className="!h-[46px] !w-[46px] shrink-0 !px-0" onClick={() => money.take(null)}>
              <Plus className="h-5 w-5" aria-hidden="true" />
            </Button>
          </div>
        )}
        <div {...tabPanel('payments', tab)}>
          {tab === 'payments' && (
            <>
              {!wide && dates && <div className="mb-2.5">{dates}</div>}
              <PaymentsTab
                look={kept}
                onLook={keep}
                period={period}
                periodName={periodName}
                isThisMonth={range?.preset === 'this_month'}
                seesInstructors={manages}
                periodChoice={!wide && periodChoice}
                exportButton={!wide && exportButton}
              />
            </>
          )}
          {tab === 'students' && <StudentsTab look={kept} onLook={keep} show={show} onShow={setShow} sort={sort} onSort={setSort} money={money} />}
          {tab === 'owed' && <OwedTab money={money} manages={manages} />}
        </div>
      </div>
      {money.windows}
      <ToastContainer toasts={toasts} onClose={removeToast} />
    </div>
  );
};
