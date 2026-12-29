import React, { useEffect, useId, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { feeFlagsApi } from '@/api';
import { Button, NumberInput, blankWhenZero } from '@/components/common';
import type { LessonPaymentInput, PaymentMethod } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { METHOD_CHOICES } from '@/utils/paymentMethods';
import { dollars } from '@/utils/studentCards';
import { BIG } from './Check';
import { FIELD, LINK, WRAP } from './parts';
import type { LessonPaymentState } from './useLessonPayment';

/** The payment part of "Check and book" and its buttons (docs/ARCHITECTURE.md §127). */

/** Never stops a booking and is never in an amount: a fee is a flag on the student, and is collected separately. */
export const UnpaidFeeNote: React.FC<{ studentId: string }> = ({ studentId }) => {
  const { data } = useQuery({
    queryKey: ['fee-flags', 'student', studentId],
    queryFn: () => feeFlagsApi.getOutstandingForStudent(studentId),
  });
  const flags = data?.data || [];
  if (flags.length === 0) return null;
  const total = flags.reduce((sum, f) => sum + Number(f.amount), 0);
  return (
    <div className={`page-card px-4 py-3 text-sm leading-[1.1875rem] text-tx-secondary ${WRAP}`}>
      <p className="text-[15px] font-semibold leading-5 text-tx-primary">
        {flags.length === 1 ? 'Unpaid fee' : `${flags.length} unpaid fees`}, {formatMoney(total)}
      </p>
      Collected separately. You can still book.
    </div>
  );
};

// The order of the form's own picture; the values and names are Record Payment's.
const ORDER: PaymentMethod[] = ['cash', 'credit', 'zelle', 'venmo', 'check', 'paypal'];
const METHODS = [...METHOD_CHOICES].sort((a, b) => ORDER.indexOf(a.value) - ORDER.indexOf(b.value));

// Three beside each other, and fewer when large text doesn't fit in a third.
const THREE = 'grid gap-2 grid-cols-[repeat(auto-fit,minmax(min(100%,max(5.25rem,calc((100%-17px)/3))),1fr))]';
const TWO = 'grid gap-2 grid-cols-[repeat(auto-fit,minmax(min(100%,max(5.25rem,calc((100%-9px)/2))),1fr))]';
// Four amounts on a phone: beside each other too, so that how they paid stays in sight (§129).
// On a low laptop window for the same reason (§131).
const FOUR = `${TWO} min-[375px]:max-[1279.98px]:grid-cols-[repeat(auto-fit,minmax(min(100%,max(4.875rem,calc((100%-25px)/4))),1fr))] low:gap-1.5 low:grid-cols-[repeat(auto-fit,minmax(min(100%,max(4.875rem,calc((100%-19px)/4))),1fr))]`;
/** A real radio button, drawn as a box. */
const Box: React.FC<{ name: string; checked: boolean; onChoose: () => void; className: string; children: React.ReactNode }> = ({ name, checked, onChoose, className, children }) => (
  <label
    className={`relative flex cursor-pointer flex-col items-center justify-center border px-1.5 text-center has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-appbg ${WRAP} ${className} ${
      checked ? 'border-primary bg-accent-soft text-primary' : 'border-edge-strong bg-surface text-tx-primary hover:bg-surface2'
    }`}
  >
    <input type="radio" name={name} checked={checked} onChange={onChoose} className="sr-only" />
    {children}
  </label>
);

export const LessonPayment: React.FC<{ payment: LessonPaymentState }> = ({ payment: { stage, numbers, count, first, allOwed, chosen, amount, missing, alreadyRecorded, choose, asked, again, loadingAgain } }) => {
  const id = useId();
  const part = useRef<HTMLElement>(null);
  // Only when somebody presses for it, not when the step is opened again.
  const goTo = useRef<string | null>(null);
  useEffect(() => {
    if (goTo.current) part.current?.querySelector<HTMLElement>(goTo.current)?.focus();
    goTo.current = null;
  });
  if (stage === 'none') return null;

  const amountBox = (value: typeof chosen.amount, words: string, under: string) => (
    <Box name={`${id}-amount`} checked={chosen.amount === value} className="min-h-[56px] rounded-[20px] py-1.5 low:min-h-[48px] low:px-0.5 low:py-0.5"
      onChoose={() => {
        if (value === 'other') goTo.current = 'input[type=number]';
        choose({ amount: value });
      }}
    >
      <span className="text-base font-semibold leading-5 tabular-nums">{words}</span>
      <span className={`text-sm leading-[1.1875rem] ${chosen.amount === value ? '' : 'text-tx-secondary'}`}>{under}</span>
    </Box>
  );
  const each = count > 1 ? ' each' : '';
  const over = numbers && amount > numbers.owedAfter ? Math.round((amount - numbers.creditAbove) * 100) / 100 : null;

  return (
    <section ref={part} aria-labelledby={`${id}-heading`} data-testid="lesson-payment">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 low:mb-1">
        <h3 id={`${id}-heading`} className="text-[17px] font-semibold leading-6 text-tx-primary">Payment</h3>
        {numbers && (
          <p className={`text-sm leading-[1.1875rem] text-tx-secondary ${WRAP}`}>
            {[count > 1 ? `${count} lessons, ${dollars(numbers.price)} each` : `Lesson price ${dollars(numbers.price)}`, numbers.discount > 0 && `${dollars(numbers.discount)} discount${each}`, numbers.credit > 0 && `${dollars(numbers.credit)} credit`].filter(Boolean).join(', ')}
          </p>
        )}
      </div>

      {stage === 'loading' && <p className="py-2 text-[15px] text-tx-secondary">Getting the price and what is owed.</p>}
      {stage === 'failed' && (
        <div className="page-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <p role="alert" className={`text-[15px] leading-5 text-status-danger-text ${WRAP}`}>The price and what is owed didn&apos;t load.</p>
          <Button variant="secondary" loading={loadingAgain} onClick={again}>Try again</Button>
        </div>
      )}
      {stage === 'nothing-due' && numbers && (
        <div className={`page-card px-4 py-3 text-sm leading-[1.1875rem] text-tx-secondary ${WRAP}`}>
          <p className="text-[15px] font-semibold leading-5 text-tx-primary">{numbers.price > 0 ? 'Paid from credit' : 'Nothing to pay'}</p>
          {numbers.owedAfter > 0 && <p>{dollars(numbers.owedAfter)} is still owed for earlier lessons.</p>}
        </div>
      )}
      {stage === 'arranged' && numbers && (
        <div className={`page-card px-4 py-3 text-sm leading-[1.1875rem] text-tx-secondary ${WRAP}`}>
          <p className="text-[15px] font-semibold leading-5 text-tx-primary">Payment arrangement on file</p>
          <p>No payment is needed to book.</p>
          {numbers.dueForLesson > 0 && (
            <button type="button" className={LINK} onClick={() => { goTo.current = 'input[type=radio]'; choose({ despiteArrangement: true }); }}>Take a payment</button>
          )}
        </div>
      )}
      {stage === 'open' && numbers && (
        <div className="space-y-2 low:space-y-1.5">
          <div role="radiogroup" aria-label="Amount" className={first === null || allOwed === null ? THREE : [numbers.dueForLesson, first, allOwed].every((n) => dollars(n).length <= 6) ? FOUR : TWO}>
            {amountBox('lesson', dollars(numbers.dueForLesson), count === 1 ? 'This lesson' : count === 2 ? 'Both lessons' : `All ${count} lessons`)}
            {first !== null && amountBox('first', dollars(first), 'First lesson')}
            {allOwed !== null && amountBox('all', dollars(allOwed), 'All owed')}
            {amountBox('other', 'Other', 'Type it')}
          </div>
          {chosen.amount === 'other' && (
            <div>
              <label htmlFor={`${id}-typed`} className="mb-1.5 block text-[15px] font-semibold text-tx-primary">Amount ($)</label>
              <NumberInput
                id={`${id}-typed`}
                data-payment="amount"
                inputMode="decimal"
                min={0}
                step={0.01}
                className={`${FIELD} min-h-[48px]`}
                value={chosen.typed}
                format={blankWhenZero}
                // Whole cents, and no more than a payment can hold.
                parse={(text) => Math.min(9_999_999_999.99, Math.max(0, Math.round((parseFloat(text) || 0) * 100) / 100))}
                onValueChange={(typed) => choose({ typed })}
                // Turning the wheel over it must not change what is paid.
                onWheel={(e) => e.currentTarget.blur()}
                aria-invalid={asked && missing === 'amount'}
              />
            </div>
          )}
          <div role="radiogroup" aria-label="How they paid" className={`${THREE} low:gap-1.5`} data-payment="method">
            {METHODS.map(({ value, label }) => (
              <Box key={value} name={`${id}-method`} checked={chosen.method === value} onChoose={() => choose({ method: value })} className="min-h-[44px] rounded-full py-2 text-[15px] font-semibold leading-5">
                {label}
              </Box>
            ))}
          </div>
          {chosen.method === 'check' && (
            <div>
              <label htmlFor={`${id}-check`} className="mb-1.5 block text-[15px] font-semibold text-tx-primary">
                Check number <span className="font-normal text-tx-secondary">(optional)</span>
              </label>
              <input id={`${id}-check`} type="text" inputMode="numeric" autoComplete="off" maxLength={100} className={`${FIELD} min-h-[48px]`} value={chosen.checkNumber} onChange={(e) => choose({ checkNumber: e.target.value })} />
            </div>
          )}
          {asked && missing && (
            <p role="alert" className="text-[15px] font-medium leading-5 text-status-danger-text">{missing === 'method' ? 'Choose how they paid.' : 'Type the amount.'}</p>
          )}
          <div role="status" className="space-y-2.5 empty:hidden">
            {over !== null && <p className={`text-[15px] leading-5 text-tx-secondary ${WRAP}`}>{over > 0 ? `${dollars(over)} will stay as credit.` : 'This is more than is owed.'}</p>}
            {alreadyRecorded !== null && (
              <p className={`rounded-[18px] bg-status-warning-bg px-4 py-3 text-[15px] leading-5 text-status-warning-text ${WRAP}`}>
                A {dollars(alreadyRecorded)} payment was already recorded today. Record it again?
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

interface ButtonsProps {
  payment: LessonPaymentState;
  /** The time is still open. */
  ready: boolean;
  /** What was pressed, while it is on its way. */
  sending: { payment: LessonPaymentInput | null } | null;
  onBook: (payment: LessonPaymentInput | null) => void;
}
export const LessonPaymentButtons: React.FC<ButtonsProps> = ({ payment: { stage, payment, count, missing, ask }, ready, sending, onBook }) => {
  const without = (words: string, variant: 'primary' | 'secondary') => (
    <Button variant={variant} className={`${BIG} ${variant === 'secondary' ? '!text-tx-primary' : ''}`} disabled={!ready || sending !== null} loading={sending !== null && !sending.payment} onClick={() => onBook(null)}>{words}</Button>
  );
  if (stage === 'none' || stage === 'nothing-due' || stage === 'arranged') return without(count > 1 ? `Book ${count} lessons` : 'Book the lesson', 'primary');
  if (stage === 'failed') return without('Book without payment', 'secondary');
  // Pressed: it keeps saying what is being sent, also when the numbers change meanwhile.
  const shown = sending?.payment ?? payment;
  const tooEarly = (e: React.MouseEvent) => {
    if (!missing) return;
    ask();
    const part = e.currentTarget.closest('[role=dialog]')?.querySelector('[data-testid=lesson-payment]');
    part?.querySelector<HTMLElement>(missing === 'method' ? '[data-payment=method] input' : '[data-payment=amount]')?.focus();
  };
  return (
    <div className="space-y-2 low:space-y-1.5">
      {shown ? (
        <Button className={`${BIG} ${WRAP}`} disabled={!ready || sending !== null} loading={Boolean(sending?.payment)} onClick={() => payment && onBook(payment)}>Record {dollars(shown.amount)} and book{count > 1 ? ` ${count} lessons` : ''}</Button>
      ) : (
        <Button aria-disabled="true" className={`${BIG} cursor-not-allowed !bg-surface3 !text-tx-secondary hover:!opacity-100`} onClick={tooEarly}>
          {stage === 'loading' ? 'Getting the price' : missing === 'amount' ? 'Type the amount' : 'Choose how they paid'}
        </Button>
      )}
      {without('Book without payment', 'secondary')}
    </div>
  );
};
