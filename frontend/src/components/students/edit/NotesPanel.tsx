import React from 'react';
import { studentName } from '@/utils/studentCards';
import { WindowCard } from '@/components/common/GlassWindow';
import { TextField } from './fields';
import { PanelForm, PanelShell } from './PanelShell';
import type { PanelProps } from './StudentEditPanel';
import { useEditForm } from './useEditForm';
import { useLeaving } from '@/hooks/useLeaving';
import { useSaveStudent } from './useSaveStudent';

export const NotesPanel: React.FC<PanelProps> = ({ student, held, back, fallbackRef, onClose, onSaved }) => {
  const form = useEditForm({
    onFile: { notes: student.notes ?? '' },
    send: useSaveStudent(student),
    onDone: (sent) => (sent ? onSaved('Notes saved') : onClose()),
  });
  const leaving = useLeaving({ dirty: form.dirty, saving: form.saving, onClose, held, back, fallbackRef });
  return (
    <PanelShell label="Edit notes" leaving={leaving} dirty={form.dirty} saving={form.saving} fallbackRef={fallbackRef}>
      <PanelForm title="Notes" of={studentName(student)} formRef={form.formRef} onSubmit={form.submit} onCancel={leaving.close} saving={form.saving} problem={form.problem}>
        <WindowCard>
          <TextField label="Notes" {...form.field('notes')} />
        </WindowCard>
      </PanelForm>
    </PanelShell>
  );
};
