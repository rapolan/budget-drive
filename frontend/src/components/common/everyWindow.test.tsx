// Every short window, in one table (docs/ARCHITECTURE.md §133): how it opens, closes and saves.
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { BadgesEarnedWindow } from '@/components/badges/BadgesEarnedWindow';
import { Ask } from '@/components/common/Ask';
import { BackPlaces } from '@/components/common/BackPlaces';
import { KeyboardShortcutsHelp } from '@/components/common/KeyboardShortcutsHelp';
import { GuardianModal } from '@/components/guardians/GuardianModal';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { CertificateStockSection } from '@/components/certificates/stock/CertificateStockSection';
import { stockPermissionsFor } from '@/components/certificates/stock/stockPermissions';
import { StudentFeeHistory } from '@/components/fees/StudentFeeHistory';
import { LessonSummary } from '@/components/home/LessonSummary';
import { MarkLessonDialog, type MarkRequest } from '@/components/home/MarkLessonDialog';
import { InstructorModal } from '@/components/instructors/InstructorModal';
import { RemoveNoteTextWindow } from '@/components/lessons/NoteHistory';
import { LessonDetailsPanel } from '@/components/lessons/LessonDetailsPanel';
import { PaidToMeDialog } from '@/components/instructors/PaidToMeDialog';
import { InstructorLessonDetail } from '@/components/instructors/InstructorLessonDetail';
import { LessonNoteWindow } from '@/components/instructors/today/LessonNoteWindow';
import { CorrectionDialog } from '@/components/payments/CorrectionDialog';
import { PaymentArrangementDialog } from '@/components/payments/PaymentArrangementDialog';
import { PaymentHistoryModal } from '@/components/payments/PaymentHistoryModal';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { HowTheyPaid } from '@/components/payments/page/HowTheyPaid';
import { WaiveFeeDialog } from '@/components/fees/WaiveFeeDialog';
import { RefundCreditDialog } from '@/components/payments/RefundCreditDialog';
import { RefundDialog } from '@/components/payments/RefundDialog';
import { VoidDialog } from '@/components/payments/VoidDialog';
import { DeleteStudentDialog } from '@/components/students/DeleteStudentDialog';
import { DropStudentDialog } from '@/components/students/DropStudentDialog';
import { StudentEditPanel, type EditPart } from '@/components/students/edit/StudentEditPanel';
import { ProgramsWindow } from '@/components/students/programs/ProgramsWindow';
import { TRY_AGAIN } from '@/components/students/edit/useEditForm';
import { CallPanel } from '@/components/students/overview/CallPanel';
import { FilterPanel } from '@/components/students/overview/FilterPanel';
import { FinishWindow } from '@/components/students/finish/FinishWindow';
import { HoursElsewhereSheet } from '@/components/students/overview/HoursElsewhereSheet';
import { StudentModal } from '@/components/students/StudentModal';
import { WriteOffDialog } from '@/components/students/WriteOffDialog';
import { VehicleModal } from '@/components/vehicles/VehicleModal';
import * as history from '@/hooks/useBackCloses';
import { InstructorsPage } from '@/pages/Instructors';
import { InstructorMyTodayPage } from '@/pages/instructor/MyToday';
import { AddStudentPanel } from '@/components/classroom/AddStudentPanel';
import { ChangeRoleModal, InviteModal, RemoveUserModal } from '@/pages/TeamSettings';
import { CertificatesPage } from '@/pages/Certificates';
import { VehiclesPage } from '@/pages/Vehicles';
import { enrollment, feeFlag, finish, hours, installSchool, removeSchool, row, school, TODAY, writes } from '@/test/studentsPage';
import type { DeCohort } from '@/api/classroom';
import type { Guardian, Instructor, Lesson, Payment, Student, Vehicle } from '@/types';
import type { HomeLesson } from '@/utils/homeDay';

const who = { id: 'u', role: 'owner', instructorId: 'i-dana', fullName: 'Dana Kim' };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: who }) }));
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const LEAVE = 'Leave without saving?';
const sam = { id: 's-sam', fullName: 'Sam Student' };
const paid = { id: 'p-1', amount: 150, date: '2026-12-01T00:00:00.000Z', paymentMethod: 'zelle', referenceNumber: null, status: 'confirmed' } as unknown as Payment;
const lesson = { id: 'l-1', studentId: sam.id, student: sam.fullName, instructor: 'Dana Kim', date: TODAY, startTime: '09:00', endTime: '11:00' };
const clock = { today: TODAY, minutes: 720 } as unknown as React.ComponentProps<typeof MarkLessonDialog>['clock'];
const nowhere = { current: null };
const nothing = () => {};

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });
const settle = (ms = 0) => act(async () => { await new Promise((ready) => setTimeout(ready, ms)); });
/** What was drawn after a press has settled. These presses don't count as taps (`detail` 0), so none is taken for a second one. */
const look = () => settle(5);

interface Case {
  /** What is drawn while it is open. Absent: `page` has the button that opens it. */
  drawn?: (close: () => void) => React.ReactElement;
  /** `dots`: the "..." it was chosen from, which gets the focus back. */
  page?: { of: React.ReactElement; opener: () => HTMLElement | Promise<HTMLElement>; dots?: string };
  name: string | RegExp;
  /** Said on it, word for word as before. */
  says: string[];
  cancel?: string;
  /** What is typed or chosen, and how one sees that it is still there. */
  edit?: () => void;
  kept?: () => void;
  /** Until this is there, it can't be saved. */
  ready?: () => unknown;
  save?: string | RegExp;
  request?: [call: string, body: unknown];
  /** Cancel asks too, as it did in this form before (§116). */
  asks?: boolean;
  /** What it says when the server broke down, where it isn't the server's own words. */
  refused?: string;
  /** Saved, it goes on with this title and "Done". */
  after?: string;
  /** Saved, it says this in the window, and the button with this name closes it. */
  then?: [words: string, close: string];
  /** It only shows something: a press beside it closes it. */
  justShows?: boolean;
  /** Red: can't be undone. */
  red?: boolean;
  fallback?: boolean;
  before?: () => void;
}

const mark = (request: Partial<MarkRequest>) => (close: () => void) => (
  <MarkLessonDialog lesson={lesson} clock={clock} fallbackRef={nowhere} onClose={close} onMarked={close} {...request} />
);
const lessonToday = { ...lesson, tenantId: 't', studentName: 'Sam Student', instructorId: 'i-dana', vehicleId: null, status: 'scheduled', lessonType: 'behind_wheel', duration: 120, cost: 150 };
const myToday = (name: 'Finish lesson' | "Didn't show up" | 'Cancel lesson') => ({
  before: () => {
    who.role = 'instructor';
    school.answers['GET /lessons/instructor/i-dana'] = [{ ...lessonToday, startTime: '08:00', endTime: '23:30' }];
  },
  page: { of: <InstructorMyTodayPage />, opener: () => screen.findByRole('button', { name }) },
});
const credits = [{ studentId: sam.id, studentName: sam.fullName, credit: '80.00', enrollments: [{ enrollmentId: 'btw-1', programType: 'driver_training', credit: '80.00', payments: [{ paymentId: 'p-1', date: '2026-12-01', amount: '150.00', paymentMethod: 'cash', alreadyRefunded: '0', remaining: '150.00' }] }] }];
const closeOut = {
  studentId: sam.id, studentName: sam.fullName, available: true, unavailableReason: null, enrollmentsToWithdraw: [{ id: 'btw-1', programType: 'driver_training' }], pastLessonsKept: 2,
  futureLessons: [{ id: 'l-9', date: '2026-12-25', startTime: '09:00:00', instructorName: 'Dana Kim', withinLateWindow: true }],
  lateWindowHours: 24, lateFeeAmount: 50, lateFeePayee: 'instructor', totalOwed: 100, totalCredit: 0, balanceUnknown: false, owedByEnrollment: [], canNotifyStudent: true,
};

