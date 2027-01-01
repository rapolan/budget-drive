import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AddStudentPanel } from '@/components/classroom/AddStudentPanel';
import { BadgesEarnedWindow } from '@/components/badges/BadgesEarnedWindow';
import { Ask } from '@/components/common/Ask';
import { KeyboardShortcutsHelp } from '@/components/common/KeyboardShortcutsHelp';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { GuardianModal } from '@/components/guardians/GuardianModal';
import { LessonSummary } from '@/components/home/LessonSummary';
import { MarkLessonDialog } from '@/components/home/MarkLessonDialog';
import { InstructorModal } from '@/components/instructors/InstructorModal';
import { LessonDetailsPanel } from '@/components/lessons/LessonDetailsPanel';
import { RemoveNoteTextWindow } from '@/components/lessons/NoteHistory';
import { PaidToMeDialog } from '@/components/instructors/PaidToMeDialog';
import { InstructorLessonDetail } from '@/components/instructors/InstructorLessonDetail';
import { LessonNoteWindow } from '@/components/instructors/today/LessonNoteWindow';
import { CancelLessonDialog } from '@/components/lessons/CancelLessonDialog';
import { CompleteLessonDialog } from '@/components/lessons/CompleteLessonDialog';
import { CorrectionDialog } from '@/components/payments/CorrectionDialog';
import { PaymentArrangementDialog } from '@/components/payments/PaymentArrangementDialog';
import { PaymentHistoryModal } from '@/components/payments/PaymentHistoryModal';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { PaymentRowActionsSheet } from '@/components/payments/PaymentRowActionsSheet';
import { RefundCreditDialog } from '@/components/payments/RefundCreditDialog';
import { RefundDialog } from '@/components/payments/RefundDialog';
import { VoidDialog } from '@/components/payments/VoidDialog';
import { CertificateView } from '@/components/certificates/CertificateView';
import { CertificateStockSection } from '@/components/certificates/stock/CertificateStockSection';
import { stockPermissionsFor } from '@/components/certificates/stock/stockPermissions';
import { StudentEditPanel, type EditPart } from '@/components/students/edit/StudentEditPanel';
import { CallPanel } from '@/components/students/overview/CallPanel';
import { FilterPanel } from '@/components/students/overview/FilterPanel';
import { FinishWindow } from '@/components/students/finish/FinishWindow';
import { HoursElsewhereSheet } from '@/components/students/overview/HoursElsewhereSheet';
import { DeleteStudentDialog } from '@/components/students/DeleteStudentDialog';
import { DropStudentDialog } from '@/components/students/DropStudentDialog';
import { StudentModal } from '@/components/students/StudentModal';
import { WriteOffDialog } from '@/components/students/WriteOffDialog';
import { VehicleModal } from '@/components/vehicles/VehicleModal';
import { AuthProvider } from '@/contexts/AuthContext';
import { TenantProvider } from '@/contexts/TenantContext';
import { ChangeRoleModal, InviteModal, RemoveUserModal, ResendInviteModal, ResetPasswordModal } from '@/pages/TeamSettings';

