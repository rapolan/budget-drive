import React, { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_LABEL, windowChoice } from '@/components/common/windowLook';
import { feeFlagsApi } from '@/api';
import { INSTRUCTOR_PAID_METHODS, type FeeFlag, type PaidMethod } from '@/api/feeFlags';
import { useTenant } from '@/contexts/TenantContext';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { feeOwner, missingToMarkPaid, owedTo } from '@/utils/feeFlagLabels';
import { feeOnDay } from '@/utils/lessonFees';
import { METHOD_CHOICES } from '@/utils/paymentMethods';
import { refreshFeeViews } from '@/utils/refreshFeeViews';
import { PaidToInstructorFields } from './PaidToInstructorFields';
import { WhyGray } from './WhyGray';
import { useSendOnce } from '@/hooks/useSendOnce';

interface MarkFeesPaidDialogProps {
  studentId: string;
  studentName: string;
  onClose: () => void;
  /** Only this fee, when the button that opened it stands beside one. */
  feeId?: string;
  /** Gets the focus when the button that opened the dialog is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

const SCHOOL = 'school';
/** Who a fee is owed to, also when two instructors have the same name. */
const ownerKey = (fee: FeeFlag) => (fee.payee === 'school' ? SCHOOL : fee.owedToId ?? '');

const FeeWords: React.FC<{ fee: FeeFlag }> = ({ fee }) => {
  const owed = owedTo([feeOwner(fee)]);
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      <span className="block font-semibold text-tx-primary">{feeOnDay(fee)}</span>
      <span className="block text-sm text-tx-secondary">
        {owed[0].toUpperCase()}{owed.slice(1)}{fee.payee === 'school' && '. Saved as a payment.'}
      </span>
    </span>
  );
};

/**
 * The office's "Mark paid" (§72), wherever it is pressed: which of the student's
 * unpaid fees were paid, and how and when, asked once for each one they are owed
 * to. Nothing is chosen beforehand, so nobody clears the wrong fee or saves cash
 * that wasn't. A fee owed to the school becomes a payment, one owed to an
 * instructor "Paid to" them; the fees that weren't chosen stay unpaid.
 */
export const MarkFeesPaidDialog: React.FC<MarkFeesPaidDialogProps> = ({
  studentId,
  studentName,
  onClose,
  feeId,
  fallbackRef,
}) => {
  const id = useId();
  const whyId = `${id}-why`;
  const queryClient = useQueryClient();
  const { tenantNow } = useTenant();
  const today = tenantNow?.today ?? '';
  const [openedOn] = useState(today);
  // Null until a fee is pressed.
  const [pressed, setPressed] = useState<string[] | null>(null);
  const [paid, setPaid] = useState<Record<string, { method: PaidMethod | null; paidOn: string }>>({});

  const outstanding = ['fee-flags', 'student', studentId];
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: outstanding,
    queryFn: () => feeFlagsApi.getOutstandingForStudent(studentId),
  });
  const fees = (data?.data ?? []).filter((fee) => !feeId || fee.id === feeId);
  // Once there was a choice it stays one: when the fee that was chosen is gone, the last one left isn't taken for it.
  const choosing = fees.length > 1 || pressed !== null;
  const chosen = choosing ? fees.filter((fee) => pressed?.includes(fee.id)) : fees;
  const owners = [...new Map(chosen.map((fee) => [ownerKey(fee), fee])).entries()];
  const paidTo = (owner: string) => paid[owner] ?? { method: null, paidOn: openedOn };
  const say = (owner: string, now: Partial<{ method: PaidMethod; paidOn: string }>) =>
    setPaid((before) => ({ ...before, [owner]: { ...(before[owner] ?? { method: null, paidOn: openedOn }), ...now } }));

  const sendOnce = useSendOnce();
  const mutation = useMutation({
    mutationFn: () =>
      feeFlagsApi.markStudentFeesPaid(studentId, chosen.map((fee) => {
        const { method, paidOn } = paidTo(ownerKey(fee));
        return { id: fee.id, method: method!, paidOn };
      })),
    onSuccess: () => {
      // Gone here at once; the others stay.
      queryClient.setQueryData<typeof data>(outstanding, (now) => now && { ...now, data: now.data?.filter((fee) => !chosen.some((c) => c.id === fee.id)) });
      refreshFeeViews(queryClient);
      onClose();
    },
    // Somebody else may have cleared one meanwhile.
    onError: () => refreshFeeViews(queryClient),
  });

  const missing =
    fees.length === 0 ? null
    : chosen.length === 0 ? 'Choose which fee was paid.'
    : owners.map(([owner]) => paidTo(owner)).map(({ method, paidOn }) => missingToMarkPaid(method, paidOn)).find((why) => why !== null) ?? null;
  const canSubmit = chosen.length > 0 && !missing;
  const notLoaded = isError && !data;

  return (
    <GlassWindow
      title="Mark fees paid"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={(pressed ?? []).length > 0 || Object.values(paid).some(({ method, paidOn }) => method !== null || paidOn !== openedOn)}
      fallbackRef={fallbackRef}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) sendOnce(() => mutation.mutateAsync());
      }}
      footer={
        <>
          <WhyGray id={whyId} why={missing} />
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Not yet
          </Button>
          <Button type="submit" disabled={!canSubmit} loading={mutation.isPending} aria-describedby={missing ? whyId : undefined}>
            Mark paid
          </Button>
        </>
      }
    >
      <WindowCard>
        {isLoading ? (
          <p>Loading fees...</p>
        ) : notLoaded ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className="text-status-danger-text">Couldn&apos;t load the fees.</p>
            <Button variant="secondary" loading={isFetching} onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : fees.length === 0 ? (
          <p>{feeId ? "This fee isn't unpaid any more." : `${studentName} has no outstanding fees.`}</p>
        ) : choosing ? (
          <fieldset className="min-w-0">
            <legend className={WINDOW_LABEL}>Which fee was paid?</legend>
            <div className="space-y-2">
              {fees.map((fee) => {
                const on = chosen.includes(fee);
                return (
                  <label key={fee.id} className={windowChoice(on)}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => setPressed((before) => (on ? before!.filter((x) => x !== fee.id) : [...(before ?? []), fee.id]))}
                      className="h-5 w-5 shrink-0 accent-primary focus:outline-none"
                    />
                    <FeeWords fee={fee} />
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : (
          <FeeWords fee={fees[0]} />
        )}
      </WindowCard>
      {owners.map(([owner, fee]) => {
        const question = choosing ? `How was ${feeOwner(fee) ?? 'the school'} paid?` : 'How was it paid?';
        return (
          <WindowCard key={owner} role="group" aria-label={question}>
            <PaidToInstructorFields<PaidMethod>
              idPrefix={`${id}-${owner}`}
              methods={owner === SCHOOL ? METHOD_CHOICES : INSTRUCTOR_PAID_METHODS}
              question={question}
              {...paidTo(owner)}
              today={today}
              onMethodChange={(method) => say(owner, { method })}
              onPaidOnChange={(paidOn) => say(owner, { paidOn })}
            />
          </WindowCard>
        );
      })}
      {mutation.isError && (
        <WindowProblem>{apiErrorMessage(mutation.error, "Couldn't mark the fees paid. Try again.")}</WindowProblem>
      )}
    </GlassWindow>
  );
};
