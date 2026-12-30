import React, { useState } from 'react';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { Button } from '@/components/common';
import { useFocusWhenGone } from '@/hooks/useFocusWhenGone';
import { PaidToMeDialog } from './PaidToMeDialog';
import {
  owesYouLine,
  instructorFeeStatusLabel,
  instructorSettledOn,
  formatMonthDay,
  formatFeeAmount,
  feeKindLabel,
} from '@/utils/feeFlagLabels';

/** Just the outstanding lines - for a collapsed row or a lesson card. */
export const OwesYouLines: React.FC<{ flags: FeeFlagForInstructor[] | undefined }> = ({ flags }) => {
  const outstanding = (flags ?? []).filter((f) => f.status === 'outstanding');
  if (outstanding.length === 0) return null;
  return (
    // Its own warning-coloured background, so it reads on any card - the
    // blue "Now" card included.
    <div className="mt-1 flex flex-col items-start gap-0.5">
      {outstanding.map((flag) => (
        <p key={flag.id} className="rounded bg-status-warning-bg px-1.5 py-0.5 text-xs font-medium text-status-warning-text">
          {owesYouLine(flag)}
        </p>
      ))}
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
        <div key={flag.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-status-warning-bg px-3 py-2">
          <span className="min-w-0 break-words text-[0.9375rem] font-semibold leading-5 text-status-warning-text">{owesYouLine(flag)}</span>
          <Button variant="secondary" className="ml-auto !text-[0.9375rem] !font-semibold !text-tx-primary" onClick={() => setPaying(flag)}>
            Paid to me
          </Button>
        </div>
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
