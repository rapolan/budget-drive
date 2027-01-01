import React from 'react';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard } from '@/components/common/GlassWindow';
import { CloseOutPanel } from '@/components/students/CloseOutPanel';
import { useFormDialog } from '@/hooks/useFormDialog';
import type { Student } from '@/types';
import type { Viewer } from '@/utils/studentCards';
import { studentName } from '@/utils/studentCards';
import { StudentPrograms } from './StudentPrograms';

/** "Edit programs" on a student's page (docs/ARCHITECTURE.md §135). */
export const ProgramsWindow: React.FC<{
  student: Student;
  viewer: Viewer;
  /** Opens where the birth date is filled in, in place of this. */
  onBirthDate: () => void;
  onClose: () => void;
  fallbackRef: React.RefObject<HTMLElement | null>;
}> = ({ student, viewer, onBirthDate, onClose, fallbackRef }) => {
  // What is typed in a step, and what is being saved, its parts tell.
  const { close, leaveFor, form } = useFormDialog({ label: `Programs of ${student.fullName}`, dirty: false, saving: false, onClose, fallbackRef });
  return (
    <GlassWindow title="Programs" closeLabel="Close programs" line={studentName(student)} form={form} footer={<Button variant="secondary" className="w-full" onClick={close}>Close</Button>}>
      <StudentPrograms student={student} birthDate={{ label: 'Add the date of birth', go: () => leaveFor(onBirthDate) }} />
      <WindowCard className="empty:hidden">
        <CloseOutPanel
          studentId={student.id}
          closeOut={student.closeOut ?? null}
          hasMoneyHistory={viewer.canSeeMoney && student.balance?.hasMoneyHistory === true}
          archived={Boolean(student.archivedAt)}
          canManage={viewer.isManager}
        />
      </WindowCard>
    </GlassWindow>
  );
};
