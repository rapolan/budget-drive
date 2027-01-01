import React, { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, CircleDollarSign, History, LogOut, MinusCircle, Undo2, UserRound } from 'lucide-react';
import { paymentsApi } from '@/api';
import { StatusLabel } from '@/components/common';
import type { StatusTone } from '@/components/common';
import { Button } from '@/components/common/Button';
import type { MenuRow } from '@/components/common/DotsMenu';
import { RowMenu } from '@/components/common/RowMenu';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { WaiveFeeDialog } from '@/components/fees/WaiveFeeDialog';
import { DropStudentDialog } from '@/components/students/DropStudentDialog';
import { WriteOffDialog } from '@/components/students/WriteOffDialog';
import { useTenant } from '@/contexts/TenantContext';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import type { UnpaidFeeRow, WhoOwesYouRow } from '@/types';
import { getCloseOutReasonLabel } from '@/utils/closeOutReasons';
import { feeLine, feeOwner } from '@/utils/feeFlagLabels';
import { shortMoney } from '@/utils/moneyFormat';
import { count, onDay, shortDay } from '@/utils/paymentWords';
import { lifecycleInfo } from '@/utils/studentLifecycle';
import { RefundCreditDialog } from '../RefundCreditDialog';
import { MoneyList, NoList, Nothing, PersonRow, useShowMore } from './listLook';
import type { StudentMoney } from './useStudentMoney';

const AGES: Record<WhoOwesYouRow['ageBucket'], [string, StatusTone]> = { '0-30': ['0 to 30 days', 'info'], '31-60': ['31 to 60 days', 'warning'], '61+': ['61 days or more', 'danger'] };
const ON_YELLOW = '!bg-status-warning-border !text-status-warning-text';
const together = (amounts: number[]) => Math.round(amounts.reduce((sum, n) => sum + n, 0) * 100) / 100;
const people = (rows: { studentId: string }[]) => count(new Set(rows.map((r) => r.studentId)).size, 'student');

/** The school's fees and the instructors' stand apart: an instructor's fee is never the school's money (§72). */
const feeSums = (fees: Pick<UnpaidFeeRow, 'payee' | 'amount'>[]): string => {
  const of = (payee: UnpaidFeeRow['payee']) => fees.filter((fee) => fee.payee === payee).map((fee) => fee.amount);
  const school = of('school');
  const instructors = of('instructor');
  return [
    fees.length.toLocaleString('en-US'),
    school.length > 0 && `${shortMoney(together(school))} for the school`,
    instructors.length > 0 && `${shortMoney(together(instructors))} for instructors`,
  ].filter(Boolean).join(', ');
};

interface OwedTabProps {
  money: StudentMoney;
  /** Owner and admin: drop, write off, refund, waive. The server checks each again. */
  manages: boolean;
}