/**
 * For glass-windows.spec.ts: draws any window over whatever page is open, with the
 * longest content it can have. Vite serves this file to the browser; no build has it.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export const LONG = 'Maximiliana-Alexandra Featherstonehaugh-Montgomery';
const TEACHER = 'Bartholomew-Christopher Wolfeschlegelstein';
const student = { id: 's-long', fullName: LONG } as any;
const payment = { id: 'p-long', amount: 123456.78, date: '2026-12-01T00:00:00.000Z', paymentMethod: 'bank_transfer', referenceNumber: null, status: 'confirmed' } as any;
const lesson = { id: 'l-long', studentId: 's-long', student: LONG, instructor: TEACHER, date: '2026-12-29', startTime: '10:15', endTime: '12:15', status: 'no_show' as const };
const EMAIL = 'maximiliana-alexandra.featherstonehaugh-montgomery@example.com';
const PICKUP = '1240 Palm Avenue, Apartment 2204, National City, California 91950';
const details = (over: object) => <LessonDetailsPanel lesson={{ ...lesson, studentName: LONG, instructorId: 'i-long', vehicleId: null, enrollmentId: 'e-long', duration: 120, lessonType: 'behind_wheel', lessonNumber: 2, cost: '1500.00', pickupAddress: PICKUP, notes: 'Bring glasses. '.repeat(20), ...over } as any} onClose={nothing} onReschedule={nothing} canReschedule onComplete={nothing} onNoShow={nothing} onCancel={nothing} onBookAgain={nothing} onCorrect={nothing} />;
const history = (id: string) => <PaymentHistoryModal isOpen student={{ id, fullName: LONG, phone: '(555) 010-0001', email: EMAIL, activeEnrollment: { id: 'e-long', paymentArrangementSetAt: null }, paymentSummary: { totalPaid: 123456.78, outstandingBalance: 98765.43, creditBalance: 0 } } as any} onClose={nothing} onRecordPayment={nothing} />;
/** Everything that can stand on a student's record at once. */
const onRecord = {
  ...student, firstName: 'Maximiliana-Alexandra', middleName: 'Bartholomea', lastName: 'Featherstonehaugh-Montgomery', email: EMAIL, phone: '(555) 010-0001', dateOfBirth: '2009-05-05T00:00:00.000Z',
  addressLine1: '1240 Palm Avenue', addressLine2: 'Apartment 2204', city: 'National City', state: 'CA', zipCode: '91950', pickupAddressDifferentFromHome: true, pickupAddressLine1: '2300 Highland Avenue', pickupCity: 'National City', pickupState: 'CA', pickupZipCode: '91950',
  emergencyContactFirstName: 'Bartholomew-Christopher', emergencyContactLastName: 'Wolfeschlegelstein', emergencyContactPhone: '(555) 010-0004', emergencyContact2FirstName: 'Ann', emergencyContact2LastName: 'Near', emergencyContact2Phone: '(555) 010-0005',
  learnerPermitNumber: 'T1234567', hoursRequired: 6, notes: 'Bring glasses. '.repeat(20), needsGuardian: true, hasOutstandingFee: true, outstandingFeeAmount: 100, createdAt: '2026-12-01T00:00:00.000Z', lifecycleStatus: 'active', closeOutAvailable: true, archiveHeld: false,
  balance: { owed: '98765.43', credit: '1500.00', unknown: false, hasMoneyHistory: true },
  progress: { track: 'hours', hoursCompleted: 3, hoursRequired: 6, hoursScheduled: 0, hoursToDo: 3, hoursToBook: 3, lessonsCompleted: 2, lessonsToDo: 2, lessonsToBook: 2, displayLabel: '3 / 6 hrs', percentComplete: 50, needsDateOfBirth: false },
  activeEnrollment: { id: 'btw-long', programType: 'driver_training', status: 'active', completed: false, enrollmentDate: '2026-12-01T00:00:00.000Z' },
} as any;
const program = (id: string, over: object) => ({ id, studentId: 's-long', programType: 'driver_training', status: 'active', enrollmentDate: '2026-12-01T00:00:00.000Z', hoursRequired: '6.00', completed: false, completionReason: null, withdrawnReason: null, externalDeCompleted: false, deDeliveryMode: null, completionDate: null, ...over });
const record = (tab: 'details' | 'progress' | 'enrollments' | 'history') => <StudentModal student={onRecord} initialTab={tab} onClose={nothing} onBookLesson={nothing} onViewGuardian={nothing} canCloseOut canSeeMoney />;
const earnedBy = (firstName: string, n: number) =>
  ({ studentId: 's-long', firstName, earned: { studentId: 's-long', firstName, hoursRequired: 6, badges: [{ badge: 'mile_one', how: 'first_lesson' }, { badge: 'cali_cruiser', how: 'half_hours' }, { badge: 'golden_ticket', how: 'all_hours' }].slice(0, n), textTo: { who: 'guardian', firstName: 'Featherstonehaugh', phone: '(555) 010-0008' } } }) as any;
const ready = { studentId: 's-long', firstName: 'Maximiliana-Alexandra', fullName: LONG, enrollmentId: 'btw-long', hoursRequired: 6 };
const cohort = { id: 'c-long', name: 'Winter weekend class at the National City library', capacity: 20, enrolledCount: 18, status: 'scheduled', sessions: [] } as any;
const clock = { today: '2026-12-30', minutes: 720, now: 720 } as any;
const none = { current: null };
const nothing = () => {};
const when = 'Wednesday, December 30, 10:15 AM to 12:15 PM';

const edit = (part: EditPart, addGuardian = false) => <StudentEditPanel part={part} addGuardian={addGuardian} student={onRecord} today="2026-12-30" held={{ current: false }} back={{ current: nothing }} fallbackRef={none} onClose={nothing} onSaved={nothing} />;
const stock = <CertificateStockSection permissions={stockPermissionsFor('owner')} />;

