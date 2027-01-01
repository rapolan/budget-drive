import React from 'react';
import { WindowCard } from '@/components/common/GlassWindow';
import { useTenant } from '@/contexts/TenantContext';
import { calculateAge } from '@/utils/age';
import { studentName } from '@/utils/studentCards';
import { adultEmailProblem, defaultHoursOf, hoursOnFile, hoursProblem } from '@/utils/studentRules';
import { toDateOnlyString } from '@/utils/timeFormat';
import { Field, Group } from './fields';
import { PanelForm, PanelShell } from './PanelShell';
import type { PanelProps } from './StudentEditPanel';
import { useEditForm } from './useEditForm';
import { useLeaving } from '@/hooks/useLeaving';
import { useSaveStudent } from './useSaveStudent';

const day = (date: string | Date | null | undefined) => (date ? toDateOnlyString(date) : '');

export const PermitPanel: React.FC<PanelProps> = ({ student, today, held, back, fallbackRef, onClose, onSaved }) => {
  const { settings } = useTenant();
  const form = useEditForm({
    onFile: {
      dateOfBirth: day(student.dateOfBirth),
      learnerPermitNumber: student.learnerPermitNumber ?? '',
      learnerPermitIssueDate: day(student.learnerPermitIssueDate),
      learnerPermitExpiration: day(student.learnerPermitExpiration),
      hoursRequired: String(hoursOnFile(student, defaultHoursOf(settings))),
    },
    check: (values, changed) => ({
      // Only about what changed, as on the server: nobody is stopped by what was on file already.
      dateOfBirth: (changed.includes('dateOfBirth') && adultEmailProblem(student.email, (calculateAge(values.dateOfBirth, today) ?? 0) >= 18)) || undefined,
      hoursRequired: (changed.includes('hoursRequired') && hoursProblem(values.hoursRequired)) || undefined,
    }),
    send: useSaveStudent(student),
    fieldOf: (said, changed) => {
      if (/training hours|enrollment|program/i.test(said)) return 'hoursRequired';
      if (/on or before/i.test(said)) return changed.includes('learnerPermitExpiration') ? 'learnerPermitExpiration' : 'learnerPermitIssueDate';
      if (/^permit issue/i.test(said)) return 'learnerPermitIssueDate';
      if (/^permit exp/i.test(said)) return 'learnerPermitExpiration';
      return /^(email|date of birth)/i.test(said) ? 'dateOfBirth' : undefined;
    },
    onDone: (sent) => (sent ? onSaved('Permit and DMV saved') : onClose()),
  });
  const leaving = useLeaving({ dirty: form.dirty, saving: form.saving, onClose, held, back, fallbackRef });
  return (
    <PanelShell label="Edit permit and DMV" leaving={leaving} dirty={form.dirty} saving={form.saving} fallbackRef={fallbackRef}>
      <PanelForm title="Permit and DMV" of={studentName(student)} formRef={form.formRef} onSubmit={form.submit} onCancel={leaving.close} saving={form.saving} problem={form.problem}>
        <WindowCard>
          <Field label="Birth date" type="date" {...form.field('dateOfBirth')} />
        </WindowCard>
        <Group name="Learner's permit">
          <Field label="Permit number" autoCapitalize="characters" {...form.field('learnerPermitNumber')} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Issue date" type="date" {...form.field('learnerPermitIssueDate')} />
            <Field label="Expiration" type="date" {...form.field('learnerPermitExpiration')} />
          </div>
        </Group>
        <WindowCard>
          <Field label="Training hours" inputMode="decimal" hint="Behind the wheel, for the whole program." {...form.field('hoursRequired')} />
        </WindowCard>
      </PanelForm>
    </PanelShell>
  );
};