/** Who owes the school, which fees are unpaid, and whom the school owes (docs/ARCHITECTURE.md §136). */
export const OwedTab: React.FC<OwedTabProps> = ({ money, manages }) => {
  const { tenantNow } = useTenant();
  const today = tenantNow?.today ?? '';
  const wide = useMediaQuery('(min-width: 1024px)');
  const top = useRef<HTMLDivElement>(null);
  const [dropping, setDropping] = useState<{ id: string; fullName: string } | null>(null);
  const [writingOff, setWritingOff] = useState<{ id: string; fullName: string; owed: number } | null>(null);
  const [refunding, setRefunding] = useState<{ id: string; fullName: string } | null>(null);
  const [marking, setMarking] = useState<UnpaidFeeRow | null>(null);
  const [waiving, setWaiving] = useState<UnpaidFeeRow | null>(null);

  const taught = useQuery({ queryKey: ['payments', 'who-owes-you'], queryFn: () => paymentsApi.getWhoOwesYou() });
  const fees = useQuery({ queryKey: ['payments', 'unpaid-fees'], queryFn: () => paymentsApi.getUnpaidFees() });
  const waiting = useQuery({ queryKey: ['payments', 'not-started'], queryFn: () => paymentsApi.getNotStarted() });
  const credits = useQuery({ queryKey: ['payments', 'credits-to-refund'], queryFn: () => paymentsApi.getCreditsToRefund() });

  const about = (studentId: string): MenuRow[] => [
    { key: 'history', label: 'Payment history', icon: History, run: () => money.history(studentId) },
    { key: 'student', label: 'Open student', icon: UserRound, run: () => money.openStudent(studentId) },
  ];
  const take = (studentId: string): MenuRow => ({ key: 'pay', label: 'Take a payment', icon: CircleDollarSign, run: () => money.take(studentId) });
  const opens = (name: string) => `Payments of ${name}`;

  const owed = taught.data?.data ?? [];
  const more = { taught: useShowMore(owed), waiting: useShowMore(waiting.data ?? []), fees: useShowMore(fees.data ?? []), credits: useShowMore(credits.data?.data ?? []) };

  const hadALesson = !taught.data || taught.isError ? (
    <NoList failed={taught.isError} what="Had a lesson" onRetry={() => void taught.refetch()} />
  ) : owed.length === 0 ? null : (
    <MoneyList title="Had a lesson" tone="warning" sum={`${people(owed)}, ${shortMoney(together(owed.map((r) => r.amountOwed)))}`}>
      {more.taught.shown.map((row) => {
        const [age, tone] = AGES[row.ageBucket];
        return (
          <PersonRow
            key={row.enrollmentId}
            name={row.studentName}
            opens={opens(row.studentName)}
            onOpen={() => money.history(row.studentId)}
            underTone="text-status-warning-text"
            under={
              <>
                {row.closeOutReasonCode ? `Dropped (${getCloseOutReasonLabel(row.closeOutReasonCode)})` : `Lesson on ${shortDay(row.oldestUnpaidLessonDate, today)}`}
                {row.lastPaymentDate ? `, last paid ${shortMoney(row.lastPaymentAmount ?? 0)} ${onDay(row.lastPaymentDate, today)}` : ', nothing paid yet'}
                <span className="mt-1 block">
                  {row.paymentArrangement
                    ? <StatusLabel tone="warning" title={row.paymentArrangement.note ?? undefined}>Payment arrangement</StatusLabel>
                    : <StatusLabel tone={tone}>{age}</StatusLabel>}
                </span>
              </>
            }
            amount={shortMoney(row.amountOwed)}
          >
            <Button variant="soft" className={ON_YELLOW} aria-label={`Take a payment from ${row.studentName}`} onClick={() => money.take(row.studentId)}>Pay</Button>
            <RowMenu
              of={row.studentName}
              rows={[
                take(row.studentId),
                ...about(row.studentId),
                ...(manages && row.writeOffAvailable ? [{ key: 'write-off', label: 'Write off', icon: MinusCircle, run: () => setWritingOff({ id: row.studentId, fullName: row.studentName, owed: row.studentAmountOwed ?? row.amountOwed }) }] : []),
                ...(manages && row.closeOutAvailable ? [{ key: 'drop', label: 'Drop student', icon: LogOut, danger: true, run: () => setDropping({ id: row.studentId, fullName: row.studentName }) }] : []),
              ]}
            />
          </PersonRow>
        );
      })}
      {more.taught.more}
    </MoneyList>
  );

  const unpaidFees = !fees.data || fees.isError ? (
    <NoList failed={fees.isError} what="Unpaid fees" onRetry={() => void fees.refetch()} />
  ) : fees.data.length === 0 ? null : (
    <MoneyList title="Unpaid fees" sum={feeSums(fees.data)}>
      {more.fees.shown.map((fee) => (
        <PersonRow
          key={fee.id}
          name={fee.studentName}
          opens={opens(fee.studentName)}
          onOpen={() => money.history(fee.studentId)}
          under={<>{feeLine(fee)}, <span className="whitespace-nowrap">for {feeOwner(fee) ?? 'the school'}</span>{fee.studentArchived && '. Archived'}</>}
          amount={shortMoney(fee.amount)}
        >
          <Button variant="soft" className="whitespace-nowrap" aria-label={`Mark the fee of ${fee.studentName} paid`} onClick={() => setMarking(fee)}>Mark paid</Button>
          <RowMenu
            of={fee.studentName}
            rows={[
              ...about(fee.studentId),
              // Staff can only ask, and not for an instructor's fee (§73).
              ...(manages || fee.payee === 'school' ? [{ key: 'waive', label: manages ? 'Waive' : 'Ask to waive', icon: Ban, danger: manages, run: () => setWaiving(fee) }] : []),
            ]}
          />
        </PersonRow>
      ))}
      {more.fees.more}
    </MoneyList>
  );

  const notStarted = !waiting.data || waiting.isError ? (
    <NoList failed={waiting.isError} what="Not started yet" onRetry={() => void waiting.refetch()} />
  ) : waiting.data.length === 0 ? null : (
    <MoneyList title="Not started yet" sum={`${people(waiting.data)}, ${shortMoney(together(waiting.data.map((r) => r.amountOwed)))}`}>
      {more.waiting.shown.map((row) => (
        <PersonRow
          key={row.enrollmentId}
          name={row.studentName}
          opens={opens(row.studentName)}
          onOpen={() => money.history(row.studentId)}
          under={`${row.programType === 'driver_education' ? 'Driver education. ' : ''}${row.paid > 0 ? `Paid ${shortMoney(row.paid)}` : 'Nothing paid yet'}`}
          amount={shortMoney(row.amountOwed)}
        >
          <Button variant="soft" aria-label={`Take a payment from ${row.studentName}`} onClick={() => money.take(row.studentId)}>Pay</Button>
          <RowMenu of={row.studentName} rows={[take(row.studentId), ...about(row.studentId)]} />
        </PersonRow>
      ))}
      {more.waiting.more}
    </MoneyList>
  );

  const owing = credits.data?.data ?? [];
  const youOweThem = !credits.data || credits.isError ? (
    <NoList failed={credits.isError} what="You owe them" onRetry={() => void credits.refetch()} />
  ) : owing.length === 0 ? null : (
    <MoneyList title="You owe them" sum={`${people(owing)}, ${shortMoney(together(owing.map((r) => r.credit)))}`}>
      {more.credits.shown.map((row) => (
        <PersonRow
          key={row.studentId}
          name={row.studentName}
          opens={opens(row.studentName)}
          onOpen={() => money.history(row.studentId)}
          under={`${lifecycleInfo(row.lifecycleStatus).label}, has credit`}
          amount={shortMoney(row.credit)}
        >
          {manages && <Button variant="secondary" className="!text-tx-primary" aria-label={`Refund the credit of ${row.studentName}`} onClick={() => setRefunding({ id: row.studentId, fullName: row.studentName })}>Refund</Button>}
          <RowMenu of={row.studentName} rows={[...(manages ? [{ key: 'refund', label: 'Refund credit', icon: Undo2, run: () => setRefunding({ id: row.studentId, fullName: row.studentName }) }] : []), ...about(row.studentId)]} />
        </PersonRow>
      ))}
      {more.credits.more}
    </MoneyList>
  );

  const both = taught.data && waiting.data && !taught.isError && !waiting.isError;
  const all = together([...owed.map((r) => r.amountOwed), ...(waiting.data ?? []).map((r) => r.amountOwed)]);
  const nothing = both && fees.data && credits.data && !hadALesson && !unpaidFees && !notStarted && !youOweThem;

  return (
    <div ref={top} tabIndex={-1} className="space-y-5 focus:outline-none">
      {nothing ? <Nothing>Nobody owes anything.</Nothing> : both && all > 0 && (
        <p className="px-0.5 text-sm text-tx-secondary">
          {people([...owed, ...(waiting.data ?? [])])} {people([...owed, ...(waiting.data ?? [])]).startsWith('1 ') ? 'owes' : 'owe'} {shortMoney(all)} for lessons and courses. Fees are not in it.
        </p>
      )}
      {wide ? (
        <div className={notStarted ? 'grid grid-cols-2 items-start gap-5' : ''}>
          <div className="min-w-0 space-y-6">{hadALesson}{unpaidFees}{youOweThem}</div>
          {notStarted}
        </div>
      ) : (
        <div className="space-y-6">{hadALesson}{unpaidFees}{notStarted}{youOweThem}</div>
      )}
      <DropStudentDialog student={dropping} onClose={() => setDropping(null)} />
      <WriteOffDialog student={writingOff} onClose={() => setWritingOff(null)} />
      {refunding && <RefundCreditDialog student={refunding} onClose={() => setRefunding(null)} />}
      {marking && <MarkFeesPaidDialog studentId={marking.studentId} studentName={marking.studentName} feeId={marking.id} onClose={() => setMarking(null)} fallbackRef={top} />}
      {waiving && (
        <WaiveFeeDialog
          feeId={waiving.id}
          studentName={waiving.studentName}
          what={`${feeLine(waiving)}, ${shortMoney(waiving.amount)}, owed to ${feeOwner(waiving) ?? 'the school'}`}
          asks={!manages}
          onClose={() => setWaiving(null)}
          fallbackRef={top}
        />
      )}
    </div>
  );
};
