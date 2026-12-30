import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { lessonsApi } from '@/api';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { INSTRUCTOR_NOTE_MAX } from '@/components/lessons/CompleteLessonDialog';
import { NoteHistory, useNoteHistory } from '@/components/lessons/NoteHistory';
import { AFTER_LESSON_NOTE_HINT } from '@/components/lessons/noteCopy';
import { useSendOnce } from '@/hooks/useSendOnce';
import type { Lesson } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';

/** The instructor's own note on a completed lesson (§72), while the server says it can still be edited. */
export const LessonNoteWindow: React.FC<{ lesson: Lesson; when: string; onClose: () => void }> = ({ lesson, when, onClose }) => {
  const before = lesson.instructorNote ?? '';
  const [note, setNote] = useState(before);
  const { versions } = useNoteHistory(lesson);
  const queryClient = useQueryClient();
  const sendOnce = useSendOnce();
  const save = useMutation({
    mutationFn: (text: string | null) => lessonsApi.updateInstructorNote(lesson.id, text),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['instructor-lessons'] });
      void queryClient.invalidateQueries({ queryKey: ['lesson-note-versions', lesson.id] });
      // "Last time" on the student's next lesson comes from there.
      void queryClient.invalidateQueries({ queryKey: ['instructor-students'] });
      onClose();
    },
  });

  return (
    <GlassWindow
      title={before ? 'Edit note' : 'Add note'}
      onClose={onClose}
      saving={save.isPending}
      dirty={note !== before}
      onSubmit={(event) => {
        event.preventDefault();
        sendOnce(() => save.mutateAsync(note.trim() || null));
      }}
      footer={<Button type="submit" loading={save.isPending}>Save note</Button>}
    >
      <WindowCard className="!text-tx-primary">{lesson.studentName || 'Unknown Student'} · {when}</WindowCard>
      <WindowCard>
        <label htmlFor="edit-after-lesson-note" className={WINDOW_LABEL}>Note for next time</label>
        <textarea
          id="edit-after-lesson-note"
          aria-describedby="edit-after-lesson-note-hint"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={INSTRUCTOR_NOTE_MAX}
          rows={4}
          className={WINDOW_FIELD}
        />
        <p id="edit-after-lesson-note-hint" className="mt-1.5 text-sm">{AFTER_LESSON_NOTE_HINT}</p>
      </WindowCard>
      {versions.length > 0 && !(versions.length === 1 && versions[0].kind === 'text') && (
        <WindowCard><NoteHistory lessonId={lesson.id} versions={versions} /></WindowCard>
      )}
      {save.isError && <WindowProblem>{apiErrorMessage(save.error, "Couldn't save the note. Try again.")}</WindowProblem>}
    </GlassWindow>
  );
};
