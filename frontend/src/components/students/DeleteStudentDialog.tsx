import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { studentsApi } from '@/api';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import type { Student } from '@/types';
import { apiErrorCode, apiErrorMessage, apiErrorMeta } from '@/utils/apiErrorMessage';
import { useSendOnce } from '@/hooks/useSendOnce';

// Stable codes from studentService.deleteStudent's 409 (docs/ARCHITECTURE.md §66).
const CAN_ARCHIVE = 'STUDENT_HAS_RECORDS_CAN_ARCHIVE';
const CANNOT_ARCHIVE = 'STUDENT_HAS_RECORDS_CANNOT_ARCHIVE';

export const CANNOT_ARCHIVE_GUIDANCE =
  "This student has records that must be kept, so they can't be deleted or archived yet. " +
  "If they've stopped training, open the student and Withdraw their enrollment (the reason is recorded). " +
  'If this is a duplicate, contact support.';

interface DeleteStudentDialogProps {
  student: Student | null;
  onClose: () => void;
  // After a delete that worked, before onClose.
  onDeleted?: () => void;
  // Opens the student's record on the Enrollments tab, where the existing
  // Withdraw flow lives.
  onOpenStudentRecord: (student: Student) => void;
  // Opens Drop student (§67; internally close-out) for this student.
  // Offered only when the server says a drop is possible (meta.canCloseOut).
  onCloseOut?: (student: Student) => void;
  /** Gets the focus when the button that opened the dialog is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

// The 409's structured detail (docs/ARCHITECTURE.md §66, §67): what blocks
// the delete, and which next steps will work.
interface DeleteBlockedMeta {
  blockers?: { kind: string; count: number }[];
  canArchive?: boolean;
  canCloseOut?: boolean;
}

type Blocked = { message: string; canArchive: boolean; canCloseOut: boolean };

/**
 * Delete a student - permanent, and only possible for a student with no
 * history (a typo or empty duplicate). The server refuses any student with
 * records with a 409; this dialog shows its message and offers the one next
 * step that will actually work: "Archive instead" when the server says the
 * student can be archived, otherwise the Withdraw guidance. It never shows
 * a button that would fail, and never fails silently.
 */
export const DeleteStudentDialog: React.FC<DeleteStudentDialogProps> = ({
  student,
  onClose,
  onDeleted,
  onOpenStudentRecord,
  onCloseOut,
  fallbackRef,
}) => {
  const queryClient = useQueryClient();
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBlocked(null);
    setError(null);
  }, [student?.id]);

  const sendOnce = useSendOnce();
  const deleteMutation = useMutation({
    mutationFn: (id: string) => studentsApi.delete(id),
    onSuccess: () => {
      onDeleted?.();
      queryClient.invalidateQueries({ queryKey: ['students'] });
      onClose();
    },
    onError: (err: unknown) => {
      const code = apiErrorCode(err);
      const message = apiErrorMessage(err, 'Could not delete this student. Please try again.');
      if (code === CAN_ARCHIVE || code === CANNOT_ARCHIVE) {
        const meta = apiErrorMeta<DeleteBlockedMeta>(err);
        setBlocked({ message, canArchive: code === CAN_ARCHIVE, canCloseOut: meta?.canCloseOut === true });
      } else {
        setError(message);
      }
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => studentsApi.archive(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['archive'] });
      onClose();
    },
    onError: (err: unknown) => {
      setError(apiErrorMessage(err, 'Could not archive this student. Please try again.'));
    },
  });

  if (!student) return null;

  const busy = deleteMutation.isPending || archiveMutation.isPending;

  const title = blocked ? "This student can't be deleted" : 'Delete student';

  return (
    <GlassWindow
      title={title}
      closeLabel="Close delete dialog"
      onClose={onClose}
      saving={busy}
      fallbackRef={fallbackRef}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {blocked ? 'Close' : 'Cancel'}
          </Button>
          {!blocked && (
            <Button
              variant="destructive"
              loading={deleteMutation.isPending}
              disabled={busy}
              onClick={() => {
                setError(null);
                sendOnce(() => deleteMutation.mutateAsync(student.id));
              }}
            >
              Delete permanently
            </Button>
          )}
          {blocked?.canArchive && (
            <Button
              loading={archiveMutation.isPending}
              disabled={busy}
              onClick={() => {
                setError(null);
                sendOnce(() => archiveMutation.mutateAsync(student.id));
              }}
            >
              Archive instead
            </Button>
          )}
          {blocked?.canCloseOut && onCloseOut && (
            <Button
              disabled={busy}
              onClick={() => {
                onClose();
                onCloseOut(student);
              }}
            >
              Drop instead
            </Button>
          )}
          {blocked && !blocked.canArchive && !(blocked.canCloseOut && onCloseOut) && (
            <Button
              onClick={() => {
                onClose();
                onOpenStudentRecord(student);
              }}
            >
              Open student record
            </Button>
          )}
        </>
      }
    >
      {!blocked && (
        <WindowCard>
          Permanently delete this student? This can't be undone.
          <span className="mt-1 block font-semibold text-tx-primary">{student.fullName}</span>
        </WindowCard>
      )}
      {blocked && (
        <WindowCard className="space-y-2 !bg-status-warning-bg !text-status-warning-text">
          <p>{blocked.message}</p>
          {blocked.canCloseOut && onCloseOut && (
            <p>
              If this student is leaving, drop them instead: their records are kept, upcoming lessons are cancelled and
              the reason is recorded.
            </p>
          )}
          {!blocked.canArchive && !(blocked.canCloseOut && onCloseOut) && <p>{CANNOT_ARCHIVE_GUIDANCE}</p>}
        </WindowCard>
      )}
      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
