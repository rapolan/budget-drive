import React, { useState } from 'react';
import { X } from 'lucide-react';
import { Button, ModalShell } from '@/components/common';
import { CANCEL_REASONS, type CancelReason } from '@/utils/cancelReasons';

interface CancelLessonDialogProps {
  studentName: string;
  // Already-resolved display text for the lesson's day and time.
  when: string;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (reason: CancelReason) => void;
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

  return (
    <ModalShell maxWidth="max-w-md" solid>
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">Cancel lesson</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close the cancel dialog"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <form
        className="space-y-4 px-6 py-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason) onConfirm(reason);
        }}
      >
        <p className="text-sm text-tx-secondary">
          {studentName} · {when}
        </p>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-tx-primary">Why is this lesson cancelled?</legend>
          <div className="space-y-2">
            {CANCEL_REASONS.map((option) => (
              <label
                key={option.value}
                className={`flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                  reason === option.value ? 'border-primary bg-primary/5' : 'border-edge hover:bg-surface2'
                }`}
              >
                <input
                  type="radio"
                  name="cancel-reason"
                  value={option.value}
                  checked={reason === option.value}
                  onChange={() => setReason(option.value)}
                  className="mt-0.5 border-edge-strong text-primary focus:ring-primary"
                />
                <span>
                  <span className="block text-sm font-medium text-tx-primary">{option.label}</span>
                  <span className="block text-xs text-tx-muted">{HINTS[option.value]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {error && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">{error}</p>
          </div>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Keep lesson
          </Button>
          <Button type="submit" variant="destructive" disabled={!reason} loading={pending}>
            Cancel lesson
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
