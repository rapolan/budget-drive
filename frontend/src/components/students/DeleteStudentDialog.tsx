import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { studentsApi } from '@/api';
import { ModalShell, Button } from '@/components/common';
import { FocusTrap } from '@/components/home/FocusTrap';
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
  const nowhere = useRef<HTMLElement>(null);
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
    // No place in the history: a deleted student's own page is replaced by the
    // list, and a place over it would leave that page behind (§116).
    <FocusTrap label={title} onEscape={busy ? undefined : onClose} fallbackRef={fallbackRef ?? nowhere} keepFocus>
    <ModalShell maxWidth="max-w-md">
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close delete dialog"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="px-6 py-5 space-y-4">
        {!blocked && (
          <p className="text-sm text-tx-secondary">
            Permanently delete this student? This can't be undone.
            <span className="mt-1 block font-medium text-tx-primary">{student.fullName}</span>
          </p>
        )}

        {blocked && (
          <div className="rounded-lg bg-status-warning-bg p-3 space-y-2">
            <p className="text-sm text-status-warning-text">{blocked.message}</p>
            {blocked.canCloseOut && onCloseOut && (
              <p className="text-sm text-status-warning-text">
                If this student is leaving, drop them instead: their records are kept, upcoming lessons are
                cancelled and the reason is recorded.
              </p>
            )}
            {!blocked.canArchive && !(blocked.canCloseOut && onCloseOut) && (
              <p className="text-sm text-status-warning-text">{CANNOT_ARCHIVE_GUIDANCE}</p>
            )}
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">{error}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            {blocked ? 'Close' : 'Cancel'}
          </Button>
          {!blocked && (
            <Button
              type="button"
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
              type="button"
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
              type="button"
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
              type="button"
              onClick={() => {
                onClose();
                onOpenStudentRecord(student);
              }}
            >
              Open student record
            </Button>
          )}
        </div>
      </div>
    </ModalShell>
    </FocusTrap>
  );
};
