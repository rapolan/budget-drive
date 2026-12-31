import React from 'react';
import { WINDOW_FIELD, WINDOW_LABEL, windowChoice } from '@/components/common/windowLook';
import { INSTRUCTOR_PAID_METHODS, type InstructorPaidMethod } from '@/api/feeFlags';

interface PaidToInstructorFieldsProps<Method extends string> {
  /** What can be chosen: an instructor's four, unless the school was paid. */
  methods?: readonly { value: Method; label: string }[];
  /** "How was Maria Lopez paid?", when it isn't clear whose fee it is. */
  question?: string;
  method: Method | null;
  paidOn: string;
  // The school's today (TenantNow.today) - the latest date allowed.
  today: string;
  onMethodChange: (method: Method) => void;
  onPaidOnChange: (paidOn: string) => void;
  idPrefix: string;
}

/**
 * How and when a fee was paid (§72): method and date, both required. Used by the
 * instructor's "Paid to me", and by the office's Mark paid for each one it is owed
 * to, the school too.
 */
export const PaidToInstructorFields = <Method extends string = InstructorPaidMethod>({
  methods = INSTRUCTOR_PAID_METHODS as unknown as readonly { value: Method; label: string }[],
  question = 'How was it paid?',
  method,
  paidOn,
  today,
  onMethodChange,
  onPaidOnChange,
  idPrefix,
}: PaidToInstructorFieldsProps<Method>): React.ReactElement => (
  <div className="space-y-4">
    <fieldset className="min-w-0">
      <legend className={`${WINDOW_LABEL} [overflow-wrap:anywhere]`}>{question}</legend>
      {/* Two beside each other, or one with very large text. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(6.75rem,calc((100%-9px)/2))),1fr))] gap-2">
        {methods.map((option) => (
          <label
            key={option.value}
            className={windowChoice(method === option.value)}
          >
            <input
              type="radio"
              name={`${idPrefix}-method`}
              value={option.value}
              checked={method === option.value}
              onChange={() => onMethodChange(option.value)}
              className="h-5 w-5 shrink-0 accent-primary focus:outline-none"
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
    <div>
      <label htmlFor={`${idPrefix}-date`} className={WINDOW_LABEL}>
        Date paid
      </label>
      <input
        id={`${idPrefix}-date`}
        type="date"
        value={paidOn}
        max={today}
        onChange={(e) => onPaidOnChange(e.target.value)}
        className={WINDOW_FIELD}
      />
    </div>
  </div>
);
