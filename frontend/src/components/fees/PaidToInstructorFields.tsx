import React from 'react';
import { WINDOW_FIELD, WINDOW_LABEL, windowChoice } from '@/components/common/windowLook';
import { INSTRUCTOR_PAID_METHODS, type InstructorPaidMethod } from '@/api/feeFlags';

interface PaidToInstructorFieldsProps {
  method: InstructorPaidMethod | null;
  paidOn: string;
  // The school's today (TenantNow.today) - the latest date allowed.
  today: string;
  onMethodChange: (method: InstructorPaidMethod) => void;
  onPaidOnChange: (paidOn: string) => void;
  idPrefix: string;
}

/**
 * How and when a fee was paid to the instructor (§72): method (cash, Zelle,
 * Venmo, other) and date, both required. Used by the instructor's "Paid to
 * me" and the office's Mark paid when a fee is owed to the instructor.
 */
export const PaidToInstructorFields: React.FC<PaidToInstructorFieldsProps> = ({
  method,
  paidOn,
  today,
  onMethodChange,
  onPaidOnChange,
  idPrefix,
}) => (
  <div className="space-y-4">
    <fieldset>
      <legend className={WINDOW_LABEL}>How was it paid?</legend>
      <div className="grid grid-cols-2 gap-2">
        {INSTRUCTOR_PAID_METHODS.map((option) => (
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
            <span>{option.label}</span>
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