export const WINDOWS: Record<string, React.ReactElement> = {
  'edit-contact': edit('contact'),
  'edit-contact-guardian': edit('contact', true),
  'edit-permit': edit('permit'),
  'edit-notes': edit('notes'),
  'hours-elsewhere': <HoursElsewhereSheet student={onRecord} enrollmentId="btw-long" today="2026-12-30" fallbackRef={none} onClose={nothing} onSaved={nothing} />,
  finish: <FinishWindow studentId="s-long" name={LONG} enrollmentId="btw-long" fallbackRef={none} onClose={nothing} onDone={nothing} onBirthDate={nothing} />,
  call: <CallPanel student={{ ...onRecord, noShowAlert: true, nextStep: 'call' }} view={{ name: LONG, line: 'No lesson booked for three weeks', bold: 'line' } as any} today="2026-12-30" followUp canWrite fallbackRef={none} onClose={nothing} onSaved={nothing} onOpenStudent={nothing} />,
  filters: <FilterPanel filters={{ status: 'active', program: '', sort: 'name' } as any} counts={undefined} onChange={nothing} onClear={nothing} fallbackRef={none} onClose={nothing} />,
  'stock-receive': stock,
  'stock-hand-out': stock,
  'stock-return': stock,
  'stock-lost': stock,
  certificate: <CertificateView certificateId="cert-long" onClose={nothing} />,
  ask: <Ask question="Are you sure you want to delete this instructor?" no="Cancel" yes="Delete" onNo={nothing} onYes={nothing}>{`${LONG} is taken off this record, and the other students keep what they have.`}</Ask>,
  drop: <DropStudentDialog student={student} onClose={nothing} />,
  delete: <DeleteStudentDialog student={student} onClose={nothing} onOpenStudentRecord={nothing} />,
  'write-off': <WriteOffDialog student={{ ...student, owed: 123456.78 }} onClose={nothing} mode="request" />,
  'add-vehicle': <VehicleModal vehicle={null} onClose={nothing} />,
  'edit-vehicle': <VehicleModal vehicle={{ id: 'v-long', make: 'Mercedes-Benz', model: 'Sprinter Extended High Roof', year: 2022, licensePlate: 'TEST123', color: 'Silver', ownershipType: 'school_owned', currentMileage: 123456, status: 'active', notes: 'Second brake checked. '.repeat(20) } as any} onClose={nothing} />,
  'add-instructor': <InstructorModal instructor={null} onClose={nothing} />,
  'edit-instructor': <InstructorModal instructor={{ id: 'i-long', fullName: TEACHER, email: EMAIL, phone: '(555) 010-0003', employmentType: 'w2_employee', hourlyRate: '35.00', hireDate: '2025-01-15T00:00:00.000Z', isDeTeacher: true, serviceAreaZips: ['92101', '92102', '91950'], status: 'active' } as any} onClose={nothing} />,
  'add-guardian': <GuardianModal guardian={null} onClose={nothing} />,
  'edit-guardian': <GuardianModal guardian={{ id: 'g-long', firstName: 'Maximiliana-Alexandra', lastName: 'Featherstonehaugh-Montgomery', email: EMAIL, phone: '(555) 010-0008' } as any} onClose={nothing} onEnrollAnother={nothing} />,
  pay: <PaymentModal isOpen student={{ ...onRecord, paymentSummary: { totalPaid: 0, outstandingBalance: 98765.43, creditBalance: 0 } }} onClose={nothing} />,
  'pay-anybody': <PaymentModal isOpen student={null} onClose={nothing} />,
  'add-student': <StudentModal student={null} onClose={nothing} onBookLesson={nothing} />,
  'add-student-class': <StudentModal student={null} initialEnrollmentPreset={{ cohortId: 'c-long', cohortName: cohort.name }} onClose={nothing} />,
  'record-details': record('details'),
  'record-progress': record('progress'),
  'record-enrollments': record('enrollments'),
  'record-history': record('history'),
  'class-add': <AddStudentPanel cohort={cohort} onClose={nothing} onAdded={nothing} onSwitchToNewStudent={nothing} />,
  invite: <InviteModal onClose={nothing} />,
  'change-role': <ChangeRoleModal userId="u-long" userLabel={EMAIL} currentRole="staff" onClose={nothing} />,
  'remove-user': <RemoveUserModal userId="u-long" userLabel={EMAIL} onClose={nothing} />,
  'reset-password': <ResetPasswordModal userId="u-long" userLabel={EMAIL} onClose={nothing} />,
  'resend-invite': <ResendInviteModal userId="u-long" userLabel={EMAIL} onClose={nothing} />,
  'history-0': history('none-long'),
  'history-1': history('one-long'),
  'history-60': history('many-long'),
  'details-planned': details({ status: 'scheduled' }),
  'details-done': details({ status: 'completed', instructorNote: 'Good mirror checks. Work on left turns. '.repeat(20) }),
  'details-cancelled': details({ status: 'cancelled', cancelReason: 'student_requested' }),
  mark: <MarkLessonDialog lesson={lesson} action="noShow" clock={clock} fallbackRef={none} onClose={nothing} onMarked={nothing} />,
  correct: <MarkLessonDialog lesson={lesson} action="complete" correction clock={clock} fallbackRef={none} onClose={nothing} onMarked={nothing} />,
  'what-happened': <MarkLessonDialog lesson={lesson} clock={clock} fallbackRef={none} onClose={nothing} onMarked={nothing} />,
  'mark-series': <MarkLessonDialog lesson={lesson} clock={clock} fallbackRef={none} onClose={nothing} onMarked={nothing} series={{ at: 2, of: 6, note: '2 lessons no longer need marking', said: '', onSkip: nothing, busyRef: { current: false } }} />,
  complete: <CompleteLessonDialog studentName={LONG} when={when} pending={false} error={null} onClose={nothing} onConfirm={nothing} />,
  cancel: <CancelLessonDialog studentName={LONG} when={when} pending={false} error={null} onClose={nothing} onConfirm={nothing} />,
  'lesson-note': <LessonNoteWindow lesson={{ ...lesson, studentName: LONG, instructorNote: 'Good mirror checks. Work on left turns and lane changes on the freeway. '.repeat(20) } as any} when={when} onClose={nothing} />,
  'remove-note-text': <RemoveNoteTextWindow lessonId="l-long" version={{ id: 'n3', version: 3, kind: 'text', note: 'Good mirror checks. Work on left turns and lane changes on the freeway. '.repeat(20), writtenOn: '2026-12-29', writtenByName: TEACHER, removedOn: null, removedByName: null, removedReason: null, isNewest: true }} written={`Dec 29, ${TEACHER}`} onClose={nothing} />,
  'my-lesson': <InstructorLessonDetail lesson={{ ...lesson, duration: 120, vehicleId: 'v', pickupAddress: '1240 Palm Avenue, Apartment 2204, National City', notes: 'Bring glasses. '.repeat(30) } as any} studentName={LONG} onClose={nothing} />,
  summary: <LessonSummary item={{ lesson, student: LONG, instructor: TEACHER, state: 'coming' } as any} day="Wednesday, December 30" fallbackRef={none} onClose={nothing} />,
  'mark-fees': <MarkFeesPaidDialog studentId="s-long" studentName={LONG} onClose={nothing} />,
  'paid-to-me': <PaidToMeDialog flag={{ id: 'f-long', studentId: 's-long', studentName: LONG, amount: 50, kind: 'late_cancellation', lessonDate: '2026-12-14', status: 'outstanding' } as any} today="2026-12-30" onClose={nothing} />,
  refund: <RefundDialog isOpen onClose={nothing} payment={payment} remainingAmount={100000} studentName={LONG} mode="request" />,
  'refund-credit': <RefundCreditDialog student={student} onClose={nothing} mode="request" />,
  void: <VoidDialog isOpen onClose={nothing} payment={payment} remainingAmount={123456.78} onOpenRefund={nothing} mode="request" />,
  correction: <CorrectionDialog isOpen onClose={nothing} payment={payment} mode="request" />,
  arrangement: <PaymentArrangementDialog isOpen onClose={nothing} enrollmentId="e-long" current={{ enrollmentId: 'e-long', setAt: '2026-12-01T00:00:00.000Z', setBy: 'u', setByName: TEACHER, note: 'Pays $50 every month, the first Friday, until the balance is gone. '.repeat(4) }} />,
  'row-actions': <PaymentRowActionsSheet student={student} onClose={nothing} onAddPayment={nothing} onViewHistory={nothing} />,
  badge: <BadgesEarnedWindow all={[earnedBy('Maximiliana-Alexandra', 2)]} onClose={nothing} onFinish={nothing} />,
  'badge-and-ready': <BadgesEarnedWindow all={[{ ...earnedBy('Maximiliana-Alexandra', 1), ready }]} onClose={nothing} onFinish={nothing} />,
  'ready-to-finish': <BadgesEarnedWindow all={[{ studentId: 's-long', firstName: 'Maximiliana-Alexandra', ready }]} onClose={nothing} onFinish={nothing} />,
  'badges-of-several': <BadgesEarnedWindow all={[{ ...earnedBy('Maximiliana-Alexandra', 3), ready }, { ...earnedBy('Bartholomew-Christopher', 1), studentId: 's-other' }]} onClose={nothing} onFinish={nothing} />,
  shortcuts: <KeyboardShortcutsHelp isOpen onClose={nothing} />,
};

