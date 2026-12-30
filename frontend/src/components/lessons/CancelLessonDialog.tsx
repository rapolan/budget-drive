import React, { useState } from 'react';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { windowChoice } from '@/components/common/windowLook';
import { useSendOnce } from '@/hooks/useSendOnce';
import { CANCEL_REASONS, type CancelReason } from '@/utils/cancelReasons';

interface CancelLessonDialogProps {
  studentName: string;
  // Already-resolved display text for the lesson's day and time.
  when: string;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  // Free again once what it returns is done, so a double press sends once.
  onConfirm: (reason: CancelReason) => void | Promise<void>;
}

const HINTS: Record<CancelReason, string> = {
  student_requested: "The school's late-cancellation fee applies if it's inside the fee window.",
  instructor_or_school: 'The student is not charged a fee.',
};

/**
 * The instructor's cancel step (docs/ARCHITECTURE.md §71): a reason is
 * required before the lesson can be cancelled, and decides the fee -
 * "Student asked to cancel" keeps the late-cancellation rule, "Instructor /
 * school cancelled" never charges the student. The office's cancel is
 * unchanged (a plain confirm, no reason).
 */
export const CancelLessonDialog: React.FC<CancelLessonDialogProps> = ({
  studentName,
  when,
  pending,
  error,
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState<CancelReason | null>(null);
  const sendOnce = useSendOnce();

  return (
    <GlassWindow
      title="Cancel lesson"
      closeLabel="Close the cancel dialog"
      onClose={onClose}
      saving={pending}
      dirty={reason !== null}
      onSubmit={(e) => {
        e.preventDefault();
        if (reason) sendOnce(async () => onConfirm(reason));
      }}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Keep lesson
          </Button>
          <Button type="submit" variant="destructive" disabled={!reason} loading={pending}>
            Cancel lesson
          </Button>
        </>
      }
    >
      <WindowCard className="!text-tx-primary">
        {studentName} · {when}
      </WindowCard>
      <WindowCard>
        <fieldset>
          <legend className="mb-2 font-semibold text-tx-primary">Why is this lesson cancelled?</legend>
          <div className="space-y-2">
            {CANCEL_REASONS.map((option) => (
              <label key={option.value} className={`!items-start !py-3 ${windowChoice(reason === option.value)}`}>
                <input
                  type="radio"
                  name="cancel-reason"
                  value={option.value}
                  checked={reason === option.value}
                  onChange={() => setReason(option.value)}
                  className="h-5 w-5 shrink-0 accent-primary focus:outline-none"
                />
                <span>
                  <span className="block font-semibold text-tx-primary">{option.label}</span>
                  <span className="block text-sm text-tx-secondary">{HINTS[option.value]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </WindowCard>
      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