// ---- The forms of §116, payment history, lesson details and the team -------------------
const car = { id: 'v-1', make: 'Toyota', model: 'Corolla', year: 2022, licensePlate: 'TEST123', color: 'Silver', ownershipType: 'school_owned', currentMileage: 41000, status: 'active', notes: null } as unknown as Vehicle;
const dana = { id: 'i-dana', fullName: 'Dana Kim', email: 'dana@example.com', phone: '(555) 010-0003', employmentType: 'w2_employee', hourlyRate: '35.00', hireDate: '2025-01-15T00:00:00.000Z', dateOfBirth: '1985-02-03T00:00:00.000Z', instructorLicenseExpiration: '2027-05-05T00:00:00.000Z', status: 'active' } as unknown as Instructor;
const bert = { id: 'g-1', firstName: 'Bert', lastName: 'Lee', email: 'bert@example.com', phone: '(555) 010-0008' } as unknown as Guardian;
const at9 = { ...lessonToday, startTime: '09:00:00', endTime: '11:00:00', cost: '150.00', enrollmentId: 'btw-1', pickupAddress: '1240 Test Ave', notes: 'Side gate', instructorNote: null, lessonNumber: 2 } as unknown as Lesson;
const owing = { ...sam, email: 'sam@example.com', phone: '(555) 010-0001', paymentSummary: { totalPaid: 150, outstandingBalance: 200, creditBalance: 0 } } as unknown as Student;
const onRecord = row('Sam Student', { id: 's-sam', city: 'Testville', addressLine1: '1240 Test Ave', state: 'CA', zipCode: '90001', hoursRequired: 6 }) as unknown as Student;
const winter = { id: 'c-1', name: 'Winter class', capacity: 20, enrolledCount: 5, status: 'scheduled', sessions: [] } as unknown as DeCohort;
const candidates = [
  { studentId: 's-sam', studentName: 'Sam Student', age: 19, isMinor: false, enrollmentId: 'de-1', status: 'joinable', otherCohortName: null },
  { studentId: 's-bo', studentName: 'Bo Other', age: 16, isMinor: true, enrollmentId: 'de-2', status: 'other_cohort', otherCohortName: 'Autumn class' },
];
const byName = (name: string) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const put = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const details = (lesson: Partial<Lesson>) => (close: () => void) => (
  <LessonDetailsPanel lesson={{ ...at9, ...lesson }} onClose={close} onReschedule={nothing} canReschedule onComplete={nothing} onNoShow={nothing} onCancel={nothing} onBookAgain={nothing} onCorrect={nothing} />
);
const looksUp = () => {
  school.answers['GET /students/s-sam'] = sam;
  school.answers['GET /instructors/i-dana'] = dana;
  school.answers['GET /vehicles'] = [car];
};

// ---- A student's own forms, and the certificates ---------------------------------------
const hers = row('Sam Student', { id: 's-sam', email: 'sam@example.com', phone: '(555) 010-0001', dateOfBirth: '2000-05-05', city: 'Testville', addressLine1: '1240 Test Ave', state: 'CA', zipCode: '90001', hoursRequired: 6, learnerPermitNumber: 'Y1', notes: 'Old note' } as Parameters<typeof row>[1]);
/** The page gives them their places in the history (§112). */
const Edit: React.FC<{ part: EditPart; onClose: () => void }> = ({ part, onClose }) => {
  const held = useRef(false);
  const back = useRef(nothing);
  return (
    <>
      <BackPlaces places={1} held={held} back={back} />
      <StudentEditPanel part={part} student={hers} today={TODAY} held={held} back={back} fallbackRef={nowhere} onClose={onClose} onSaved={onClose} />
    </>
  );
};
const editing = (part: EditPart) => (close: () => void) => <Edit part={part} onClose={close} />;

const serial = (n: number) => ({ serialNumber: `CS000000${n}`, expectedVersion: 1, formType: 'DL_400D' });
const counts = { inOffice: 1, withInstructor: 1, issued: 0, issuedBeforeBdp: 0, voided: 0, lostStolen: 0 };
/** A row of a "..." menu, with the menu open. */
const fromMenu = async (dots: string, row: string) => {
  fireEvent.click((await screen.findAllByRole('button', { name: dots }))[0]);
  return screen.findByRole('button', { name: row });
};

const stock = (opener: () => HTMLElement | Promise<HTMLElement>) => ({
  before: () => {
    school.answers['GET /certificate-stock'] = {
      batches: [{ id: 'b-1', formType: 'DL_400D', firstSerial: 'CS0000001', lastSerial: 'CS0000002', quantity: 2, receivedOn: '2026-11-03', receivedByName: 'Kim Office', createdAt: '2026-11-03T18:00:00.000Z', counts, addsUp: true }],
      withInstructors: [{ instructorId: 'i-dana', instructorName: 'Dana Kim', count: 1, heldTooLongCount: 0, serials: [{ ...serial(1), heldSince: '2026-12-01', daysHeld: 23, heldTooLong: false, pendingApproval: false }] }],
      heldTooLongDays: 45, totals: { received: 2, ...counts },
    };
    school.answers['GET /certificate-stock/next'] = [serial(2)];
    school.answers['GET /certificate-stock/batches/b-1/serials'] = [{ ...serial(2), state: 'in_office', instructorName: null, heldSince: null, daysHeld: null, heldTooLong: false, pendingApproval: false, stateOn: null, note: null }];
    school.instructors = [{ id: 'i-dana', fullName: 'Dana Kim', status: 'active' }];
  },
  page: { of: <CertificateStockSection permissions={stockPermissionsFor('owner')} />, opener },
});
const issued = { id: 'cert-1', serialNumber: 'CS0000001', status: 'issued', formType: 'DL_400D', issueDate: '2026-08-01T00:00:00.000Z', voidReason: null, studentId: 's-sam', studentName: 'Sam Student', instructorId: 'i-dana', instructorName: 'Dana Kim', enrollmentId: 'btw-1', voidedOn: null, reissueOfSerialNumber: null, reissuedAsSerialNumber: null };
const certificates = (name: RegExp) => ({
  before: () => {
    school.answers['GET /certificates/log'] = [issued];
    school.answers['GET /certificates/cert-1'] = { id: 'cert-1', serialNumber: 'CS0000001', formType: 'DL_400D', issueDateLocal: 'August 1, 2026', completionDateLocal: 'August 1, 2026', school: { businessName: 'Test School' }, student: { fullName: 'Sam Student' }, instructor: { fullName: 'Dana Kim' } };
  },
  page: { of: <CertificatesPage />, opener: async () => (await screen.findAllByRole('button', { name }))[0] },
});

