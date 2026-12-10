import React from 'react';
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
      <legend className="mb-2 text-sm font-medium text-tx-primary">How was it paid?</legend>
      <div className="grid grid-cols-2 gap-2">
        {INSTRUCTOR_PAID_METHODS.map((option) => (
          <label
            key={option.value}
            className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3 transition-colors ${
              method === option.value ? 'border-primary bg-primary/5' : 'border-edge hover:bg-surface2'
            }`}
          >
            <input
              type="radio"
              name={`${idPrefix}-method`}
              value={option.value}
              checked={method === option.value}
              onChange={() => onMethodChange(option.value)}
              className="border-edge-strong text-primary focus:ring-primary"
            />
            <span className="text-sm text-tx-primary">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
    <div>
      <label htmlFor={`${idPrefix}-date`} className="mb-1 block text-sm font-medium text-tx-primary">
        Date paid
      </label>
      <input
        id={`${idPrefix}-date`}
        type="date"
        value={paidOn}
        max={today}
        onChange={(e) => onPaidOnChange(e.target.value)}
        className="min-h-[44px] w-full rounded-lg border border-edge bg-surface px-3 text-sm text-tx-primary focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
      />
    </div>
  </div>
);
