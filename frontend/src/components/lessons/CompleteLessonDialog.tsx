import React, { useState } from 'react';
import { X } from 'lucide-react';
import { Button, ModalShell } from '@/components/common';
import { AFTER_LESSON_NOTE_HINT } from './noteCopy';

/** Same limit the server enforces on the after-lesson note. */
export const INSTRUCTOR_NOTE_MAX = 2000;

interface CompleteLessonDialogProps {
  studentName: string;
  // Already-resolved display text for the lesson's day and time.
  when: string;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  // An empty note is sent as null - the note is optional.
  onConfirm: (note: string | null) => void;
}

/**
 * The instructor's complete step (docs/ARCHITECTURE.md §72): confirms the
 * lesson and takes an optional after-lesson note. The note is the
 * instructor's own (lessons.instructor_note), separate from the office's
 * booking note, and can be edited for 7 days after the lesson is completed.
 * The office's complete is unchanged (a plain confirm, no note).
 */
export const CompleteLessonDialog: React.FC<CompleteLessonDialogProps> = ({
  studentName,
  when,
  pending,
  error,
  onClose,
  onConfirm,
}) => {
  const [note, setNote] = useState('');

  return (
    <ModalShell maxWidth="max-w-md" solid>
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">Complete lesson</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close the complete dialog"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <form
        className="space-y-4 px-6 py-5"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = note.trim();
          onConfirm(trimmed ? trimmed : null);
        }}
      >
        <p className="text-sm text-tx-secondary">
          {studentName} · {when}
        </p>
        <div>
          <label htmlFor="after-lesson-note" className="mb-1 block text-sm font-medium text-tx-primary">
            After-lesson note <span className="font-normal text-tx-muted">(optional)</span>
          </label>
          <textarea
            id="after-lesson-note"
            aria-describedby="after-lesson-note-hint"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={INSTRUCTOR_NOTE_MAX}
            rows={4}
            placeholder="What went well, what to practise next time"
            className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-tx-primary focus:border-primary focus:ring-primary"
          />
          <p id="after-lesson-note-hint" className="mt-1 text-xs text-tx-muted">
            {AFTER_LESSON_NOTE_HINT} You can edit this for 7 days.
          </p>
        </div>
        {error && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">{error}</p>
          </div>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            Not yet
          </Button>
          <Button type="submit" loading={pending}>
            Mark completed
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
