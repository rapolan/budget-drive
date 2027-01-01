import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, Calendar, ClipboardList, LogOut, PenLine, PhoneMissed, Trash2 } from 'lucide-react';
import { guardiansApi } from '@/api';
import type { OverviewStudent, StudentNextStep } from '@/api/students';
import { ToastContainer } from '@/components/common/ToastContainer';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { GuardianModal } from '@/components/guardians/GuardianModal';
import { LoadError } from '@/components/home/ListCard';
import { MarkLessonDialog, type MarkRequest } from '@/components/home/MarkLessonDialog';
import { PaymentHistoryModal } from '@/components/payments/PaymentHistoryModal';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { RefundCreditDialog } from '@/components/payments/RefundCreditDialog';
import { SmartBookingForm, type BookingStart } from '@/components/scheduling/SmartBookingForm';
import { DeleteStudentDialog } from '@/components/students/DeleteStudentDialog';
import { DropStudentDialog } from '@/components/students/DropStudentDialog';
import { StudentEditPanel, type EditPart } from '@/components/students/edit/StudentEditPanel';
import { FinishWindow } from '@/components/students/finish/FinishWindow';
import type { MenuRow, MenuTask, StudentMenuContent } from '@/components/students/menu/StudentMenu';
import { ProgramsWindow } from '@/components/students/programs/ProgramsWindow';
import { StudentModal, type GuardianPrefill } from '@/components/students/StudentModal';
import { WriteOffDialog } from '@/components/students/WriteOffDialog';
import { useBackCloses } from '@/hooks/useBackCloses';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { useToast } from '@/hooks/useToast';
import type { Guardian, Lesson, LinkedStudent, OtherSchoolHours, Student } from '@/types';
import { FINISH } from '@/utils/finishWords';
import { focusedOnStart } from '@/utils/startOfPage';
import { cardView, completable, completedWords, dollars, feeKindWords, studentName, type CardView, type Viewer } from '@/utils/studentCards';
import { CallPanel } from './CallPanel';
import { HoursElsewhereSheet } from './HoursElsewhereSheet';
import { MarkStudentLessons } from './MarkStudentLessons';
import { RemoveHoursDialog } from './RemoveHoursDialog';

export type RecordTab = 'details' | 'progress' | 'enrollments';

/** One of these at a time; the record and a guardian can be open under them. */
export type Panel =
  | { kind: 'filters' }
  | { kind: 'call'; student: OverviewStudent; followUp: boolean }
  | { kind: 'pay' | 'fees' | 'drop' | 'delete' | 'payments' | 'refund' | 'writeOff'; student: Student }
  | { kind: 'programs'; student: Student }
  | { kind: 'finish'; student: Student; enrollmentId: string }
  | { kind: 'addHours'; student: OverviewStudent; enrollmentId: string }
  | { kind: 'removeHours'; student: OverviewStudent; enrollmentId: string; entry: OtherSchoolHours }
  | { kind: 'book'; student: Student; start: BookingStart }
  | { kind: 'lesson'; student: Student; lesson: Lesson }
  | { kind: 'mark'; student: Student; request: MarkRequest }
  | { kind: 'markAll'; student: OverviewStudent };

