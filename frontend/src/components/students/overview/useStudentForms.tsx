import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Calendar, CircleSlash, DollarSign, Edit, GraduationCap, LogOut, Phone, Trash2 } from 'lucide-react';
import { guardiansApi } from '@/api';
import type { OverviewStudent, StudentNextStep } from '@/api/students';
import { ModalShell, type ActionMenuItem } from '@/components/common';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { GuardianModal } from '@/components/guardians/GuardianModal';
import { FocusTrap } from '@/components/home/FocusTrap';
import { LoadError } from '@/components/home/ListCard';
import { MarkLessonDialog, type MarkRequest } from '@/components/home/MarkLessonDialog';
import { PaymentHistoryModal } from '@/components/payments/PaymentHistoryModal';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { RefundCreditDialog } from '@/components/payments/RefundCreditDialog';
import { SmartBookingForm } from '@/components/scheduling/SmartBookingForm';
import { DeleteStudentDialog } from '@/components/students/DeleteStudentDialog';
import { DropStudentDialog } from '@/components/students/DropStudentDialog';
import { StudentModal, type GuardianPrefill } from '@/components/students/StudentModal';
import { WriteOffDialog } from '@/components/students/WriteOffDialog';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import type { Guardian, Lesson, LinkedStudent, Student } from '@/types';
import { cardView, completable, studentName, type Viewer } from '@/utils/studentCards';
import { bucketTimePreference } from '@/utils/timePreferenceBucket';
import { CallPanel } from './CallPanel';
import { FinishDialog } from './FinishDialog';

type LessonType = 'behind_wheel' | 'classroom' | 'observation' | 'road_test';
export type RecordTab = 'details' | 'progress' | 'enrollments';

/** What the booking form starts from. */
interface Prefill {
  prefilledInstructorId: string;
  prefilledDuration: number;
  prefilledLessonType: LessonType;
  prefilledTimePreference?: ReturnType<typeof bucketTimePreference>;
  prefilledPickupAddress: string;
}

/** One of these at a time; the record and a guardian can be open under them. */
export type Panel =
  | { kind: 'filters' }
  | { kind: 'call'; student: OverviewStudent; followUp: boolean }
  | { kind: 'pay' | 'fees' | 'drop' | 'delete' | 'payments' | 'refund' | 'writeOff'; student: Student }
  | { kind: 'finish'; student: Student; enrollmentId: string; program?: string }
  | { kind: 'book'; student: Student; from?: Prefill; moving?: Lesson }
  | { kind: 'lesson'; student: Student; lesson: Lesson }
  | { kind: 'mark'; student: Student; request: MarkRequest };

// The booking form offers these four; an older lesson can carry another one.
const LESSON_TYPES: readonly string[] = ['behind_wheel', 'classroom', 'observation', 'road_test'];
const from = (lesson: Lesson): Prefill => ({
  prefilledInstructorId: lesson.instructorId,
  // Numeric columns arrive as strings ("60.00"); the form adds with it.
  prefilledDuration: Number(lesson.duration),
  prefilledLessonType: (LESSON_TYPES.includes(lesson.lessonType) ? lesson.lessonType : 'behind_wheel') as LessonType,
  prefilledPickupAddress: lesson.pickupAddress || '',
});
const icon = 'h-4 w-4 shrink-0';

interface Options {
  pageRef: React.RefObject<HTMLElement | null>;
  today: string | null;
  viewer: Viewer;
  /** The student as the page has them now: after a save, their next reason. */
  findNow: (id: string) => OverviewStudent | undefined;
  /** "Open student" in the Call panel; absent for whoever can't, and on their own page. */
  onOpenStudent?: (id: string) => void;
  /** Everything is closed again: something may have been saved. */
  onClosed?: () => void;
  onDeleted?: () => void;
}

/**
 * Everything that opens over the Students page (§108) and over a student's own
 * page (§111): the forms and dialogs that exist, who may open them, and the "…"
 * menu. One place, so the two pages can't offer different things.
 */