const WINDOWS: Record<string, Case> = {
  Programs: {
    before: () => { school.answers['GET /students/s-sam/enrollments'] = [enrollment()]; },
    drawn: (close) => <ProgramsWindow student={onRecord} viewer={{ canWrite: true, isManager: true, canSeeMoney: true }} onBirthDate={nothing} onClose={close} fallbackRef={nowhere} />,
    name: 'Programs of Sam Student', cancel: 'Close', asks: true, ready: () => screen.findByRole('button', { name: 'Withdraw' }),
    says: ['Programs', 'Sam Student', 'Behind the wheel', 'Mark completed', 'Transcript', 'Driver education', 'Not enrolled'],
    edit: () => { fireEvent.click(button('Withdraw')); put(screen.getByLabelText('Reason for withdrawal (required)'), 'Moved'); },
    kept: () => expect(screen.getByLabelText('Reason for withdrawal (required)')).toHaveValue('Moved'),
  },
  'Contact and address': {
    before: () => { school.answers['PUT /students/s-sam'] = hers; },
    drawn: editing('contact'), name: 'Edit contact and address', cancel: 'Cancel', save: 'Save', asks: true, refused: TRY_AGAIN,
    says: ['Contact and address', 'Sam Student', 'Home address', 'Emergency contact'],
    edit: () => put(screen.getAllByLabelText('City')[0], 'Othertown'), kept: () => expect(screen.getAllByLabelText('City')[0]).toHaveValue('Othertown'),
    request: ['PUT /students/s-sam', { city: 'Othertown' }],
  },
  'Permit and DMV': {
    before: () => { school.answers['PUT /students/s-sam'] = hers; },
    drawn: editing('permit'), name: 'Edit permit and DMV', cancel: 'Cancel', save: 'Save', asks: true, refused: TRY_AGAIN,
    says: ['Permit and DMV', 'Sam Student', 'Birth date', "Learner's permit", 'Permit number', 'Training hours', 'Behind the wheel, for the whole program.'],
    edit: () => put(screen.getByLabelText('Permit number'), 'Y2'), kept: () => expect(screen.getByLabelText('Permit number')).toHaveValue('Y2'),
    request: ['PUT /students/s-sam', { learnerPermitNumber: 'Y2' }],
  },
  'Notes of a student': {
    before: () => { school.answers['PUT /students/s-sam'] = hers; },
    drawn: editing('notes'), name: 'Edit notes', cancel: 'Cancel', save: 'Save', asks: true, refused: TRY_AGAIN, says: ['Notes', 'Sam Student'],
    edit: () => put(screen.getByLabelText('Notes'), 'New note'), kept: () => expect(screen.getByLabelText('Notes')).toHaveValue('New note'),
    request: ['PUT /students/s-sam', { notes: 'New note' }],
  },
  'Hours from another school': {
    drawn: (close) => <HoursElsewhereSheet student={hers} enrollmentId="btw-1" today={TODAY} fallbackRef={nowhere} onClose={close} onSaved={close} />,
    name: 'Hours from another school', cancel: 'Cancel', save: /^Add 2/, asks: true, refused: TRY_AGAIN,
    says: ['Sam Student', 'School', 'Driving hours', "Count 2 hours a day at most. Watching another driver doesn't count.", 'Date on the proof', 'Proof', 'I have seen the proof and a copy is in our files'],
    edit: () => { put(screen.getByLabelText('School'), 'Other School'); put(screen.getByLabelText('Date on the proof'), '2026-12-01'); fireEvent.click(screen.getAllByRole('radio')[0]); fireEvent.click(screen.getByRole('checkbox')); },
    kept: () => { expect(screen.getByLabelText('School')).toHaveValue('Other School'); expect(screen.getByRole('checkbox')).toBeChecked(); },
    request: ['POST /enrollments/btw-1/other-school-hours', { schoolName: 'Other School', hours: 2, proofDate: '2026-12-01', proofKind: 'transcript', proofSeen: true }],
  },
  'Finish program': {
    before: () => { school.rows = [row('Sam Student', finish({ id: 's-sam' }))]; },
    drawn: (close) => <FinishWindow studentId="s-sam" name="Sam Student" enrollmentId="btw-1" fallbackRef={nowhere} onClose={close} onDone={close} />,
    name: "Finish Sam Student's program?", cancel: 'Cancel', save: 'Finish program', ready: () => screen.findByText('Behind the wheel'), says: ['6 of 6 hours, 3 lessons done', 'Sam moves from Active to Completed.'],
    request: ['POST /enrollments/btw-1/complete', {}],
  },
  'Finish program, hours short': {
    before: () => { school.rows = [row('Sam Student', { id: 's-sam', ...hours(4, 6, 2) })]; },
    drawn: (close) => <FinishWindow studentId="s-sam" name="Sam Student" enrollmentId="btw-1" fallbackRef={nowhere} onClose={close} onDone={close} />,
    name: "Finish Sam Student's program?", cancel: 'Cancel', save: 'Finish with 4 of 6 hours', ready: () => screen.findByText('Behind the wheel'), says: ['Sam has 4 of 6 driving hours.', 'Behind the wheel'],
    request: ['POST /enrollments/btw-1/complete', {}],
  },
  'Call a student': {
    before: () => { school.guardians['s-sam'] = [{ id: 'g-1', firstName: 'Bert', lastName: 'Lee', phone: '(555) 010-0008', email: null, relationship: 'father', isPrimary: true }]; },
    drawn: (close) => <CallPanel student={hers} view={{ name: 'Sam Student', line: 'Call to book' } as never} today={TODAY} followUp canWrite fallbackRef={nowhere} onClose={close} onSaved={close} onOpenStudent={nothing} />,
    name: 'Call Sam Student', justShows: true, says: ['(555) 010-0001', 'Call', 'Text', 'Open student'],
  },
  Filters: {
    drawn: (close) => <FilterPanel filters={{ status: 'active', program: '', sort: 'name' } as never} counts={undefined} onChange={nothing} onClear={nothing} fallbackRef={nowhere} onClose={close} />,
    name: 'Filters', justShows: true, cancel: 'Done', says: ['Show', 'Program', 'Sort by', 'Clear'],
  },
  'Receive forms': {
    ...stock(() => screen.findByRole('button', { name: /Receive forms/ })), name: 'Receive certificate forms', cancel: 'Cancel',
    says: ['Form type', 'First serial', 'Last serial', 'Date received', 'Some of these were already issued on paper (before this app)', 'Check count'],
    edit: () => type('receive-first', 'CS0000011'), kept: () => expect(field('receive-first')).toHaveValue('CS0000011'),
  },
  'Hand out forms': {
    ...stock(() => screen.findByRole('button', { name: /^Hand out/ })), name: 'Hand out DL 400D forms', cancel: 'Cancel', ready: () => screen.findByRole('option', { name: 'Dana Kim' }),
    says: ['Instructor', 'CS0000002'],
    edit: () => put(screen.getByLabelText('Instructor'), 'i-dana'), kept: () => expect(screen.getByLabelText('Instructor')).toHaveValue('i-dana'),
  },
  'Return forms': {
    ...stock(() => screen.findByRole('button', { name: /Return to office/ })), name: 'Return forms from Dana Kim', cancel: 'Cancel', says: ['CS0000001'],
    edit: () => fireEvent.click(screen.getByRole('checkbox', { name: 'CS0000001' })), kept: () => expect(screen.getByRole('checkbox', { name: 'CS0000001' })).toBeChecked(),
  },
  'Forms lost or stolen': {
    ...stock(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Serials' }));
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Select CS0000002' }));
      return button(/^Mark 1/);
    }),
    name: 'Mark 1 form lost or stolen', cancel: 'Cancel', says: ['CS0000002', 'this is final and must be reported to the DMV'],
    edit: () => put(screen.getByLabelText('What happened (required)'), 'Stolen'), kept: () => expect(screen.getByLabelText('What happened (required)')).toHaveValue('Stolen'),
  },
  'Void a certificate': {
    ...certificates(/^Void$/), name: 'Void certificate', cancel: 'Cancel', save: 'Void', red: true, says: ['CS0000001', 'Reason (required)', 'Issue a replacement certificate'],
    edit: () => put(screen.getByLabelText('Reason (required)'), 'Misprint'), kept: () => expect(screen.getByLabelText('Reason (required)')).toHaveValue('Misprint'),
    request: ['POST /certificates/cert-1/void-issued', { reason: 'Misprint', reissue: null }],
  },
  'A certificate': {
    ...certificates(/^View/), name: /certificate/i, cancel: 'Close', justShows: true, ready: () => screen.findByText('Test School'), says: ['CS0000001', 'Print'],
  },
  'Add a vehicle': {
    drawn: (close) => <VehicleModal vehicle={null} onClose={close} />,
    name: 'Add a vehicle', cancel: 'Cancel', save: 'Create Vehicle', asks: true, says: ['Add vehicle', 'License Plate', 'Ownership Type *', 'Insurance Policy Number'],
    edit: () => { put(byName('make'), 'Honda'); put(byName('year'), '2024'); }, kept: () => expect(byName('make')).toHaveValue('Honda'),
    request: ['POST /vehicles', { ownershipType: 'school_owned', ownerInstructorId: null, make: 'Honda', model: '', year: 2024, licensePlate: '', vin: '', color: '', registrationExpiration: '', insuranceProvider: '', insurancePolicyNumber: '', insuranceExpiration: '', currentMileage: 0, notes: '' }],
  },
  'Edit a vehicle': {
    drawn: (close) => <VehicleModal vehicle={car} onClose={close} />,
    name: 'Edit vehicle', cancel: 'Cancel', save: 'Update Vehicle', asks: true, says: ['Edit Vehicle'],
    edit: () => put(byName('currentMileage'), '42000'), kept: () => expect(byName('currentMileage')).toHaveValue(42000),
    request: ['PUT /vehicles/v-1', { ownershipType: 'school_owned', ownerInstructorId: null, make: 'Toyota', model: 'Corolla', year: 2022, licensePlate: 'TEST123', vin: '', color: 'Silver', registrationExpiration: '', insuranceProvider: '', insurancePolicyNumber: '', insuranceExpiration: '', currentMileage: 42000, notes: '' }],
  },
  'Add an instructor': {
    drawn: (close) => <InstructorModal instructor={null} onClose={close} />,
    name: 'Add an instructor', cancel: 'Cancel', save: 'Create Instructor', asks: true,
    says: ['Add instructor', 'Fill in the instructor details below', 'Personal Information', 'Employment Details', 'Service areas can be added once this instructor has been created.'],
    edit: () => { put(byName('instructor_firstname_input'), 'Max'); put(byName('instructor_lastname_input'), 'Hill'); put(byName('email'), 'max@example.com'); put(byName('phone'), '5550100004'); put(byName('hireDate'), '2026-12-01'); },
    kept: () => expect(byName('phone')).toHaveValue('(555) 010-0004'),
    request: ['POST /instructors', { fullName: 'Max Hill', firstName: 'Max', middleName: '', lastName: 'Hill', email: 'max@example.com', phone: '(555) 010-0004', dateOfBirth: '', addressLine1: '', addressLine2: '', city: '', state: '', zipCode: '', instructorLicenseNumber: '', instructorLicenseExpiration: '', isDeTeacher: false, deCredentialNumber: '', deCredentialExpiration: '', employmentType: 'w2_employee', hireDate: '2026-12-01', hourlyRate: null, notes: '' }],
  },
  'Edit an instructor': {
    drawn: (close) => <InstructorModal instructor={dana} onClose={close} />,
    name: 'Edit instructor', cancel: 'Cancel', save: 'Update Instructor', asks: true, says: ['Dana Kim', 'dana@example.com', 'Service Area', 'Calendar Integration', 'App Access'],
    edit: () => put(byName('hourlyRate'), '40'), kept: () => expect(byName('hourlyRate')).toHaveValue(40),
    request: ['PUT /instructors/i-dana', { fullName: 'Dana Kim', firstName: 'Dana', middleName: '', lastName: 'Kim', email: 'dana@example.com', phone: '(555) 010-0003', dateOfBirth: '1985-02-03', addressLine1: '', addressLine2: '', city: '', state: '', zipCode: '', instructorLicenseNumber: '', instructorLicenseExpiration: '2027-05-05', isDeTeacher: false, deCredentialNumber: '', deCredentialExpiration: '', employmentType: 'w2_employee', hireDate: '2025-01-15', hourlyRate: 40, notes: '' }],
  },
  'Add a guardian': {
    drawn: (close) => <GuardianModal guardian={null} onClose={close} />,
    name: 'Add a guardian', cancel: 'Cancel', save: 'Create Guardian', asks: true, says: ['New Guardian', 'Fill in the details below', 'At least one of email or phone is required.'],
    edit: () => { put(screen.getByPlaceholderText('First'), 'Pat'); put(screen.getByPlaceholderText('(555) 123-4567'), '5550100009'); }, kept: () => expect(screen.getByPlaceholderText('First')).toHaveValue('Pat'),
    request: ['POST /guardians', { firstName: 'Pat', lastName: '', email: '', phone: '(555) 010-0009' }],
  },
  'Edit a guardian': {
    before: () => { school.answers['GET /guardians/g-1/students'] = [{ id: 's-sam', fullName: 'Sam Student', relationship: 'mother', isPrimary: true, email: null, phone: '(555) 010-0001' }]; },
    drawn: (close) => <GuardianModal guardian={bert} onClose={close} onEnrollAnother={nothing} />,
    name: 'Edit guardian', cancel: 'Cancel', save: 'Save Changes', asks: true, ready: () => screen.findByText('Sam Student'), says: ['Bert Lee', 'Linked Students', 'Sam Student', 'mother', 'Enroll another student'],
    edit: () => put(screen.getByPlaceholderText('Last'), 'Leeson'), kept: () => expect(screen.getByPlaceholderText('Last')).toHaveValue('Leeson'),
    request: ['PUT /guardians/g-1', { firstName: 'Bert', lastName: 'Leeson', email: 'bert@example.com', phone: '(555) 010-0008' }],
  },
  'Payment history': {
    before: () => { school.answers['GET /payments/student/s-sam'] = [{ ...paid, amount: '150.00', netPaid: 150, displayStatus: 'paid', paymentType: 'lesson_payment', balanceAfter: 50, createdByName: 'Kim Office' }]; },
    drawn: (close) => <PaymentHistoryModal isOpen onClose={close} student={{ ...sam, phone: '(555) 010-0001', paymentSummary: { totalPaid: 150, outstandingBalance: 50, creditBalance: 0 } } as unknown as Student} onRecordPayment={nothing} />,
    name: 'Payments of Sam Student', cancel: 'Close', justShows: true, ready: () => screen.findByText('Zelle, Lesson Payment'),
    says: ['Payments', 'Sam Student', 'Copy reminder', 'Balance', '$50.00', 'Total due $200.00, total paid $150.00', '1 payment on file', 'Recorded by Kim Office', 'Take a payment'],
  },
  'Lesson details': {
    before: looksUp, drawn: details({}),
    name: 'Lesson details', cancel: 'Close', save: 'Save changes', asks: true, ready: () => screen.findByText(/Dana Kim$/),
    says: ['Lesson', 'Sam Student', 'Pickup', '1240 Test Ave', 'Reschedule', 'No-show', 'Note for the instructor', 'More details'],
    edit: () => put(byName('notes'), 'Front door'), kept: () => expect(byName('notes')).toHaveValue('Front door'),
    request: ['PUT /lessons/l-1', { cost: 150, pickupAddress: '1240 Test Ave', vehicleId: null, notes: 'Front door', lessonNumber: 2 }],
  },
  'Lesson details, finished': {
    before: looksUp, drawn: details({ status: 'cancelled', cancelReason: 'student_requested' } as Partial<Lesson>),
    name: 'Lesson details', cancel: 'Close', save: 'Save changes', asks: true, ready: () => screen.findByText(/Dana Kim$/), says: ['Cancelled', 'Cancelled: Student asked to cancel', 'Correct', 'Book Again'],
    edit: () => put(byName('notes'), 'Called back'), kept: () => expect(byName('notes')).toHaveValue('Called back'),
    request: ['PUT /lessons/l-1', { notes: 'Called back' }],
  },
  'Invite to the team': {
    before: () => { school.answers['POST /users/invite'] = { inviteLink: 'https://example.com/invite/abc' }; },
    drawn: (close) => <InviteModal onClose={close} />,
    name: 'Invite Team Member', cancel: 'Cancel', save: 'Send Invite', says: ['Email Address', 'Staff manage students, lessons and payments taken'], after: 'Invite created',
    edit: () => type('invite-email', 'new@example.com'), kept: () => expect(field('invite-email')).toHaveValue('new@example.com'),
    request: ['POST /users/invite', { email: 'new@example.com', role: 'staff' }],
  },
  'Change role': {
    drawn: (close) => <ChangeRoleModal userId="u-2" userLabel="Kim Office" currentRole="staff" onClose={close} />,
    name: 'Change role for Kim Office', cancel: 'Cancel', save: 'Save', says: ['Office Staff', 'Admin'],
    edit: () => type('change-role', 'admin'), kept: () => expect(field('change-role')).toHaveValue('admin'),
    request: ['PATCH /users/u-2', { role: 'admin' }],
  },
  'Remove from the team': {
    drawn: (close) => <RemoveUserModal userId="u-2" userLabel="Kim Office" onClose={close} />,
    name: 'Remove Kim Office from the team?', cancel: 'Cancel', save: 'Remove', red: true, says: ['They will immediately lose access', 'so they can be re-invited later if needed.'],
    request: ['DELETE /users/u-2', undefined],
  },
  'Take a payment': {
    drawn: (close) => <PaymentModal isOpen onClose={close} student={owing} />,
    name: 'Take a payment from Sam Student', save: 'Take a payment', after: 'Payment recorded',
    says: ['Take a payment', 'Sam Student · sam@example.com', 'Method *', 'Date', 'Notes (optional)', 'New balance after this payment', '$200.00'],
    edit: () => { put(byName('amount'), '85.5'); fireEvent.click(button('Zelle')); put(byName('notes'), 'By phone'); },
    kept: () => { expect(byName('amount')).toHaveValue(85.5); expect(button('Zelle')).toHaveAttribute('aria-pressed', 'true'); expect(byName('notes')).toHaveValue('By phone'); },
    request: ['POST /payments', { studentId: 's-sam', amount: 85.5, paymentMethod: 'zelle', paymentType: 'lesson_payment', date: TODAY, status: 'confirmed', notes: 'By phone', referenceNumber: '' }],
  },
  'Take a payment, from anybody': {
    before: () => { school.rows = [row('Sam Student', { id: 's-sam' })]; },
    drawn: (close) => <PaymentModal isOpen onClose={close} student={null} />,
    name: /^Take a payment/, save: 'Take a payment', after: 'Payment recorded', ready: () => screen.findByRole('option', { name: /Sam Student/ }), says: ['Student *', '-- Choose a student --'],
    edit: () => { put(byName('studentId'), 's-sam'); put(byName('amount'), '40'); fireEvent.click(button('Cash')); }, kept: () => { expect(byName('studentId')).toHaveValue('s-sam'); expect(byName('amount')).toHaveValue(40); },
    request: ['POST /payments', { studentId: 's-sam', amount: 40, paymentMethod: 'cash', paymentType: 'lesson_payment', date: TODAY, status: 'confirmed', notes: '', referenceNumber: '' }],
  },
  'Add a student': {
    before: () => { school.answers['POST /students'] = { id: 's-new', fullName: 'Ann Newman' }; },
    drawn: (close) => <StudentModal student={null} onClose={close} onBookLesson={nothing} />,
    name: 'Add a student', cancel: 'Cancel', save: 'Create Student', asks: true, then: ['Student Added!', 'Close'],
    says: ['New Student', 'Fill in the details below', 'Enrolling in', 'Basic Info', 'Home Address', 'Guardian', 'Emergency Contact', "Learner's Permit", 'Notes'],
    edit: () => { put(byName('student_firstname_input'), 'Ann'); put(byName('student_lastname_input'), 'Newman'); put(byName('student_email_input'), 'ann@example.com'); put(byName('student_dob_input'), '1990-05-05'); put(byName('student_phone_input'), '5550100021'); put(byName('student_street_input'), '1 Test Way'); },
    kept: () => { expect(byName('student_phone_input')).toHaveValue('(555) 010-0021'); expect(byName('student_street_input')).toHaveValue('1 Test Way'); },
    request: ['POST /students', { fullName: 'Ann Newman', firstName: 'Ann', lastName: 'Newman', middleName: '', email: 'ann@example.com', phone: '(555) 010-0021', dateOfBirth: '1990-05-05', address: '', addressLine1: '1 Test Way', addressLine2: '', city: '', state: '', zipCode: '', pickupAddressDifferentFromHome: false, pickupAddressLine1: '', pickupAddressLine2: '', pickupCity: '', pickupState: '', pickupZipCode: '', emergencyContactFirstName: '', emergencyContactLastName: '', emergencyContactPhone: '', emergencyContact2FirstName: '', emergencyContact2LastName: '', emergencyContact2Phone: '', hoursRequired: 2, learnerPermitNumber: '', learnerPermitIssueDate: '', learnerPermitExpiration: '', notes: '', initialEnrollment: { programType: 'driver_training' } }],
  },
  'Full record': {
    drawn: (close) => <StudentModal student={onRecord} onClose={close} onBookLesson={nothing} canCloseOut canSeeMoney />,
    name: 'Full record of Sam Student', cancel: 'Cancel', save: 'Save Changes', asks: true, says: ['sam@example.com', 'Book Lesson', 'Details', 'Progress', 'Enrollments', 'History'],
    edit: () => put(byName('student_city_input'), 'Othertown'), kept: () => expect(byName('student_city_input')).toHaveValue('Othertown'),
    request: ['PUT /students/s-sam', { city: 'Othertown' }],
  },
  'Add to a class': {
    before: () => { school.answers['GET /classroom/cohorts/c-1/roster-candidates'] = candidates; },
    drawn: (close) => <AddStudentPanel cohort={winter} onClose={close} onAdded={nothing} onSwitchToNewStudent={nothing} />,
    name: 'Add student to Winter class', cancel: 'Close', ready: () => screen.findByText('Sam Student'),
    says: ['15 spots remaining (5/20).', 'Existing student', 'New student', 'No home cohort yet', 'Already enrolled in Autumn class'],
  },
  Ask: {
    drawn: (close) => <Ask question="Remove it?" no="Keep" yes="Remove" onNo={close} onYes={close} fallbackRef={nowhere}>It is gone then.</Ask>,
    name: 'Remove it?', says: ['It is gone then.'], cancel: 'Keep', red: true,
  },
  'Drop student': {
    before: () => { school.answers['GET /students/s-sam/close-out'] = closeOut; },
    drawn: (close) => <DropStudentDialog student={sam} onClose={close} />,
    name: 'Drop Sam Student', cancel: 'Cancel', save: 'Drop student', red: true,
    says: ['This will:', 'Withdraw Behind-the-wheel enrollment', 'Cancel 1 upcoming lesson (instructors are notified, calendar events cancelled)', 'Keep 2 past lessons on record, unchanged', 'Flag late-cancellation fee, owed to Dana Kim ($50.00, within 24h)', 'No fee is flagged unless you tick it.', 'Settle it any time from the Balance box.'],
    ready: () => screen.findByLabelText(/Why is this student leaving/),
    edit: () => { fireEvent.change(screen.getByLabelText(/Why is this student leaving/), { target: { value: 'moved_away' } }); fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'To Oregon' } }); },
    kept: () => { expect(screen.getByLabelText(/Why is this student leaving/)).toHaveValue('moved_away'); expect(screen.getByLabelText('Note (optional)')).toHaveValue('To Oregon'); },
    request: ['POST /students/s-sam/close-out', { reasonCode: 'moved_away', note: 'To Oregon', expectedOutstanding: 100, expectedCredit: 0, expectedFutureLessonIds: ['l-9'], lateFeeLessonIds: [], notifyStudent: false }],
  },
  'Delete student': {
    drawn: (close) => <DeleteStudentDialog student={sam as Student} onClose={close} onOpenStudentRecord={nothing} />,
    name: 'Delete student', says: ["Permanently delete this student? This can't be undone."], cancel: 'Cancel', save: 'Delete permanently', red: true,
    request: ['DELETE /students/s-sam', undefined],
  },
  'Write off': {
    drawn: (close) => <WriteOffDialog student={{ ...sam, owed: 100 }} onClose={close} />,
    name: "Write off Sam Student's balance", cancel: 'Cancel', save: 'Write off $100.00',
    says: ["This writes off the full $100.00 still owed. It is recorded with its reason and can be reversed later from the student's record."],
    edit: () => { fireEvent.change(screen.getByLabelText('Write-off reason (required)'), { target: { value: 'goodwill' } }); fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Agreed by phone' } }); },
    kept: () => expect(screen.getByLabelText('Note (optional)')).toHaveValue('Agreed by phone'),
    request: ['POST /students/s-sam/write-off', { reasonCode: 'goodwill', note: 'Agreed by phone', expectedOutstanding: 100 }],
  },
  'Write off, asked by staff': {
    drawn: (close) => <WriteOffDialog student={{ ...sam, owed: 100 }} onClose={close} mode="request" />,
    name: 'Request a write-off for Sam Student', cancel: 'Cancel', save: 'Ask to write off $100.00', says: [],
    edit: () => fireEvent.change(screen.getByLabelText('Write-off reason (required)'), { target: { value: 'goodwill' } }),
    kept: () => expect(screen.getByLabelText('Write-off reason (required)')).toHaveValue('goodwill'),
    request: ['POST /approvals', { requestType: 'write_off', subjectId: 's-sam', amount: null, reasonCode: 'goodwill', note: null, details: {} }],
  },
  'Mark lesson': {
    drawn: mark({ action: 'complete' }),
    name: 'Mark as completed?', says: ['The lesson took place.', 'Sam Student', 'Dana Kim'], cancel: 'Not now', save: 'Mark completed',
    request: ['POST /lessons/l-1/complete', { allowCorrection: false }],
  },
  'Mark lesson, asking what happened': {
    drawn: mark({}), name: 'What happened?', says: ['Sam Student'],
  },
  'Finish lesson': {
    ...myToday('Finish lesson'), name: 'Finish lesson', says: ['Sam Student', 'You can edit it for 7 days.'], save: 'Finish lesson',
    edit: () => type('after-lesson-note', 'Good mirrors'), kept: () => expect(field('after-lesson-note')).toHaveValue('Good mirrors'),
    request: ['POST /lessons/l-1/complete', { allowCorrection: false, instructorNote: 'Good mirrors' }],
  },
  "Didn't show up": {
    ...myToday("Didn't show up"), name: "Didn't show up?", says: ['Sam Student', 'The student did not arrive for their scheduled lesson.'], cancel: 'Go back', save: 'Mark as no-show',
    request: ['POST /lessons/l-1/no-show', { allowCorrection: false }],
  },
  "The instructor's note": {
    drawn: (close) => <LessonNoteWindow lesson={{ ...lessonToday, instructorNote: 'Old note' } as unknown as React.ComponentProps<typeof LessonNoteWindow>['lesson']} when="today" onClose={close} />,
    name: 'Edit note', says: ['Sam Student', "The office and the student's next instructor see this."], save: 'Save note',
    edit: () => type('edit-after-lesson-note', 'New note'), kept: () => expect(field('edit-after-lesson-note')).toHaveValue('New note'),
    request: ['PATCH /lessons/l-1/instructor-note', { instructorNote: 'New note' }],
  },
  'Remove the text of a note': {
    drawn: (close) => <RemoveNoteTextWindow lessonId="l-1" version={{ id: 'v-1', version: 1, kind: 'text', note: 'Old note', writtenOn: TODAY, writtenByName: 'Dana Kim', removedOn: null, removedByName: null, removedReason: null, isNewest: true }} written="Dec 30, Dana Kim" onClose={close} />,
    name: 'Remove this text?', cancel: 'Keep it', save: 'Remove text', red: true, says: ['Old note', "This can't be undone.", 'Private information', 'Wrong student', 'Other'],
    edit: () => fireEvent.click(screen.getByRole('radio', { name: 'Wrong student' })), kept: () => expect(screen.getByRole('radio', { name: 'Wrong student' })).toBeChecked(),
    request: ['POST /lessons/l-1/instructor-note/versions/v-1/remove-text', { reason: 'wrong_student' }],
  },
  "Lesson details, the instructor's": {
    drawn: (close) => <InstructorLessonDetail lesson={{ ...lessonToday, notes: 'Bring glasses' } as unknown as React.ComponentProps<typeof InstructorLessonDetail>['lesson']} studentName="Sam Student" onClose={close} />,
    name: 'Lesson details', says: ['Sam Student', 'Bring glasses', 'Scheduled'], justShows: true,
  },
  'Cancel lesson': {
    ...myToday('Cancel lesson'), name: 'Cancel lesson', cancel: 'Keep lesson', save: 'Cancel lesson', red: true,
    says: ['Why is this lesson cancelled?', "The school's late-cancellation fee applies if it's inside the fee window.", 'The student is not charged a fee.'],
    edit: () => fireEvent.click(screen.getAllByRole('radio')[0]), kept: () => expect(screen.getAllByRole('radio')[0]).toBeChecked(),
    request: ['POST /lessons/l-1/cancel', { allowCorrection: false, cancelReason: 'student_requested' }],
  },
  'Lesson summary': {
    drawn: (close) => <LessonSummary item={{ lesson: lessonToday, student: 'Sam Student', instructor: 'Dana Kim', state: 'coming' } as unknown as HomeLesson} fallbackRef={nowhere} onClose={close} />,
    name: 'Lesson', says: ['Sam Student', 'Dana Kim', '9:00 AM to 11:00 AM'], justShows: true,
  },
  'Badges earned': {
    drawn: (close) => <BadgesEarnedWindow all={[{ studentId: 's-sam', firstName: 'Sam', earned: { studentId: 's-sam', firstName: 'Sam', hoursRequired: 6, badges: [{ badge: 'golden_ticket', how: 'all_hours' }], textTo: { who: 'student', firstName: 'Sam', phone: '(555) 010-0001' } } }]} onFinish={nothing} onClose={close} />,
    name: 'Lesson completed', says: ['The Golden Ticket', 'Sam finished all 6 hours.', 'Copy text', 'Text Sam'], justShows: true, cancel: 'Done',
  },
  'Mark fees paid': {
    before: () => { school.answers['GET /students/s-sam/fee-flags'] = [feeFlag(50, { payee: 'instructor' })]; school.rows = [row('Sam Student', { id: 's-sam', hasOutstandingFee: true, outstandingFeeAmount: '50.00' })]; },
    drawn: (close) => <MarkFeesPaidDialog studentId="s-sam" studentName="Sam Student" onClose={close} />,
    name: 'Mark fees paid', cancel: 'Not yet', save: 'Mark paid',
    says: ['$50 no-show, Dec 14', 'Owed to Maria Lopez', 'How was it paid?', 'Choose how it was paid.'], ready: () => screen.findByText('How was it paid?'),
    edit: () => fireEvent.click(screen.getByRole('radio', { name: 'Cash' })), kept: () => expect(screen.getByRole('radio', { name: 'Cash' })).toBeChecked(),
    request: ['POST /students/s-sam/fee-flags/mark-paid', { fees: [{ id: 'fee-1', method: 'cash', paidOn: TODAY }] }],
  },
  'Paid to me': {
    before: () => { who.role = 'instructor'; },
    drawn: (close) => <PaidToMeDialog flag={{ id: 'f-1', studentId: 's-sam', studentName: 'Sam Student', amount: 50, kind: 'no_show', lessonDate: '2026-12-14', status: 'outstanding' } as FeeFlagForInstructor} today={TODAY} onClose={close} />,
    name: 'Paid to me', says: ['How was it paid?', "You can't undo this yourself - ask the office if it was a mistake."], cancel: 'Not yet', save: 'Mark paid to me',
    edit: () => fireEvent.click(screen.getByRole('radio', { name: 'Zelle' })), kept: () => expect(screen.getByRole('radio', { name: 'Zelle' })).toBeChecked(),
    request: ['POST /fee-flags/f-1/paid-to-me', { method: 'zelle', paidOn: TODAY }],
  },
  Refund: {
    drawn: (close) => <RefundDialog isOpen onClose={close} payment={paid} remainingAmount={150} studentName="Sam Student" />,
    name: 'Refund', cancel: 'Cancel', save: /^Refund \$/, says: ['this is recorded as a separate entry showing how the school returned the money to Sam Student.', 'Up to $150.00 remaining'],
    edit: () => { type('refund-amount', '40'); type('refund-note', 'Shorter lesson'); }, kept: () => { expect(field('refund-amount')).toHaveValue(40); expect(field('refund-note')).toHaveValue('Shorter lesson'); },
    request: ['POST /payments/p-1/adjustments', { adjustmentType: 'refund', amount: 40, reasonCode: 'overpaid', note: 'Shorter lesson', refundMethod: 'zelle' }],
  },
  'Refund, asked by staff': {
    drawn: (close) => <RefundDialog isOpen onClose={close} payment={paid} remainingAmount={150} studentName="Sam Student" mode="request" />,
    name: 'Request a refund', cancel: 'Cancel', save: 'Ask to refund $150.00', says: [],
    request: ['POST /approvals', { requestType: 'payment_refund', subjectId: 'p-1', amount: 150, reasonCode: 'overpaid', note: null, details: { refundMethod: 'zelle' } }],
  },
  'Refund credit': {
    before: () => { school.answers['GET /payments/credits-to-refund'] = credits; },
    drawn: (close) => <RefundCreditDialog student={sam} onClose={close} />,
    name: 'Refund credit - Sam Student', cancel: 'Cancel', save: 'Refund $80.00', ready: () => screen.findByRole('button', { name: 'Refund $80.00' }),
    says: ['Record here only money you have actually given back.', 'Behind-the-wheel - credit $80.00', 'Refund amount (up to $150.00)', 'Refunding $80.00 of $80.00 credit'],
    edit: () => type('refund-credit-note', 'By card'), kept: () => expect(field('refund-credit-note')).toHaveValue('By card'),
    request: ['POST /students/s-sam/refund-credit', { reasonCode: 'student_withdrew', note: 'By card', refunds: [{ paymentId: 'p-1', amount: 80, refundMethod: 'cash' }] }],
  },
  Void: {
    drawn: (close) => <VoidDialog isOpen onClose={close} payment={paid} remainingAmount={150} onOpenRefund={nothing} />,
    name: 'Void', cancel: 'Cancel', save: 'Void $150.00', red: true,
    says: ['Voiding cancels the full remaining amount ($150.00) on this payment', 'Money is going back to the family? Use Refund instead.'],
    edit: () => type('void-note', 'Typed twice'), kept: () => expect(field('void-note')).toHaveValue('Typed twice'),
    request: ['POST /payments/p-1/adjustments', { adjustmentType: 'void', reasonCode: 'entered_in_error', note: 'Typed twice' }],
  },
  Correction: {
    drawn: (close) => <CorrectionDialog isOpen onClose={close} payment={paid} />,
    name: 'Correct payment', cancel: 'Cancel', save: 'Correct payment', says: ['The original $150.00 payment is kept and marked void ("entered in error").', 'Change at least one detail to correct the payment.'],
    edit: () => { type('correct-amount', '120'); type('correct-note', 'Wrong amount'); }, kept: () => { expect(field('correct-amount')).toHaveValue(120); expect(field('correct-note')).toHaveValue('Wrong amount'); },
    request: ['POST /payments/p-1/correct', { amount: 120, date: '2026-12-01', paymentMethod: 'zelle', referenceNumber: null, note: 'Wrong amount' }],
  },
  'Payment arrangement': {
    drawn: (close) => <PaymentArrangementDialog isOpen onClose={close} enrollmentId="btw-1" current={null} />,
    name: 'Payment Arrangement', cancel: 'Cancel', save: 'Save', says: ['This is informational only and doesn\'t change any booking rules.'],
    edit: () => { fireEvent.click(screen.getByRole('checkbox')); type('arrangement-note', '$50 a month'); }, kept: () => expect(field('arrangement-note')).toHaveValue('$50 a month'),
    request: ['POST /enrollments/btw-1/payment-arrangement', { note: '$50 a month' }],
  },
  'How they paid': {
    drawn: (close) => <HowTheyPaid period="This month" summary={undefined} failed={false} onRetry={nothing} onClose={close} />,
    name: 'How they paid', says: ['This month'], justShows: true,
  },
  'Waive the fee': {
    drawn: (close) => <WaiveFeeDialog feeId="f-1" studentName="Sam Student" what="No-show, Dec 21, $50, owed to the school" asks={false} onClose={close} />,
    name: 'Waive the fee', says: ['Sam Student', 'owed to the school'],
  },
  'Keyboard shortcuts': {
    drawn: (close) => <KeyboardShortcutsHelp isOpen onClose={close} />,
    name: /^Keyboard shortcuts$/i, says: [], justShows: true,
  },
  'Undo "Paid to Maria Lopez"': {
    before: () => { school.fees['s-sam'] = [feeFlag(50, { status: 'paid_to_instructor', payee: 'instructor', paidOn: '2026-12-15' })]; },
    page: { of: <StudentFeeHistory studentId="s-sam" canUndo />, opener: () => screen.findByRole('button', { name: 'Undo' }) },
    name: 'Undo "Paid to Maria Lopez"?', says: ['The fee goes back to outstanding.'], cancel: 'Cancel', save: 'Undo',
    request: ['POST /fee-flags/fee-1/undo-paid-to-instructor', {}],
  },
  'Delete a vehicle': {
    before: () => { school.answers['GET /vehicles'] = [{ id: 'v-1', make: 'Toyota', model: 'Corolla', year: 2022, licensePlate: 'TEST123', status: 'active', ownershipType: 'school_owned' }]; },
    page: { of: <VehiclesPage />, opener: () => fromMenu('Actions for 2022 Toyota Corolla, TEST123', 'Delete'), dots: 'Actions for 2022 Toyota Corolla, TEST123' },
    name: 'Delete 2022 Toyota Corolla, TEST123?', says: ['Are you sure you want to delete this vehicle?'], cancel: 'Cancel', save: 'Delete', red: true,
    request: ['DELETE /vehicles/v-1', undefined],
  },
  'Delete an instructor': {
    before: () => { school.instructors = [{ id: 'i-dana', fullName: 'Dana Kim', status: 'active', email: 'dana@example.com', employmentType: 'w2_employee' }]; },
    page: { of: <InstructorsPage />, opener: () => fromMenu('Actions for Dana Kim', 'Delete'), dots: 'Actions for Dana Kim' },
    name: 'Delete Dana Kim?', says: ['Are you sure you want to delete this instructor?'], cancel: 'Cancel', save: 'Delete', red: true,
    request: ['DELETE /instructors/i-dana', undefined],
  },
};
const NAMES = Object.keys(WINDOWS);
const only = (test: (one: Case) => unknown) => NAMES.filter((name) => test(WINDOWS[name]));