/** Where the hours are done it is the same word as on the other buttons; for an adult and for driver education it is what it was. */
const finishLabel = (student: OverviewStudent, key: string) => (key === 'complete-btw' && student.progress?.track === 'hours' ? FINISH : 'Mark complete');
const isArchived = (student: OverviewStudent) => Boolean(student.archivedAt) || student.lifecycleStatus === 'archived';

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

  const [panel, setPanel] = useState<Panel | null>(null);
  const [record, setRecord] = useState<{ student: Student | null; tab: RecordTab; prefill?: GuardianPrefill } | null>(null);
  const [guardian, setGuardian] = useState<{ guardian: Guardian | null } | null>(null);
  const leaveRecord = useRef<((then: () => void) => void) | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const { toasts, removeToast, success } = useToast();
  /** One part of the record in its own panel (§112). The phone's Back closes it, or asks. */
  const [part, setPart] = useState<{ student: Student; addGuardian?: boolean } | null>(null);
  const held = useRef(false);
  const back = useRef(() => {});
  const editing = useBackCloses<EditPart>(held, { onHeld: () => back.current() });
  const open = editing.open && part ? { ...part, part: editing.open } : null;

  // ---- Opening and closing -------------------------------------------------

  /** Who the panel is about, to give the focus back when it closes. */
  const about = useRef<{ opener: HTMLElement | null; studentId?: string }>({ opener: null });
  const anyOpen = Boolean(panel || record || guardian || open);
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
      if (focusedOnStart()) {
        // A lesson was booked or moved: the heading has the focus (§120).
      } else if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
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
  const openPart = (student: Student, which: EditPart, more: { addGuardian?: boolean } = {}) => {
    remember(student.id);
    setPanel(null);
    setPart({ student, ...more });
    editing.show(which);
  };
  const openGuardian = (picked: Guardian | null) => {
    remember();
    setGuardian({ guardian: picked });
  };
  const guardianById = useMutation({
    mutationFn: (id: string) => guardiansApi.getById(id),
    onSuccess: ({ data }) => data && openGuardian(data),
  });

  /** From the record it starts with the length and the address of the student's last lesson, never with who taught it (§130); a card starts empty. */
  const bookLesson = (student: Student, last: Lesson | null) => show({ kind: 'book', student, start: { lastLesson: last } });
  const moveLesson = (student: Student, lesson: Lesson) => show({ kind: 'book', student, start: { existingLesson: lesson } });

  /** Guardian first: the name and the address come over, nothing of the brother or sister themselves. */
  const enrollAnother = (of: Guardian, primary: LinkedStudent | null) => {
    setGuardian(null);
    const prefill = {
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
    };
    // From a guardian opened over a student's form: that one is left for it.
    const enroll = () => openRecord(null, 'details', prefill);
    if (leaveRecord.current) leaveRecord.current(enroll);
    else enroll();
  };

  // ---- What can be done with a student ----------------------------------------

  const finishItems = (student: OverviewStudent) => {
    const programs = completable(student);
    const both = Boolean(student.activeEnrollment && student.deEnrollment);
    return programs.map(({ enrollmentId, program }) => {
      const words = program === 'btw' ? 'behind the wheel' : 'driver education';
      return { enrollmentId, program: both ? words : undefined, key: `complete-${program}` };
    });
  };

  const step = (student: OverviewStudent, pressed: StudentNextStep) => {
    switch (pressed) {
      case 'mark': {
        const [lesson, ...more] = student.lessonsToMark ?? [];
        if (!lesson) return;
        if (more.length > 0) return show({ kind: 'markAll', student });
        return show({ kind: 'mark', student, request: { lesson: { ...lesson, studentId: student.id, student: studentName(student), instructor: lesson.instructorName ?? '' } } });
      }
      case 'call': return show({ kind: 'call', student, followUp: true });
      case 'pay': return show({ kind: student.reason?.code === 'fee' ? 'fees' : 'pay', student });
      case 'book': return bookLesson(student, null);
      case 'add':
        if (student.reason?.code === 'no_birth_date') return openPart(student, 'permit');
        if (student.reason?.code === 'no_guardian') return openPart(student, 'contact', { addGuardian: true });
        return show({ kind: 'programs', student });
      case 'finish': {
        const program = student.reason?.code === 'class_done' ? student.deEnrollment : student.activeEnrollment;
        return program && show({ kind: 'finish', student, enrollmentId: program.id });
      }
    }
  };

  /**
   * The "…" menu (§126): what needs doing, what can be done, and leaving. `page`: on their
   * own page or beside the list, where Book has a button and the record knows whether it
   * can be archived; `onBook` when that button is "Finish program" now. In a list both are left to the menu.
   */
  const menuFor = (student: OverviewStudent, view: CardView, page?: { mayArchive: boolean; onBook?: () => void }): StudentMenuContent => {
    const programs = canWrite ? finishItems(student) : [];
    const tasks: MenuTask[] = programs.map(({ enrollmentId, program, key }) => ({
      key,
      tone: 'done',
      ...completedWords(student, key === 'complete-btw' ? 'btw' : 'de'),
      buttons: [{ label: finishLabel(student, key), name: programs.length > 1 ? `${finishLabel(student, key)}, ${program}` : undefined, run: () => show({ kind: 'finish', student, enrollmentId }) }],
    }));
    if (student.hasOutstandingFee && canWrite && viewer.canSeeMoney) {
      tasks.push({
        key: 'fee',
        tone: 'owed',
        title: `${dollars(Number(student.outstandingFeeAmount))} owed`,
        of: feeKindWords(student),
        buttons: [
          // The waive form, with its reason, is on the record.
          ...(isManager ? [{ label: 'Waive', run: () => openRecord(student, 'progress') }] : []),
          { label: 'Mark paid', run: () => show({ kind: 'fees', student }) },
        ],
      });
    }
    const edit = canWrite ? () => openPart(student, 'contact') : undefined;
    // Archived: the record is closed, and restored first (§67).
    const mayBook = !page && !isArchived(student) && !view.steps.some(({ step }) => step === 'book');
    const actions: MenuRow[] = [];
    if (edit) {
      if (mayBook) actions.push({ key: 'book', label: 'Book a lesson', icon: Calendar, run: () => bookLesson(student, null) });
      else if (page?.onBook) actions.push({ key: 'book', label: 'Book a lesson', icon: Calendar, run: page.onBook });
      actions.push({ key: 'edit', label: 'Edit contact info', icon: PenLine, run: edit });
      // All of the record at once, with what no panel has.
      actions.push({ key: 'record', label: 'Full record', icon: ClipboardList, run: () => openRecord(student) });
      // Where the next step is Call, dismissing it stands there.
      if (student.noShowAlert && student.nextStep !== 'call') actions.push({ key: 'no-show', label: 'No-show follow-up', icon: PhoneMissed, run: () => show({ kind: 'call', student, followUp: false }) });
      // Early archive and "Hold active" are in the form, where the record is.
      if (page?.mayArchive) actions.push({ key: 'archive', label: 'Archive or hold', icon: Archive, run: () => openRecord(student, 'progress') });
    }
    const leaving: MenuRow[] = [];
    if (isManager && student.closeOutAvailable) leaving.push({ key: 'drop', label: 'Drop student', icon: LogOut, run: () => show({ kind: 'drop', student }) });
    // The server's own answer, by the rule it deletes by.
    if (isManager && student.canDelete) leaving.push({ key: 'delete', label: 'Delete', icon: Trash2, run: () => show({ kind: 'delete', student }) });
    return { student, view, today: today ?? '', tasks, actions, leaving, onEditContact: edit };
  };

  // ---- The dialogs -------------------------------------------------------------

  const mode = isManager ? 'direct' : 'request';
  /** On the screen, and read out. Long enough for two sentences. */
  const say = (words: string) => void success(words, undefined, 8000);
  const done = (words: string) => {
    success(words);
    close();
  };
  const dialogs = (
    <>
      {record && (
        <StudentModal
          key={record.student?.id ?? record.prefill?.guardianId ?? 'new'}
          student={record.student}
          fallbackRef={pageRef}
          leaveRef={leaveRecord}
          onClose={() => setRecord(null)}
          onBookLesson={bookLesson}
          prefillFromGuardian={record.prefill}
          onViewGuardian={(id) => guardianById.mutate(id)}
          initialTab={record.tab}
          canCloseOut={isManager}
          canSeeMoney={viewer.canSeeMoney}
        />
      )}
      {open && (
        <StudentEditPanel
          key={`${open.student.id}-${open.part}`}
          student={findNow(open.student.id) ?? open.student}
          part={open.part}
          addGuardian={open.addGuardian}
          today={today ?? ''}
          held={held}
          back={back}
          fallbackRef={pageRef}
          onClose={editing.close}
          onSaved={(words) => {
            success(words);
            editing.close();
          }}
        />
      )}
      {guardian && <GuardianModal guardian={guardian.guardian} onClose={() => setGuardian(null)} onEnrollAnother={enrollAnother} fallbackRef={pageRef} />}

      {panel?.kind === 'call' && (
        <CallPanel
          student={findNow(panel.student.id) ?? panel.student}
          view={cardView(findNow(panel.student.id) ?? panel.student, today ?? '', viewer)}
          today={today ?? ''}
          followUp={panel.followUp}
          canWrite={canWrite}
          fallbackRef={pageRef}
          onClose={close}
          onSaved={(words) => {
            say(words);
            close();
          }}
          onOpenStudent={onOpenStudent && (() => onOpenStudent(panel.student.id))}
        />
      )}
      {panel?.kind === 'pay' && (
        <PaymentModal isOpen onClose={close} student={panel.student} fallbackRef={pageRef} />
      )}
      {panel?.kind === 'payments' && (
        <PaymentHistoryModal
          isOpen
          onClose={close}
          student={panel.student}
          // Archived: restore first (the Balance box's rule, §67).
          onRecordPayment={panel.student.archivedAt ? undefined : () => show({ kind: 'pay', student: panel.student })}
          fallbackRef={pageRef}
        />
      )}
      {panel?.kind === 'refund' && <RefundCreditDialog student={{ id: panel.student.id, fullName: panel.student.fullName }} onClose={close} mode={mode} />}
      {panel?.kind === 'writeOff' && (
        <WriteOffDialog student={{ id: panel.student.id, fullName: panel.student.fullName, owed: panel.student.balance?.owed ?? 0 }} onClose={close} mode={mode} />
      )}
      {panel?.kind === 'fees' && (
        <MarkFeesPaidDialog studentId={panel.student.id} studentName={studentName(panel.student)} onClose={close} fallbackRef={pageRef} />
      )}
      {panel?.kind === 'programs' && (
        <ProgramsWindow student={findNow(panel.student.id) ?? panel.student} viewer={viewer} fallbackRef={pageRef} onClose={close} onBirthDate={() => openPart(panel.student, 'permit')} />
      )}
      {panel?.kind === 'finish' && (
        <FinishWindow
          studentId={panel.student.id}
          name={studentName(panel.student)}
          enrollmentId={panel.enrollmentId}
          onBirthDate={() => openPart(panel.student, 'permit')}
          fallbackRef={pageRef}
          onClose={close}
          onDone={() => {
            setAnnouncement(`${studentName(panel.student)}'s program is finished`);
            close();
          }}
        />
      )}
      {panel?.kind === 'addHours' && (
        <HoursElsewhereSheet student={findNow(panel.student.id) ?? panel.student} enrollmentId={panel.enrollmentId} today={today ?? ''} fallbackRef={pageRef} onClose={close} onSaved={done} />
      )}
      {panel?.kind === 'removeHours' && (
        <RemoveHoursDialog student={findNow(panel.student.id) ?? panel.student} enrollmentId={panel.enrollmentId} entry={panel.entry} fallbackRef={pageRef} onClose={close} onSaved={done} />
      )}
      {panel?.kind === 'book' && (
        <SmartBookingForm
          fallbackRef={pageRef}
          preselectedStudent={panel.student}
          {...panel.start}
          onBookingComplete={() => {
            queryClient.invalidateQueries({ queryKey: ['lessons'] });
            queryClient.invalidateQueries({ queryKey: ['availability'] });
            queryClient.invalidateQueries({ queryKey: ['students'] });
            // A new booking clears the student's no-show alert.
            queryClient.invalidateQueries({ queryKey: ['dashboard'] });
            setAnnouncement(panel.start.existingLesson ? 'Lesson rescheduled' : 'Lesson booked');
            close();
          }}
          onCancel={close}
        />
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
      {panel?.kind === 'markAll' && <MarkStudentLessons student={panel.student} clock={clock} fallbackRef={pageRef} onClose={close} />}
      <DeleteStudentDialog
        student={panel?.kind === 'delete' ? panel.student : null}
        onClose={close}
        onDeleted={onDeleted}
        onOpenStudentRecord={(student) => openRecord(student, 'enrollments')}
        onCloseOut={isManager ? (student) => show({ kind: 'drop', student }) : undefined}
        fallbackRef={pageRef}
      />
      {panel?.kind === 'drop' && <DropStudentDialog student={panel.student} onClose={close} fallbackRef={pageRef} />}
      <ToastContainer toasts={toasts} onClose={removeToast} />
    </>
  );

  return {
    panel, anyOpen, announcement, dialogs, show, close, openRecord, openPart, openGuardian, bookLesson, moveLesson, step, menuFor,
    openGuardianById: (id: string) => guardianById.mutate(id),
    say,
    /** A guardian who was asked for and didn't come. */
    problem: guardianById.isError && <LoadError what="This guardian" onRetry={() => guardianById.variables && guardianById.mutate(guardianById.variables)} />,
  };
}