export function useStudentForms({ pageRef, today, viewer, findNow, onOpenStudent, onClosed, onDeleted }: Options) {
  const queryClient = useQueryClient();
  const clock = useSchoolClock();
  const { canWrite, isManager } = viewer;
  // The payment form starts in its amount, also inside the dialog around it.
  const amountRef = useRef<HTMLInputElement | null>(null);

  const [panel, setPanel] = useState<Panel | null>(null);
  const [record, setRecord] = useState<{ student: Student | null; tab: RecordTab; prefill?: GuardianPrefill } | null>(null);
  const [guardian, setGuardian] = useState<{ guardian: Guardian | null } | null>(null);
  const [announcement, setAnnouncement] = useState('');

  // ---- Opening and closing -------------------------------------------------

  /** Who the panel is about, to give the focus back when it closes. */
  const about = useRef<{ opener: HTMLElement | null; studentId?: string }>({ opener: null });
  const anyOpen = Boolean(panel || record || guardian);
  const remember = (studentId?: string) => {
    if (!anyOpen) about.current = { opener: document.activeElement as HTMLElement | null, studentId };
  };
  const closed = useRef(onClosed);
  closed.current = onClosed;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !anyOpen) {
      const { opener, studentId } = about.current;
      const student = studentId && [...(pageRef.current?.querySelectorAll<HTMLElement>('[data-student]') ?? [])].find((el) => el.dataset.student === studentId);
      if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
      else (student || pageRef.current?.querySelector<HTMLElement>('h2') || pageRef.current)?.focus({ preventScroll: true });
      closed.current?.();
    }
    wasOpen.current = anyOpen;
  }, [anyOpen, pageRef]);

  const show = (next: Panel) => {
    remember('student' in next ? next.student.id : undefined);
    setPanel(next);
  };
  const close = () => setPanel(null);
  const openRecord = (student: Student | null, tab: RecordTab = 'details', prefill?: GuardianPrefill) => {
    remember(student?.id);
    setPanel(null);
    setRecord({ student, tab, prefill });
  };
  const openGuardian = (picked: Guardian | null) => {
    remember();
    setGuardian({ guardian: picked });
  };
  const guardianById = useMutation({
    mutationFn: (id: string) => guardiansApi.getById(id),
    onSuccess: ({ data }) => data && openGuardian(data),
  });

  /** From the record it starts from the student's last lesson; a card starts empty. */
  const bookLesson = (student: Student, last: Lesson | null) =>
    show({ kind: 'book', student, ...(last && { from: { ...from(last), prefilledTimePreference: bucketTimePreference(last.startTime) } }) });
  const moveLesson = (student: Student, lesson: Lesson) => show({ kind: 'book', student, from: from(lesson), moving: lesson });

  /** Guardian first: the name and the address come over, nothing of the brother or sister themselves. */
  const enrollAnother = (of: Guardian, primary: LinkedStudent | null) => {
    setGuardian(null);
    openRecord(null, 'details', {
      guardianId: of.id,
      lastName: of.lastName || primary?.lastName || undefined,
      addressLine1: primary?.addressLine1,
      addressLine2: primary?.addressLine2,
      city: primary?.city,
      state: primary?.state,
      zipCode: primary?.zipCode,
      emergencyContactFirstName: primary?.emergencyContactFirstName,
      emergencyContactLastName: primary?.emergencyContactLastName,
      emergencyContactPhone: primary?.emergencyContactPhone,
    });
  };

  // ---- What can be done with a student ----------------------------------------

  const finishItems = (student: OverviewStudent) => {
    const programs = completable(student);
    const both = Boolean(student.activeEnrollment && student.deEnrollment);
    return programs.map(({ enrollmentId, program }) => {
      const words = program === 'btw' ? 'behind the wheel' : 'driver education';
      return { enrollmentId, program: both ? words : undefined, key: `complete-${program}`, label: both ? `Mark ${words} complete` : 'Mark complete' };
    });
  };

  const step = (student: OverviewStudent, pressed: StudentNextStep) => {
    switch (pressed) {
      case 'call': return show({ kind: 'call', student, followUp: true });
      case 'pay': return show({ kind: student.reason?.code === 'fee' ? 'fees' : 'pay', student });
      case 'book': return bookLesson(student, null);
      case 'add': return openRecord(student, student.reason?.code === 'no_program' ? 'enrollments' : 'details');
      case 'finish': {
        const done = student.reason?.code === 'class_done' ? 'de' : 'btw';
        const item = finishItems(student).find((i) => i.key === `complete-${done}`);
        return item && show({ kind: 'finish', student, enrollmentId: item.enrollmentId, program: item.program });
      }
    }
  };

  /** Everything the old rows and cards could do that isn't the one button (the list is in §108). */
  const menuFor = (student: OverviewStudent): ActionMenuItem[] => [
    ...(canWrite
      ? [
          { key: 'edit', label: 'Edit', icon: <Edit className={icon} />, onSelect: () => openRecord(student) },
          { key: 'book', label: 'Book lesson', icon: <Calendar className={icon} />, onSelect: () => bookLesson(student, null) },
        ]
      : []),
    { key: 'contact', label: 'Call, text or email', icon: <Phone className={icon} />, onSelect: () => show({ kind: 'call', student, followUp: false }) },
    ...(isManager
      ? finishItems(student).map(({ key, label, enrollmentId, program }) => ({
          key, label, icon: <GraduationCap className={icon} />, onSelect: () => show({ kind: 'finish', student, enrollmentId, program }),
        }))
      : []),
    ...(canWrite && student.hasOutstandingFee
      ? [{ key: 'fees-paid', label: 'Mark fees paid', icon: <DollarSign className={icon} />, onSelect: () => show({ kind: 'fees', student }) }]
      : []),
    // The waive form, with its reason, is on the record.
    ...(isManager && student.hasOutstandingFee
      ? [{ key: 'waive', label: 'Waive fees', icon: <CircleSlash className={icon} />, onSelect: () => openRecord(student, 'progress') }]
      : []),
    ...(isManager && student.closeOutAvailable
      ? [{ key: 'close-out', label: 'Drop student', icon: <LogOut className={icon} />, onSelect: () => show({ kind: 'drop', student }) }]
      : []),
    ...(isManager
      ? [{ key: 'delete', label: 'Delete', icon: <Trash2 className={icon} />, destructive: true, onSelect: () => show({ kind: 'delete', student }) }]
      : []),
  ];

  // ---- The dialogs -------------------------------------------------------------

  const mode = isManager ? 'direct' : 'request';
  const dialogs = (
    <>
      {record && (
        <StudentModal
          student={record.student}
          onClose={() => setRecord(null)}
          onBookLesson={bookLesson}
          prefillFromGuardian={record.prefill}
          onViewGuardian={(id) => guardianById.mutate(id)}
          initialTab={record.tab}
          canCloseOut={isManager}
          canSeeMoney={viewer.canSeeMoney}
        />
      )}
      {guardian && <GuardianModal guardian={guardian.guardian} onClose={() => setGuardian(null)} onEnrollAnother={enrollAnother} />}

      {panel?.kind === 'call' && (
        <CallPanel
          student={findNow(panel.student.id) ?? panel.student}
          view={cardView(findNow(panel.student.id) ?? panel.student, today ?? '', viewer)}
          today={today ?? ''}
          followUp={panel.followUp}
          canWrite={canWrite}
          fallbackRef={pageRef}
          onClose={close}
          onSaved={(said) => {
            setAnnouncement(said);
            const now = findNow(panel.student.id);
            if (!panel.followUp || now?.nextStep !== 'call') close();
          }}
          onOpenStudent={onOpenStudent && (() => onOpenStudent(panel.student.id))}
        />
      )}
      {panel?.kind === 'pay' && (
        <FocusTrap label={`Take a payment from ${studentName(panel.student)}`} fallbackRef={pageRef} startRef={amountRef}>
          <div ref={(form) => void (amountRef.current = form?.querySelector('input') ?? null)}>
            <PaymentModal isOpen onClose={close} student={panel.student} />
          </div>
        </FocusTrap>
      )}
      {panel?.kind === 'payments' && (
        <FocusTrap label={`Payments of ${studentName(panel.student)}`} fallbackRef={pageRef}>
          <PaymentHistoryModal
            isOpen
            onClose={close}
            student={panel.student}
            // Archived: restore first (the Balance box's rule, §67).
            onRecordPayment={panel.student.archivedAt ? undefined : () => show({ kind: 'pay', student: panel.student })}
          />
        </FocusTrap>
      )}
      {panel?.kind === 'refund' && <RefundCreditDialog student={{ id: panel.student.id, fullName: panel.student.fullName }} onClose={close} mode={mode} />}
      {panel?.kind === 'writeOff' && (
        <WriteOffDialog student={{ id: panel.student.id, fullName: panel.student.fullName, owed: panel.student.balance?.owed ?? 0 }} onClose={close} mode={mode} />
      )}
      {panel?.kind === 'fees' && <MarkFeesPaidDialog studentId={panel.student.id} studentName={studentName(panel.student)} onClose={close} />}
      {panel?.kind === 'finish' && (
        <FinishDialog
          name={panel.student.fullName}
          enrollmentId={panel.enrollmentId}
          program={panel.program}
          fallbackRef={pageRef}
          onClose={close}
          onDone={() => {
            setAnnouncement(`${panel.student.fullName} marked complete`);
            close();
          }}
        />
      )}
      {panel?.kind === 'book' && (
        <ModalShell maxWidth="max-w-3xl">
          <FocusTrap label={`${panel.moving ? 'Reschedule' : 'Book'} a lesson for ${studentName(panel.student)}`} fallbackRef={pageRef}>
            <SmartBookingForm
              preselectedStudent={panel.student}
              existingLesson={panel.moving}
              {...panel.from}
              onBookingComplete={() => {
                queryClient.invalidateQueries({ queryKey: ['lessons'] });
                queryClient.invalidateQueries({ queryKey: ['availability'] });
                queryClient.invalidateQueries({ queryKey: ['students'] });
                // A new booking clears the student's no-show alert.
                queryClient.invalidateQueries({ queryKey: ['dashboard'] });
                setAnnouncement(panel.moving ? 'Lesson rescheduled' : 'Lesson booked');
                close();
              }}
              onCancel={close}
            />
          </FocusTrap>
        </ModalShell>
      )}
      {panel?.kind === 'mark' && (
        <MarkLessonDialog
          {...panel.request}
          clock={clock}
          fallbackRef={pageRef}
          onClose={close}
          onMarked={() => {
            setAnnouncement('Lesson saved');
            close();
          }}
        />
      )}
      <DeleteStudentDialog
        student={panel?.kind === 'delete' ? panel.student : null}
        onClose={close}
        onDeleted={onDeleted}
        onOpenStudentRecord={(student) => openRecord(student, 'enrollments')}
        onCloseOut={isManager ? (student) => show({ kind: 'drop', student }) : undefined}
      />
      <DropStudentDialog student={panel?.kind === 'drop' ? panel.student : null} onClose={close} />
    </>
  );

  return {
    panel, anyOpen, announcement, dialogs, show, close, openRecord, openGuardian, bookLesson, moveLesson, step, menuFor,
    openGuardianById: (id: string) => guardianById.mutate(id),
    announce: setAnnouncement,
    /** A guardian who was asked for and didn't come. */
    problem: guardianById.isError && <LoadError what="This guardian" onRetry={() => guardianById.variables && guardianById.mutate(guardianById.variables)} />,
  };
}