let at = '';
let back = () => {};
const Router: React.FC = () => {
  history.useFollowHistory?.();
  const navigate = useNavigate();
  at = useLocation().pathname;
  back = () => navigate(-1);
  return null;
};
const Host: React.FC<{ drawn: NonNullable<Case['drawn']> }> = ({ drawn }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open the window</button>
      {open && drawn(() => setOpen(false))}
    </>
  );
};

const windowOf = (name: string) => screen.queryByRole('dialog', { name: WINDOWS[name].name });
async function show(name: string) {
  const { drawn, page, before } = WINDOWS[name];
  before?.();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={['/before', '/here']} initialIndex={1}>
        <Router />
        <main>{drawn ? <Host drawn={drawn} /> : page!.of}</main>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const opener = page ? await page.opener() : button('Open the window');
  opener.focus();
  return opener;
}
async function open(name: string) {
  const opener = await show(name);
  fireEvent.click(opener);
  await waitFor(() => expect(windowOf(name)).toBeInTheDocument());
  await WINDOWS[name].ready?.();
  await look();
  const dots = WINDOWS[name].page?.dots;
  return { opener: dots ? button(dots) : opener, dialog: windowOf(name)! };
}
/** Its own X, at the top. */
const x = () => {
  const all = within(top()).getAllByRole('button').filter((b) => /^close/i.test(b.getAttribute('aria-label') ?? ''));
  expect(all).toHaveLength(1);
  return all[0];
};
const top = () => screen.getAllByRole('dialog').slice(-1)[0];
const pressBack = () => act(async () => back());
const beside = () => fireEvent.click(document.querySelector('[data-modal]')!.firstElementChild!);
const WAYS: Record<string, () => unknown> = {
  X: () => fireEvent.click(x()),
  Escape: () => fireEvent.keyDown(top(), { key: 'Escape' }),
  Back: pressBack,
};
/** Saved: it is gone, or shows what was made and then goes. */
const doneWith = async (name: string) => {
  const { after } = WINDOWS[name];
  if (after) {
    expect(await screen.findByRole('dialog', { name: after })).toBeInTheDocument();
    await look();
    fireEvent.click(button('Done'));
  }
  const { then } = WINDOWS[name];
  if (then) {
    expect(await screen.findByText(then[0])).toBeInTheDocument();
    await look();
    fireEvent.click(button(then[1]));
  }
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};
const save = (name: string) => within(windowOf(name)!).getAllByRole('button', { name: WINDOWS[name].save }).slice(-1)[0];

