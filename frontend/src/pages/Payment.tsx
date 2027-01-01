import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, PencilLine, Undo2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { paymentsApi } from '@/api';
import { PageHeader } from '@/components/common';
import { Button } from '@/components/common/Button';
import { MenuRows, type MenuRow } from '@/components/common/DotsMenu';
import { GlassWindow } from '@/components/common/GlassWindow';
import { RoundBack } from '@/components/common/RoundBack';
import { CorrectionDialog } from '@/components/payments/CorrectionDialog';
import { NoList, Nothing } from '@/components/payments/page/listLook';
import { RefundDialog } from '@/components/payments/RefundDialog';
import { VoidDialog } from '@/components/payments/VoidDialog';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import type { Payment, PaymentDetails } from '@/types';
import { shortMoney } from '@/utils/moneyFormat';
import { getPaymentMethodLabel } from '@/utils/paymentMethods';
import { methodInWords, paidFor, reasonInWords, shortDay } from '@/utils/paymentWords';
import { format12Hour } from '@/utils/timeFormat';

interface Happened { key: string; what: React.ReactNode; day: string; time: string | null; by: string | null; why: string | null }

const LINK = 'font-semibold text-primary underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded';

/** Only what is on record: who, when and why are left out when nobody wrote them down. */
function historyOf(payment: PaymentDetails, today: string): Happened[] {
  const own = payment.date.slice(0, 10);
  const other = (p: { id: string; amount: number }, words: string) => <Link to={`/payments/${p.id}`} className={LINK}>{words}</Link>;
  const first: Happened = {
    key: payment.id,
    what: <>{payment.corrects ? 'Recorded as a correction' : 'Recorded'}, {shortMoney(payment.amount)} by {methodInWords(payment.paymentMethod)}{payment.corrects && <>, in place of {other(payment.corrects, `the one of ${shortMoney(payment.corrects.amount)}`)}</>}</>,
    day: payment.recordedOn,
    time: payment.recordedAt,
    by: payment.recordedByName,
    why: payment.recordedOn === own ? null : `paid on ${shortDay(own, today)}`,
  };
  return [
    first,
    ...payment.adjustments.map((a): Happened => {
      const corrected = a.adjustmentType === 'void' && payment.correctedBy;
      const reason = a.reasonCode === 'other' && a.note ? null : reasonInWords(a.reasonCode);
      return {
        key: a.id,
        what: corrected ? <>Corrected: voided, and {other(corrected, `a new one of ${shortMoney(corrected.amount)}`)} recorded</>
          : a.adjustmentType === 'void' ? `Voided, ${shortMoney(a.amount)}`
          : `Refunded, ${shortMoney(a.amount)}${a.refundMethod ? ` by ${methodInWords(a.refundMethod)}` : ''}`,
        day: a.createdAtDateLocal,
        time: a.createdAtTimeLocal,
        by: a.createdByName,
        // The server writes "Corrected: " before the note of a correction; the line says so already.
        why: (corrected && a.note ? a.note.replace(/^Corrected: /, '') : [reason, a.note].filter(Boolean).join(', ')) || null,
      };
    }),
  ];
}

/** Under the amount, when it isn't all there any more. */
const nowIs = (payment: PaymentDetails): string | null => {
  if (payment.status === 'pending') return 'Pending: not received yet';
  if (payment.status === 'failed') return 'Failed: nothing came in';
  if (payment.status === 'refunded') return 'Refunded';
  if (payment.displayStatus === 'voided') return payment.correctedBy ? 'Voided and corrected' : 'Voided';
  const refunded = payment.adjustments.reduce((sum, a) => sum + a.amount, 0);
  return refunded > 0 ? `${shortMoney(refunded)} refunded, ${shortMoney(payment.netPaid)} kept` : null;
};

/** /payments/:id (docs/ARCHITECTURE.md §136): one payment and everything that happened to it. */
export const PaymentPage: React.FC = () => {
  const { id = '' } = useParams();
  const { tenantNow } = useTenant();
  const today = tenantNow?.today ?? '';
  const { data: payment, isError, error, refetch } = useQuery({
    queryKey: ['payments', 'details', id],
    queryFn: () => paymentsApi.getDetails(id),
    retry: (times, err) => (err as { response?: { status?: number } }).response?.status === undefined && times < 2,
  });
  const gone = [400, 404].includes((error as { response?: { status?: number } } | null)?.response?.status ?? 0);

  return (
    <div className="max-w-[46rem] space-y-5">
      <PageHeader title="Payment" back={<RoundBack otherwise="/payments" />} />
      {gone ? <Nothing>There is no payment here.</Nothing> : !payment || isError
        ? <NoList failed={isError} what="The payment" onRetry={() => void refetch()} />
        : <OnePayment key={payment.id} payment={payment} today={today} />}
    </div>
  );
};

