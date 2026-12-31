import React, { useState } from 'react';
import type { FeeFlagForInstructor, FeeToCollect } from '@/api/feeFlags';
import { Button } from '@/components/common';
import { useFocusWhenGone } from '@/hooks/useFocusWhenGone';
import { PaidToMeDialog } from './PaidToMeDialog';
import {
  owesYou,
  pleaseCollect,
  feeLine,
  instructorFeeStatusLabel,
  instructorSettledOn,
  formatMonthDay,
  formatFeeAmount,
  feeKindLabel,
} from '@/utils/feeFlagLabels';

/** One unpaid fee, the instructor's own or a colleague's: what to do, and under it what it is for. `children`: its button. */
const FeeBox: React.FC<{ title: string; line: string; children?: React.ReactNode }> = ({ title, line, children }) => (
  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-status-warning-bg px-3 py-2 text-status-warning-text">
    <div className="min-w-0 break-words [overflow-wrap:anywhere]">
      <p className="text-[0.9375rem] font-semibold leading-5">{title}</p>
      <p className="text-sm">{line}</p>
    </div>
    {children}
  </div>
);

/** On a lesson: the instructor's own unpaid fees first, then what to collect for a colleague (§72). Nothing to press. */
export const FeeLines: React.FC<{ own?: FeeFlagForInstructor[]; toCollect?: FeeToCollect[] }> = ({ own = [], toCollect = [] }) => {
  const outstanding = own.filter((f) => f.status === 'outstanding');
  if (outstanding.length + toCollect.length === 0) return null;
  return (
    <div className="mt-2 space-y-2">
      {outstanding.map((flag) => <FeeBox key={flag.id} title={owesYou(flag.amount)} line={feeLine(flag)} />)}
      {toCollect.map((fee, n) => <FeeBox key={n} title={pleaseCollect(fee.amount, fee.owedToName)} line={feeLine({ reason: fee.kind, lessonDate: fee.missedOn })} />)}
    </div>
  );
};

/**
 * Everything for one student: each outstanding fee with "Paid to me", then
 * the fee history (Paid to you / Waived + date / Cleared (assumed paid)).
 * Waived shows only the date - never the reason or who waived it.
 */
export const InstructorStudentFees: React.FC<{ flags: FeeFlagForInstructor[] | undefined; today: string }> = ({ flags, today }) => {
  const [paying, setPaying] = useState<FeeFlagForInstructor | null>(null);
  const all = flags ?? [];
  const outstanding = all.filter((f) => f.status === 'outstanding');
  const history = all.filter((f) => f.status !== 'outstanding');
  useFocusWhenGone(outstanding.length);
  if (all.length === 0) return null;

  return (
    <div className="space-y-2">
      {outstanding.map((flag) => (
        <FeeBox key={flag.id} title={owesYou(flag.amount)} line={feeLine(flag)}>
          <Button variant="secondary" className="ml-auto !text-[0.9375rem] !font-semibold !text-tx-primary" onClick={() => setPaying(flag)}>
            Paid to me
          </Button>
        </FeeBox>
      ))}
      {history.length > 0 && (
        <div className="px-1.5 py-1">
          <p className="mb-1 text-[0.9375rem] font-semibold leading-5 text-tx-primary">Fee history</p>
          <ul className="space-y-1">
            {history.map((flag) => {
              const when = instructorSettledOn(flag);
              return (
                <li key={flag.id} className="break-words text-[0.9375rem] leading-5 text-tx-secondary">
                  {formatFeeAmount(flag.amount)} {feeKindLabel(flag.reason)}, {formatMonthDay(flag.lessonDate)} -{' '}
                  <span className="font-medium">{instructorFeeStatusLabel(flag.status)}</span>
                  {when ? ` ${when}` : ''}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {paying && <PaidToMeDialog flag={paying} today={today} onClose={() => setPaying(null)} />}
    </div>
  );
};