beforeEach(() => {
  installSchool();
  who.role = 'owner';
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

// Passes on the code before §133 too: only the frame has changed. It looks at nothing of the
// frame, and answers yes in the browser's own question where that was still the window.
describe('what is sent is what was sent before', () => {
  it.each(only((one) => one.request))('%s', async (name) => {
    const { request, edit, ready, save: main } = WINDOWS[name];
    const opener = await show(name);
    fireEvent.click(opener);
    await ready?.();
    await settle(5);
    edit?.();
    const [last] = screen.queryAllByRole('button', { name: main }).slice(-1);
    if (writes().length === 0) fireEvent.click(last);
    await waitFor(() => expect(school.calls.filter((c) => !c.call.startsWith('GET')).map((c) => [c.call, c.body])).toEqual([request]));
  });
});

describe.each(NAMES)('%s', (name) => {
  const one = WINDOWS[name];

  it('is a window with a title, an X and the words it always had', async () => {
    const { dialog } = await open(name);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(dialog.closest('[data-modal]')).not.toBeNull();
    expect(dialog).toHaveClass('window-glass');
    expect(within(dialog).getAllByRole('heading')[0]).toBeInTheDocument();
    expect(x()).toBeEnabled();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    for (const words of one.says) expect(dialog.textContent).toContain(words);
    // The buttons are in the part that never scrolls.
    if (one.save) {
      expect(save(name).closest('[data-buttons]')).not.toBeNull();
      expect(save(name).closest('[data-scrolls]')).toBeNull();
      expect(save(name).className.includes('bg-red-600')).toBe(Boolean(one.red));
    }
  });

  it.each([...Object.keys(WAYS), ...(one.cancel ? ['Cancel'] : [])])('%s closes it, and nothing else', async (way) => {
    const { opener } = await open(name);
    await (way === 'Cancel' ? fireEvent.click(button(one.cancel!)) : WAYS[way]());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(at).toBe('/here');
    expect(writes()).toEqual([]);
    expect(opener).toHaveFocus();
    // Nothing of it was left in the history.
    await pressBack();
    expect(at).toBe('/before');
  });

  it(`a press beside it ${one.justShows ? 'closes it too' : 'does nothing'}`, async () => {
    const { opener } = await open(name);
    beside();
    await settle();
    if (one.justShows) {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(opener).toHaveFocus();
    } else expect(windowOf(name)).toBeInTheDocument();
  });

  if (one.edit && one.kept) {
    it.each([...Object.keys(WAYS), ...(one.asks ? ['Cancel'] : [])])('%s asks before what was typed or chosen is lost', async (way) => {
      const { opener } = await open(name);
      one.edit!();
      await look();
      const leave = () => (way === 'Cancel' ? fireEvent.click(button(one.cancel!)) : WAYS[way]());
      await leave();
      expect(await screen.findByRole('dialog', { name: LEAVE })).toBeInTheDocument();
      one.kept!();
      await look();
      // Back once more: the question goes, and what is under it stays.
      await pressBack();
      await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
      one.kept!();
      await look();
      await leave();
      await look();
      fireEvent.click(button('Leave'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await settle();
      expect(opener).toHaveFocus();
      expect(writes()).toEqual([]);
      await pressBack();
      expect(at).toBe('/before');
    });
  }

  if (one.save) {
    it('a fast double press saves once, and nothing closes it meanwhile', async () => {
      const { opener } = await open(name);
      one.edit?.();
      let release = () => {};
      school.holdWhen = (call) => (call === one.request![0] ? new Promise((ready) => (release = ready)) : undefined);
      const button = save(name);
      act(() => {
        fireEvent.click(button);
        fireEvent.click(button);
      });
      await waitFor(() => expect(writes()).toEqual([one.request![0]]));
      await look();
      for (const way of ['Escape', 'Back'] as const) {
        await WAYS[way]();
        await settle();
      }
      expect(x()).toBeDisabled();
      beside();
      // The same button, whatever it says while it saves.
      expect(document.body.contains(button)).toBe(true);
      fireEvent.click(button);
      expect(screen.getAllByRole('dialog')).toEqual([windowOf(name)]);
      one.kept?.();
      expect(at).toBe('/here');
      await act(async () => release());
      await doneWith(name);
      expect(writes()).toEqual([one.request![0]]);
      await settle();
      if (document.contains(opener)) expect(opener).toHaveFocus();
    });

    it('a failed save says why and keeps what was typed, and can be tried again', async () => {
      await open(name);
      one.edit?.();
      school.fail[one.request![0]] = 500;
      fireEvent.click(save(name));
      expect(await within(windowOf(name)!).findByRole('alert')).toHaveTextContent(one.refused ?? 'Refused 500');
      one.kept?.();
      school.fail = {};
      await look();
      fireEvent.click(save(name));
      await doneWith(name);
      expect(writes()).toEqual([one.request![0], one.request![0]]);
    });
  }
});
