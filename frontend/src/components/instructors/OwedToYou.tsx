import React, { useState } from 'react';
import { Phone } from 'lucide-react';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { Button } from '@/components/common';
import { PaidToMeDialog } from './PaidToMeDialog';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import {
  feeKindLabel,
  formatFeeAmount,
  formatMonthDay,
  instructorFeeStatusLabel,
  instructorSettledOn,
} from '@/utils/feeFlagLabels';

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * "Owed to you" (docs/ARCHITECTURE.md §72): every fee from a lesson this
 * instructor taught that is owed to them, whether or not the student is on
 * their roster (a substitute lesson, an unassigned student). Each row is
 * the student's name, the lesson day, the fee type, the amount and where it
 * stands, plus "Paid to me" while it's outstanding. The phone comes from the
 * server only while the fee is outstanding. Nothing else about the student,
 * and no link to their record - an unassigned student's record stays 403.
 */
export const OwedToYou: React.FC<{ flags: FeeFlagForInstructor[] | undefined; today: string }> = ({ flags, today }) => {
  const [paying, setPaying] = useState<FeeFlagForInstructor | null>(null);
  const all = flags ?? [];
  if (all.length === 0) return null;
  // Outstanding first; each group keeps the server's newest-first order.
  const rows = [...all.filter((f) => f.status === 'outstanding'), ...all.filter((f) => f.status !== 'outstanding')];

  return (
    <section aria-labelledby="owed-to-you-heading" className="mb-4 rounded-lg border border-edge bg-surface p-3">
      <h2 id="owed-to-you-heading" className="text-sm font-semibold text-tx-primary mb-2">
        Owed to you
      </h2>
      <ul className="divide-y divide-edge">
        {rows.map((flag) => {
          const outstanding = flag.status === 'outstanding';
          const when = instructorSettledOn(flag);
          return (
            <li key={flag.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="text-sm font-medium text-tx-primary">
                  {flag.studentName} <span className="font-semibold">{formatFeeAmount(flag.amount)}</span>
                </p>
                <p className="text-xs text-tx-secondary">
                  {capitalize(feeKindLabel(flag.reason))}, {formatMonthDay(flag.lessonDate)} -{' '}
                  <span className={outstanding ? 'font-medium text-status-warning-text' : 'font-medium'}>
                    {instructorFeeStatusLabel(flag.status)}
                  </span>
                  {when ? ` ${when}` : ''}
                </p>
                {outstanding && flag.studentPhone && (
                  <a
                    href={`tel:${flag.studentPhone}`}
                    className="mt-0.5 inline-flex items-center gap-1 text-xs text-tx-secondary hover:text-primary"
                  >
                    <Phone className="h-3.5 w-3.5 text-tx-muted" />
                    {formatPhoneNumber(flag.studentPhone)}
                  </a>
                )}
              </div>
              {outstanding && (
                <Button type="button" size="sm" variant="secondary" onClick={() => setPaying(flag)}>
                  Paid to me
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {paying && <PaidToMeDialog flag={paying} today={today} onClose={() => setPaying(null)} />}
    </section>
  );
};