const paid = (i: number) => ({
  id: `h${i}`, amount: '1234.56', netPaid: i % 3 === 0 ? 0 : 1000, displayStatus: ['voided', 'partly_refunded', 'paid'][i % 3], status: 'confirmed', date: `2026-${String((i % 12) + 1).padStart(2, '0')}-14T00:00:00.000Z`,
  paymentMethod: 'bank_transfer', paymentType: 'lesson_payment', programType: 'driver_training', referenceNumber: `REF-${i}-20261214-0001`, balanceAfter: 98765.43, createdByName: TEACHER, notes: null,
  adjustments: i % 3 === 1 ? [{ id: `a${i}`, adjustmentType: 'refund', amount: '234.56', reasonCode: 'other', note: 'Paid twice for the same lesson, by the mother and by the father', refundMethod: 'bank_transfer', createdAtDateLocal: '2026-12-15', createdByName: TEACHER, balanceAfter: 98999.99 }] : [],
});
/** What the server answers for them. */
const counts = { inOffice: 45, withInstructor: 5, issued: 0, issuedBeforeBdp: 0, voided: 0, lostStolen: 0 };
const serials = Array.from({ length: 8 }, (_, i) => ({ serialNumber: `CS721000${i + 1}`, expectedVersion: 1, formType: 'DL_400D', heldSince: '2026-12-01', daysHeld: 29, heldTooLong: false, pendingApproval: false }));
/** What has to be pressed before the window is there: these belong to the Stock screen. */
export const PRESS: Record<string, string[]> = {
  'stock-receive': ['Receive forms'], 'stock-hand-out': ['Hand out'], 'stock-return': ['Return to office'], 'stock-lost': ['Serials', 'Select CS7210001', 'Mark 1 lost or stolen'],
};
export const ANSWERS: Record<string, unknown> = {
  '/certificate-stock': {
    batches: [{ id: 'b-long', formType: 'DL_400D', firstSerial: 'CS7210001', lastSerial: 'CS7210050', quantity: 50, receivedOn: '2026-11-03', receivedByName: TEACHER, createdAt: '2026-11-03T18:00:00.000Z', counts, addsUp: true }],
    withInstructors: [{ instructorId: 'i-long', instructorName: TEACHER, count: 8, heldTooLongCount: 0, serials }], heldTooLongDays: 45, totals: { received: 50, ...counts },
  },
  '/certificate-stock/next': serials,
  '/certificate-stock/batches/b-long/serials': serials.map((one) => ({ ...one, state: 'in_office', instructorName: null, heldSince: null, stateOn: null, note: null })),
  '/certificates/cert-long': { id: 'cert-long', serialNumber: 'CS7210001', formType: 'DL_400D', issueDateLocal: 'December 30, 2026', completionDateLocal: 'December 30, 2026', school: { businessName: 'National City School of Safe and Defensive Driving' }, student: { fullName: LONG }, instructor: { fullName: TEACHER } },
  '/students/s-long/close-out': {
    studentId: 's-long', studentName: LONG, available: true, unavailableReason: null, pastLessonsKept: 14,
    enrollmentsToWithdraw: [{ id: 'a', programType: 'driver_education' }, { id: 'b', programType: 'driver_training' }],
    futureLessons: Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, date: `2027-01-${String(i + 10)}`, startTime: '10:15:00', instructorName: TEACHER, withinLateWindow: i < 3 })),
    lateWindowHours: 24, lateFeeAmount: 50, totalOwed: 123456.78, totalCredit: 99.5, balanceUnknown: false, owedByEnrollment: [], canNotifyStudent: true,
  },
  '/students/s-long/fee-flags': ['school', 'instructor'].map((payee) => ({ id: payee, amount: '50.00', payee, status: 'outstanding', kind: 'late_cancellation', reason: 'late_cancellation', lessonDate: '2026-12-14', owedToId: payee, owedToName: payee === 'instructor' ? TEACHER : null, createdAt: '2026-12-14T00:00:00.000Z' })),
  '/students/s-long/fee-flags/history': ['outstanding', 'paid'].map((status) => ({ id: status, lessonId: 'l-long', amount: '50.00', payee: 'instructor', reason: 'no_show', status, lessonDate: '2026-12-29', waivedOn: null, paidOn: null })),
  '/payments/student/none-long': [],
  '/payments/student/one-long': [paid(1)],
  '/payments/student/many-long': Array.from({ length: 60 }, (_, i) => paid(i)),
  '/students/none-long/write-offs': [], '/students/one-long/write-offs': [], '/students/many-long/write-offs': [],
  '/students/s-long': { ...onRecord, enrollments: [{ id: 'e-long', progress: { track: 'lessons', lessonsCompleted: 1, lessonsRequired: 3 } }], paymentSummary: { totalPaid: 123456.78, outstandingBalance: 98765.43 } },
  '/students/s-long/overview': { ...onRecord, finishing: [{ enrollmentId: 'btw-long', lifecycle: 'active', otherOpen: 'driver_education', certificateNext: true }] },
  '/students/s-long/guardians': [0, 1].map((i) => ({ id: `parent${i}-long`, firstName: 'Bartholomew-Christopher', lastName: 'Wolfeschlegelstein', email: EMAIL, phone: '(555) 010-0008', relationship: 'legal_guardian', isPrimary: i === 0 })),
  '/guardians/parent0-long/students': [], '/guardians/parent1-long/students': [],
  '/students/s-long/enrollments': [program('btw-long', {}), program('de-long', { programType: 'driver_education', status: 'completed', completed: true, completionReason: 'Finished every session of the winter weekend class', deDeliveryMode: 'classroom', completionDate: '2026-12-20', classroomAttendance: { attendedCurriculumDays: [1, 2, 3, 4], isComplete: true } })],
  '/payments/student/s-long/quick-amounts': { nextLesson: { date: '2026-12-31T00:00:00.000Z', amount: 150 }, scheduledLessons: { count: 3, amount: 450 }, completedUnpaidLessons: { count: 2, amount: 300 }, remainingCourse: 98765.43 },
  '/classroom/cohorts/c-long/roster-candidates': ['joinable', 'other_cohort', 'none', 'this_cohort'].map((status, i) => ({ studentId: `kid${i}`, studentName: LONG, age: 17, isMinor: true, enrollmentId: `de${i}`, status, otherCohortName: 'Autumn weekend class at the library' })),
  '/instructors/i-long': { id: 'i-long', fullName: TEACHER, phone: '(555) 010-0003' },
  '/lessons/student/s-long/last-completed-note': { id: 'before', date: '2026-12-15', instructorNote: 'Good mirror checks. '.repeat(20) },
  '/guardians/g-long/students': Array.from({ length: 6 }, (_, i) => ({ id: `kid${i}`, fullName: LONG, relationship: 'legal guardian', isPrimary: i === 0, email: null, phone: '(555) 010-0001' })),
  '/users/u-long/reset-password': { temporaryPassword: 'made-up-words-for-this-test' },
  '/users/u-long/resend-invite': { inviteLink: 'https://example.com/invite/0123456789abcdef0123456789abcdef0123456789abcdef' },
  '/payments/credits-to-refund': [{
    studentId: 's-long', studentName: LONG, credit: '900.00',
    enrollments: ['driver_training', 'driver_education'].map((programType) => ({
      enrollmentId: programType, programType, credit: '450.00',
      payments: Array.from({ length: 4 }, (_, i) => ({ paymentId: `${programType}${i}`, date: `2026-12-0${i + 1}`, amount: '1500.00', paymentMethod: 'bank_transfer', alreadyRefunded: '20.00', remaining: '150.00' })),
    })),
  }],
};

let root: Root | null = null;
export function show(name: string | null) {
  root?.unmount();
  root = null;
  document.getElementById('stage')?.remove();
  if (!name) return;
  const at = document.createElement('div');
  at.id = 'stage';
  document.body.append(at);
  root = createRoot(at);
  flushSync(() =>
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <AuthProvider>
            <TenantProvider>{WINDOWS[name]}</TenantProvider>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    )
  );
}
