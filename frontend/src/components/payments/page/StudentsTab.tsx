import React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CircleDollarSign, History, UserRound } from 'lucide-react';
import { paymentsApi } from '@/api';
import { FilterButton, FilterSelect, StatusLabel } from '@/components/common';
import type { StatusTone } from '@/components/common';
import { RowMenu } from '@/components/common/RowMenu';
import { SearchField } from '@/components/common/SearchField';
import { useTenant } from '@/contexts/TenantContext';
import { useDebounce } from '@/hooks/useDebounce';
import type { MoneyStatus, StudentMoneyRow, StudentsShown, StudentsSorted } from '@/types';
import { shortMoney } from '@/utils/moneyFormat';
import { onDay } from '@/utils/paymentWords';
import { lifecycleInfo } from '@/utils/studentLifecycle';
import { NoList, Nothing, Pager, PersonRow } from './listLook';
import type { StudentMoney } from './useStudentMoney';

const SHOWN: readonly (readonly [StudentsShown, string])[] = [['all', 'All'], ['owes', 'Owes'], ['ahead', 'Paid ahead']];
const STATUSES: readonly (readonly [MoneyStatus | '', string])[] = [['', 'Every status'], ['paid', 'Paid in full'], ['partial', 'Partly paid'], ['unpaid', 'Unpaid']];
const SORTED: readonly (readonly [StudentsSorted, string])[] = [['owes_most', 'Owes most first'], ['ahead_most', 'Most ahead first'], ['last_paid', 'Last payment first'], ['name', 'By name']];
const STATUS: Record<MoneyStatus, [string, StatusTone]> = { paid: ['Paid', 'success'], partial: ['Partly paid', 'warning'], unpaid: ['Unpaid', 'danger'], written_off: ['Written off', 'neutral'] };

/** "Owes $295", "$150 ahead", "All paid". Two programs can owe and be ahead at once. */
const standsAt = (row: StudentMoneyRow): string => {
  const parts = [row.owes > 0 && `Owes ${shortMoney(row.owes)}`, row.ahead > 0 && `${shortMoney(row.ahead)} ahead`].filter(Boolean);
  if (parts.length > 0) return parts.join(', ');
  if (row.status === 'written_off') return 'Written off';
  return row.paid > 0 ? 'All paid' : 'Nothing due';
};

export interface StudentsLook { studentSearch: string; status: MoneyStatus | ''; studentPage: number }
interface StudentsTabProps {
  look: StudentsLook;
  onLook: (change: Partial<StudentsLook>) => void;
  show: StudentsShown;
  onShow: (show: StudentsShown) => void;
  sort: StudentsSorted;
  onSort: (sort: StudentsSorted) => void;
  money: StudentMoney;
}

/** Every student with what they owe or paid ahead (docs/ARCHITECTURE.md §136). */
export const StudentsTab: React.FC<StudentsTabProps> = ({ look, onLook, show, onShow, sort, onSort, money }) => {
  const { tenantNow } = useTenant();
  const today = tenantNow?.today ?? '';
  const search = useDebounce(look.studentSearch.trim());
  const asked = { show, search, status: look.status || undefined, sort, page: look.studentPage };
  const { data, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['payments', 'students', asked],
    queryFn: () => paymentsApi.getStudents(asked),
    placeholderData: keepPreviousData,
  });
  const first = (change: () => void) => () => {
    change();
    onLook({ studentPage: 1 });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2.5">
        <div className="lg:max-w-[440px]">
          <SearchField value={look.studentSearch} onChange={(typed) => onLook({ studentSearch: typed, studentPage: 1 })} placeholder="Student or parent" clearName="Clear the search" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex max-w-full flex-wrap gap-2">
            {SHOWN.map(([value, label]) => <FilterButton key={value} label={label} count={data?.counts[value]} isActive={show === value} onClick={first(() => onShow(value))} />)}
          </div>
          <div className="flex min-w-0 flex-wrap gap-2 max-lg:w-full max-lg:[&>*]:max-w-none max-lg:[&>*]:flex-1">
            <FilterSelect label="Status" value={look.status} options={STATUSES} onChange={(status) => onLook({ status, studentPage: 1 })} />
            <FilterSelect label="Order" value={sort} options={SORTED} onChange={(next) => first(() => onSort(next))()} />
          </div>
        </div>
      </div>

      {!data || isError ? (
        <NoList failed={isError} what="The students" onRetry={() => void refetch()} />
      ) : data.data.length === 0 ? (
        <Nothing>{search || look.status ? 'Nobody found. Try another name or status.' : show === 'owes' ? 'Nobody owes anything.' : show === 'ahead' ? 'Nobody paid ahead.' : 'No students yet.'}</Nothing>
      ) : (
        <div className={`space-y-4 ${isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={isPlaceholderData}>
          <ul role="list" aria-label="Students" className="page-card divide-y divide-edge">
            {data.data.map((row) => {
              const last = row.lastPayment ? `Last paid ${shortMoney(row.lastPayment.amount)} ${onDay(row.lastPayment.day, today)}` : 'Nothing paid yet';
              const [word, tone] = STATUS[row.status];
              return (
                <PersonRow
                  key={row.studentId}
                  name={row.studentName}
                  opens={`Payments of ${row.studentName}. ${last}`}
                  onOpen={() => money.history(row.studentId)}
                  under={row.lifecycleStatus === 'active' ? last : `${lifecycleInfo(row.lifecycleStatus).label}. ${last}`}
                  middle={
                    <div className="hidden w-[19rem] shrink-0 items-center gap-3 lg:flex">
                      <span className="flex-1 text-[15px] tabular-nums text-tx-secondary">Paid {shortMoney(row.paid)} of {shortMoney(row.totalDue)}</span>
                      <StatusLabel tone={tone}>{word}</StatusLabel>
                    </div>
                  }
                  amount={<span className={`inline-block ${row.owes > 0 && row.ahead > 0 ? 'max-w-[9rem]' : ''} lg:min-w-[8.5rem]`}>{standsAt(row)}</span>}
                >
                  <RowMenu
                    of={row.studentName}
                    rows={[
                      { key: 'pay', label: 'Take a payment', icon: CircleDollarSign, run: () => money.take(row.studentId) },
                      { key: 'history', label: 'Payment history', icon: History, run: () => money.history(row.studentId) },
                      { key: 'student', label: 'Open student', icon: UserRound, run: () => money.openStudent(row.studentId) },
                    ]}
                  />
                </PersonRow>
              );
            })}
          </ul>
          <Pager {...data.pagination} onPage={(studentPage) => {
            onLook({ studentPage });
            document.querySelector<HTMLElement>('main h1')?.focus();
          }} />
        </div>
      )}
    </div>
  );
};
