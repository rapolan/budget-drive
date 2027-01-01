import React, { useId, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { enrollmentsApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { BackPlaces } from '@/components/common/BackPlaces';
import { WindowCard } from '@/components/common/GlassWindow';
import { Field, HoursStepper, OneOf, Tick } from '@/components/students/edit/fields';
import { PanelForm, PanelShell } from '@/components/students/edit/PanelShell';
import { useEditForm } from '@/components/students/edit/useEditForm';
import { useLeaving } from '@/hooks/useLeaving';
import type { ProofKind } from '@/types';
import { afterThisWords, hoursWords } from '@/utils/drivingHours';
import { PROOFS, SCHOOL_NAME_MAX } from '@/utils/hoursElsewhere';
import { studentName } from '@/utils/studentCards';
import { TRAINING_HOURS_MAX } from '@/utils/trainingHours';

/** As the server's validateOtherSchoolHours; the server checks again. */
const hoursProblem = (typed: string): string | undefined => {
  const hours = Number(typed);
  if (!typed.trim() || !Number.isFinite(hours)) return 'Enter the driving hours as a number.';
  if (hours <= 0) return 'The driving hours must be more than 0.';
  if (hours > TRAINING_HOURS_MAX) return `The driving hours can be at most ${TRAINING_HOURS_MAX}.`;
  return Number.isInteger(hours * 4) ? undefined : 'Enter quarter hours, for example 1.75.';
};

/** Driving hours the student did at another school, with proof (docs/ARCHITECTURE.md §123). */
export const HoursElsewhereSheet: React.FC<{
  student: OverviewStudent;
  enrollmentId: string;
  today: string;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onSaved: (words: string) => void;
}> = ({ student, enrollmentId, today, fallbackRef, onClose, onSaved }) => {
  const queryClient = useQueryClient();
  const reminder = useId();
  const form = useEditForm({
    onFile: { schoolName: '', hours: '2', proofDate: '', proofKind: '', proofSeen: false as boolean },
    check: (values) => ({
      schoolName: values.schoolName.trim() ? undefined : "Enter the school's name.",
      hours: hoursProblem(values.hours),
      proofDate: !values.proofDate ? 'Enter the date on the proof.' : values.proofDate > today ? "The date on the proof can't be in the future." : undefined,
      proofKind: values.proofKind ? undefined : 'Choose the proof.',
      proofSeen: values.proofSeen ? undefined : 'Tick this when you have seen the proof and a copy is in your files.',
    }),
    send: async (values) => {
      const hours = Number(values.hours);
      await enrollmentsApi.addOtherSchoolHours(enrollmentId, {
        schoolName: values.schoolName.trim(), hours, proofDate: values.proofDate, proofKind: values.proofKind as ProofKind, proofSeen: values.proofSeen,
      });
      // The page under the form has the new numbers when it closes.
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      return hours;
    },
    fieldOf: (said) =>
      /school's name/i.test(said) ? 'schoolName'
      : /driving hours/i.test(said) ? 'hours'
      : /date on the proof/i.test(said) ? 'proofDate'
      : /choose the proof/i.test(said) ? 'proofKind'
      : /tick the box/i.test(said) ? 'proofSeen'
      : undefined,
    onDone: (hours) => onSaved(`${hoursWords(hours)} added`),
  });
  const held = useRef(false);
  const back = useRef(() => {});
  const leaving = useLeaving({ dirty: form.dirty, saving: form.saving, onClose, held, back, fallbackRef });

  const { values } = form;
  const hours = hoursProblem(values.hours) ? null : Number(values.hours);
  const progress = student.progress;
  return (
    <PanelShell label="Hours from another school" leaving={leaving} dirty={form.dirty} saving={form.saving} places={<BackPlaces places={1} held={held} back={back} />} fallbackRef={fallbackRef}>
      <PanelForm
        title="Hours from another school" of={studentName(student)} save={hours === null ? 'Add hours' : `Add ${hoursWords(hours)}`}
        formRef={form.formRef} onSubmit={form.submit} onCancel={leaving.close} saving={form.saving} problem={form.problem}
      >
        <WindowCard className="space-y-4">
          <Field label="School" maxLength={SCHOOL_NAME_MAX} autoCapitalize="words" {...form.field('schoolName')} />
          <div>
            <div className="flex flex-wrap gap-3">
              <HoursStepper label="Driving hours" describedBy={reminder} className="flex-1 basis-[10.75rem]" {...form.field('hours')} />
              <Field label="Date on the proof" type="date" className="flex-1 basis-[9.375rem]" {...form.field('proofDate')} />
            </div>
            <p id={reminder} className="mt-1.5">Count 2 hours a day at most. Watching another driver doesn&apos;t count.</p>
          </div>
          <OneOf label="Proof" options={PROOFS.map(({ kind, word }) => ({ value: kind, word }))} {...form.field('proofKind')} />
          <Tick {...form.field('proofSeen')} checked={values.proofSeen} onChange={(ticked) => form.set('proofSeen', ticked)}>
            I have seen the proof and a copy is in our files
          </Tick>
        </WindowCard>
        <WindowCard role="status" className="font-semibold !text-tx-primary empty:hidden">
          {hours !== null && progress?.track === 'hours' && afterThisWords(progress, hours)}
        </WindowCard>
      </PanelForm>
    </PanelShell>
  );
};
