import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, CircleDollarSign, Wallet } from 'lucide-react';
import { paymentsApi } from '@/api';
import { NumberCards } from '@/components/common/NumberCards';
import { LoadError } from '@/components/home/ListCard';
import { useTenant } from '@/contexts/TenantContext';
import { shortMoney } from '@/utils/moneyFormat';
import { count } from '@/utils/paymentWords';

/**
 * Today, This month and Paid ahead (docs/ARCHITECTURE.md §136): the period
 * summary's own "net" and "paid, not yet scheduled". An amount stands there only
 * when the server gave it: until then a gray bar, and after a failure a dash.
 */
export const PaymentNumbers: React.FC = () => {
  const { tenantNow } = useTenant();
  const summaryOf = (start = '', end = '') => ({
    queryKey: ['payments', 'period-summary', start, end],
    queryFn: () => paymentsApi.getPeriodSummary(start, end),
    enabled: Boolean(start && end),
  });
  const today = useQuery(summaryOf(tenantNow?.today, tenantNow?.today));
  const month = useQuery(summaryOf(tenantNow?.monthBoundaries.start, tenantNow?.monthBoundaries.end));
  const students = useQuery({ queryKey: ['payments', 'students', 'counts'], queryFn: () => paymentsApi.getStudents({ limit: 1 }) });
  const state = (query: { data?: unknown; isError: boolean }) => (query.data ? 'ready' : query.isError ? 'failed' : 'loading') as 'ready' | 'failed' | 'loading';

  const day = today.data?.data;
  const now = month.data?.data;
  const ahead = students.data?.counts.ahead;
  const refunded = (amount: number) => (amount > 0 ? `${shortMoney(amount)} refunded or voided` : undefined);
  const payments = day && count(day.collected.count, 'payment');
  const people = ahead === undefined ? undefined : count(ahead, 'student');
  const failed = [today, month, students].filter((query) => state(query) === 'failed');

  return (
    <div className="space-y-2">
      <NumberCards
        label="Payments in numbers"
        state="loading"
        cards={[
          {
            icon: CircleDollarSign, tone: 'success', label: 'Today', state: state(today),
            value: day && shortMoney(day.net), extra: day && (refunded(day.refunded.amount) ?? payments), shortExtra: '',
            sentence: day && `Today: ${shortMoney(day.net)}, ${payments}${day.refunded.amount > 0 ? `, ${refunded(day.refunded.amount)}` : ''}`,
          },
          {
            icon: CalendarDays, tone: 'accent', label: 'This month', state: state(month),
            value: now && shortMoney(now.net), extra: now && refunded(now.refunded.amount), shortExtra: '',
            sentence: now && `This month: ${shortMoney(now.net)}${now.refunded.amount > 0 ? `, ${refunded(now.refunded.amount)}` : ''}`,
          },
          {
            icon: Wallet, tone: 'violet', label: 'Paid ahead', state: state(month),
            value: now && shortMoney(now.paidNotYetScheduled), extra: people, shortExtra: '',
            sentence: now && `Paid ahead: ${shortMoney(now.paidNotYetScheduled)}${people ? `, ${people}` : ''}`,
          },
        ]}
      />
      {failed.length > 0 && <LoadError what="Some of the numbers" onRetry={() => failed.forEach((query) => void query.refetch())} />}
    </div>
  );
};