const OnePayment: React.FC<{ payment: PaymentDetails; today: string }> = ({ payment, today }) => {
  const role = useAuth().user?.role;
  // §73: staff ask for a refund, void or correction; an owner or admin approves. The server checks it again.
  const asks = role === 'staff';
  const may = asks || role === 'owner' || role === 'admin';
  const [open, setOpen] = useState<'choose' | 'refund' | 'void' | 'correct' | null>(null);
  const close = () => setOpen(null);
  const canAdjust = may && payment.status === 'confirmed' && payment.netPaid > 0;
  const canCorrect = canAdjust && payment.adjustments.length === 0;
  const mode = asks ? 'request' : 'direct';
  // The three windows are those of a student's payments.
  const same = payment as unknown as Payment;
  const now = nowIs(payment);

  const facts: [string, React.ReactNode][] = [
    ['Student', payment.studentArchived ? `${payment.studentName} (archived)` : <Link key="s" to={`/students/${payment.studentId}`} className="inline-flex min-h-[44px] items-center rounded underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">{payment.studentName}</Link>],
    ['Date', shortDay(payment.date.slice(0, 10), today)],
    ['Method', getPaymentMethodLabel(payment.paymentMethod)],
    ['Receipt', payment.receiptNumber],
    ['For', paidFor(payment)],
    ...(payment.referenceNumber ? [['Reference', payment.referenceNumber] as [string, React.ReactNode]] : []),
    ...(payment.notes ? [['Note', payment.notes] as [string, React.ReactNode]] : []),
  ];
  const verb = asks ? 'Ask to ' : '';
  const word = (what: string) => (asks ? `${verb}${what}` : what.charAt(0).toUpperCase() + what.slice(1));
  const choices: MenuRow[] = [
    { key: 'refund', label: word('refund'), icon: Undo2, run: () => setOpen('refund') },
    ...(canCorrect ? [{ key: 'correct', label: word('correct'), icon: PencilLine, run: () => setOpen('correct') }] : []),
    { key: 'void', label: word('void'), icon: Ban, run: () => setOpen('void'), danger: true },
  ];
  const chooseName = word(canCorrect ? 'refund or correct' : 'refund or void');

  return (
    <>
      <div className="page-card p-[18px] [overflow-wrap:anywhere]">
        <p className={`text-4xl font-semibold tracking-[-0.03em] ${payment.netPaid > 0 || payment.status === 'pending' ? 'text-tx-primary' : 'text-tx-muted line-through'}`}>{shortMoney(payment.amount)}</p>
        {now && <p className="mt-1 text-[15px] text-tx-secondary">{now}</p>}
        <dl className="mt-3">
          {facts.map(([name, value]) => (
            <div key={name} className="flex min-h-[49px] items-center justify-between gap-4 border-t border-edge py-0.5">
              <dt className="shrink-0 text-[15px] text-tx-secondary">{name}</dt>
              <dd className="min-w-0 text-right text-[15px] font-semibold text-tx-primary">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-2 flex flex-wrap gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">
          <Button variant="soft" onClick={() => window.open(`/payments/${payment.id}/receipt`, '_blank', 'noopener')}>Receipt</Button>
          {canAdjust && <Button variant="secondary" className="whitespace-nowrap !text-tx-primary" onClick={() => setOpen('choose')}>{chooseName}</Button>}
        </div>
      </div>

      <section aria-label="History">
        <h2 className="mb-2.5 px-0.5 text-lg font-semibold tracking-[-0.01em] text-tx-primary">History</h2>
        <ol className="page-card space-y-5 p-[18px]">
          {historyOf(payment, today).map((h, i, all) => (
            <li key={h.key} className="relative pl-6 [overflow-wrap:anywhere]">
              <span aria-hidden="true" className="absolute left-0 top-[7px] h-3 w-3 rounded-full bg-primary" />
              {i < all.length - 1 && <span aria-hidden="true" className="absolute -bottom-[27px] left-[5px] top-5 w-0.5 bg-accent-soft" />}
              <p className="text-base font-semibold leading-6 text-tx-primary">{h.what}</p>
              <p className="text-sm leading-5 text-tx-secondary">
                {[shortDay(h.day, today), h.time && format12Hour(h.time), h.by && `by ${h.by}`].filter(Boolean).join(', ')}{h.why && `: ${h.why}`}
              </p>
            </li>
          ))}
        </ol>
        <p className="mt-3 px-0.5 text-sm text-tx-secondary">Nothing here can be changed or deleted. A correction is always a new line.</p>
      </section>

      {open === 'choose' && (
        <GlassWindow title={chooseName} line={payment.studentName} justShows onClose={close}>
          <MenuRows rows={choices} choose={(run) => () => run()} />
        </GlassWindow>
      )}
      <RefundDialog isOpen={open === 'refund'} onClose={close} payment={same} remainingAmount={payment.netPaid} studentName={payment.studentName} mode={mode} />
      <VoidDialog isOpen={open === 'void'} onClose={close} payment={same} remainingAmount={payment.netPaid} onOpenRefund={() => setOpen('refund')} mode={mode} />
      <CorrectionDialog isOpen={open === 'correct'} onClose={close} payment={same} mode={mode} />
    </>
  );
};
