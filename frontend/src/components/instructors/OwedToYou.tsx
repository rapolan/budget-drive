import React, { useRef, useState } from 'react';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard } from '@/components/common/GlassWindow';
import { PaidToMeDialog } from './PaidToMeDialog';
import { useFocusWhenGone } from '@/hooks/useFocusWhenGone';
import { digits } from '@/utils/people';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import {
  feeKindLabel,
  formatFeeAmount,
  formatMonthDay,
  instructorFeeStatusLabel,
  instructorSettledOn,
} from '@/utils/feeFlagLabels';

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const isOwed = (flag: FeeFlagForInstructor) => flag.status === 'outstanding';
const feeLine = (flag: FeeFlagForInstructor) => `${capitalize(feeKindLabel(flag.reason))}, ${formatMonthDay(flag.lessonDate)}`;

/**
 * "Owed to you" (docs/ARCHITECTURE.md §72): every fee from a lesson this
 * instructor taught that is still owed to them, whether or not the student is
 * on their roster (a substitute lesson, an unassigned student). Who, how much,
 * what for and which day, the phone, which the server sends only while the fee
 * is outstanding, and "Paid to me". Nothing else about the student, and no link
 * to their record - an unassigned student's record stays 403.
 */
export const OwedToYou: React.FC<{ flags: FeeFlagForInstructor[] | undefined; today: string }> = ({ flags, today }) => {
  const [paying, setPaying] = useState<FeeFlagForInstructor | null>(null);
  const owed = (flags ?? []).filter(isOwed);
  useFocusWhenGone(owed.length);

  return (
    <>
      {owed.length > 0 && (
        <section aria-label="Owed to you" className="page-card">
          <h2 className="sr-only">Owed to you</h2>
          <ul className="divide-y divide-edge">
            {owed.map((flag) => (
              <li key={flag.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 pl-[18px] pr-3">
                <div className="min-w-0 flex-1 basis-36">
                  <p className="break-words text-base font-semibold leading-[1.375rem] text-tx-primary [overflow-wrap:anywhere]">
                    {flag.studentName} owes you {formatFeeAmount(flag.amount)}
                  </p>
                  <p className="text-[0.9375rem] leading-5 text-tx-secondary">{feeLine(flag)}</p>
                  {flag.studentPhone && (
                    <a
                      href={`tel:${digits(flag.studentPhone)}`}
                      aria-label={`Call ${flag.studentName}, ${formatPhoneNumber(flag.studentPhone)}`}
                      className="-mb-2.5 inline-flex min-h-[44px] items-center rounded text-[0.9375rem] font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      Call {formatPhoneNumber(flag.studentPhone)}
                    </a>
                  )}
                </div>
                <Button
                  variant="secondary"
                  className="ml-auto !text-[0.9375rem] !font-semibold !text-tx-primary"
                  aria-label={`Paid to me, ${flag.studentName}, ${formatFeeAmount(flag.amount)}, ${feeLine(flag)}`}
                  onClick={() => setPaying(flag)}
                >
                  Paid to me
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* Outside the card: once it is paid the card can be gone, and the window closes by itself. */}
      {paying && <PaidToMeDialog flag={paying} today={today} onClose={() => setPaying(null)} />}
    </>
  );
};

/** The fees that are no longer owed, of every student: how each ended, and when. No phone, and nothing to do. */
export const SettledFees: React.FC<{ flags: FeeFlagForInstructor[] | undefined }> = ({ flags }) => {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const settled = (flags ?? []).filter((flag) => !isOwed(flag));
  if (settled.length === 0) return null;
  return (
    <>
      <Button ref={button} variant="ghost" className="!px-0.5 !text-[0.9375rem] !font-semibold !text-primary" onClick={() => setOpen(true)}>
        Settled fees
      </Button>
      {open && (
        <GlassWindow title="Settled fees" onClose={() => setOpen(false)} fallbackRef={button} justShows>
          <WindowCard>
            <ul className="divide-y divide-edge">
              {settled.map((flag) => {
                const when = instructorSettledOn(flag);
                return (
                  <li key={flag.id} className="py-2.5 first:pt-0 last:pb-0">
                    <p className="font-semibold text-tx-primary [overflow-wrap:anywhere]">{flag.studentName}, {formatFeeAmount(flag.amount)}</p>
                    <p>{feeLine(flag)}</p>
                    <p>{instructorFeeStatusLabel(flag.status)}{when ? ` ${when}` : ''}</p>
                  </li>
                );
              })}
            </ul>
          </WindowCard>
        </GlassWindow>
      )}
    </>
  );
};
