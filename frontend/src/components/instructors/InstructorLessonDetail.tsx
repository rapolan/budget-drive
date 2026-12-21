import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X, Clock, MapPin, FileText, Car, NotebookPen } from 'lucide-react';
import type { Lesson } from '@/types';
import { lessonsApi } from '@/api';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { Button } from '@/components/common';
import { INSTRUCTOR_NOTE_MAX } from '@/components/lessons/CompleteLessonDialog';
import { AFTER_LESSON_NOTE_HINT } from '@/components/lessons/noteCopy';
import { format12Hour, formatShortDate } from '@/utils/timeFormat';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { OwesYouLines } from './InstructorStudentFees';

interface InstructorLessonDetailProps {
  lesson: Lesson;
  studentName: string;
  // This instructor's own fee flags for the student (§72) - outstanding
  // ones show as "Owes you ..." lines.
  feeFlags?: FeeFlagForInstructor[];
  onClose: () => void;
}

// Lesson detail for the instructor "My Schedule" view - reuses data already
// fetched for the day, unlike the admin LessonModal (a full edit form that
// fetches the entire tenant's students/instructors/vehicles lists). The
// instructor can't edit the lesson itself; the only write here is their own
// after-lesson note, while the server says it is still editable (§72:
// completed, and within 7 days of being completed, in tenant time).
export const InstructorLessonDetail: React.FC<InstructorLessonDetailProps> = ({ lesson, studentName, feeFlags, onClose }) => {
  const queryClient = useQueryClient();
  const [editingNote, setEditingNote] = useState(false);
  const [draft, setDraft] = useState(lesson.instructorNote ?? '');

  // The student's previous after-lesson note (before this lesson) - only
  // returned for a student assigned to this instructor.
  const { data: lastNoteData } = useQuery({
    queryKey: ['last-completed-note', lesson.studentId, lesson.id],
    queryFn: () => lessonsApi.getLastCompletedNoteByStudent(lesson.studentId, lesson.id),
    // A student no longer assigned to this instructor is a 403 - nothing
    // to show, and nothing to retry.
    retry: false,
  });
  const lastNote = lastNoteData?.data;

  const saveNote = useMutation({
    mutationFn: (note: string | null) => lessonsApi.updateInstructorNote(lesson.id, note),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['instructor-lessons'] });
      setEditingNote(false);
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        className="bg-surface rounded-lg shadow-lg max-w-md w-full p-5 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="text-lg font-semibold text-tx-primary">{studentName}</h2>
            <OwesYouLines flags={feeFlags} />
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-surface2 text-tx-muted"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 text-sm">
          <div className="flex items-center gap-2 text-tx-secondary">
            <Clock className="h-4 w-4 text-tx-muted" />
            {format12Hour(lesson.startTime)} - {format12Hour(lesson.endTime)} ({lesson.duration} min)
          </div>
          {lesson.pickupAddress && (
            <div className="flex items-center gap-2 text-tx-secondary">
              <MapPin className="h-4 w-4 text-tx-muted" />
              {lesson.pickupAddress}
            </div>
          )}
          {lesson.vehicleId && (
            <div className="flex items-center gap-2 text-tx-secondary">
              <Car className="h-4 w-4 text-tx-muted" />
              Vehicle assigned
            </div>
          )}
          {lesson.notes && (
            <div className="flex items-start gap-2 text-tx-secondary">
              <FileText className="h-4 w-4 text-tx-muted mt-0.5" />
              <span>{lesson.notes}</span>
            </div>
          )}

          {lastNote?.instructorNote && (
            <div className="rounded-lg bg-surface2 px-3 py-2">
              <p className="text-xs font-medium text-tx-muted">Last lesson note · {formatShortDate(lastNote.date)}</p>
              <p className="text-tx-secondary whitespace-pre-wrap">{lastNote.instructorNote}</p>
            </div>
          )}

          {lesson.status === 'completed' && (
            <div className="rounded-lg border border-edge px-3 py-2 space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-tx-muted">
                <NotebookPen className="h-3.5 w-3.5" />
                After-lesson note
              </div>
              {editingNote ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = draft.trim();
                    saveNote.mutate(trimmed ? trimmed : null);
                  }}
                >
                  <label htmlFor="edit-after-lesson-note" className="sr-only">After-lesson note</label>
                  <textarea
                    id="edit-after-lesson-note"
                    aria-describedby="edit-after-lesson-note-hint"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    maxLength={INSTRUCTOR_NOTE_MAX}
                    rows={4}
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-tx-primary focus:border-primary focus:ring-primary"
                  />
                  <p id="edit-after-lesson-note-hint" className="text-xs text-tx-muted">
                    {AFTER_LESSON_NOTE_HINT}
                  </p>
                  {saveNote.isError && (
                    <p role="alert" className="text-xs text-status-danger-text">
                      {apiErrorMessage(saveNote.error, "Couldn't save the note. Try again.")}
                    </p>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button type="button" size="sm" variant="secondary" onClick={() => setEditingNote(false)} disabled={saveNote.isPending}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" loading={saveNote.isPending}>
                      Save note
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="text-tx-secondary whitespace-pre-wrap">
                    {lesson.instructorNote || <span className="text-tx-muted">No note.</span>}
                  </p>
                  {lesson.instructorNoteEditable && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setDraft(lesson.instructorNote ?? '');
                        saveNote.reset();
                        setEditingNote(true);
                      }}
                    >
                      {lesson.instructorNote ? 'Edit note' : 'Add note'}
                    </Button>
                  )}
                </>
              )}
            </div>
          )}

          <div className="pt-2 text-xs text-tx-muted capitalize">
            Status: {lesson.status.replace('_', ' ')}
          </div>
        </div>
      </div>
    </div>
  );
};
