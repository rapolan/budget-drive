import React, { useState } from 'react';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { useSendOnce } from '@/hooks/useSendOnce';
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
  // Free again once what it returns is done, so a double press sends once.
  onConfirm: (note: string | null) => void | Promise<void>;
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
  const sendOnce = useSendOnce();

  return (
    <GlassWindow
      title="Complete lesson"
      closeLabel="Close the complete dialog"
      onClose={onClose}
      saving={pending}
      dirty={note.trim() !== ''}
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = note.trim();
        sendOnce(async () => onConfirm(trimmed ? trimmed : null));
      }}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Not yet
          </Button>
          <Button type="submit" loading={pending}>
            Mark completed
          </Button>
        </>
      }
    >
      <WindowCard className="!text-tx-primary">
        {studentName} · {when}
      </WindowCard>
      <WindowCard>
        <label htmlFor="after-lesson-note" className={WINDOW_LABEL}>
          After-lesson note <span className="font-normal text-tx-secondary">(optional)</span>
        </label>
        <textarea
          id="after-lesson-note"
          aria-describedby="after-lesson-note-hint"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={INSTRUCTOR_NOTE_MAX}
          rows={4}
          placeholder="What went well, what to practise next time"
          className={WINDOW_FIELD}
        />
        <p id="after-lesson-note-hint" className="mt-1.5 text-sm">
          {AFTER_LESSON_NOTE_HINT} You can edit this for 7 days.
        </p>
      </WindowCard>
      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
