import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { StudentModal } from './StudentModal';
import { studentsApi, guardiansApi, lessonsApi, enrollmentsApi, feeFlagsApi, classroomApi, certificatesApi } from '@/api';
import type { Student, GuardianCandidate, Lesson, Enrollment } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    studentsApi: {
      ...actual.studentsApi,
      create: vi.fn(),
      update: vi.fn(),
      createWithGuardian: vi.fn(),
      getById: vi.fn().mockResolvedValue({ data: { hasCompletedInternalDe: false } }),
      archive: vi.fn(),
      archiveHold: vi.fn(),
      clearArchiveHold: vi.fn(),
      getCloseOutPreview: vi.fn(),
      getWriteOffs: vi.fn().mockResolvedValue({ data: [] }),
    },
    guardiansApi: {
      ...actual.guardiansApi,
      findCandidates: vi.fn().mockResolvedValue({ data: [] }),
      findExactMatch: vi.fn().mockResolvedValue({ data: [] }),
      getStudentsForGuardian: vi.fn().mockResolvedValue({ data: [] }),
      getForStudent: vi.fn().mockResolvedValue({ data: [] }),
      linkToStudent: vi.fn(),
      unlinkFromStudent: vi.fn(),
      setPrimary: vi.fn(),
      updateRelationship: vi.fn(),
      create: vi.fn(),
    },
    lessonsApi: {
      getAll: vi.fn().mockResolvedValue({ data: [] }),
      getMostRecentByStudent: vi.fn().mockResolvedValue({ data: null }),
    },
    instructorsApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
    enrollmentsApi: {
      getForStudent: vi.fn().mockResolvedValue({ data: [] }),
      create: vi.fn().mockResolvedValue({ data: { id: 'enrollment-new' } }),
      update: vi.fn().mockResolvedValue({ data: {} }),
      complete: vi.fn().mockResolvedValue({ data: {} }),
      reopen: vi.fn().mockResolvedValue({ data: {} }),
      withdraw: vi.fn().mockResolvedValue({ data: {} }),
      enrollInBtw: vi.fn().mockResolvedValue({ data: { student: {}, enrollment: { id: 'enrollment-btw-new' } } }),
      getWithdrawalTranscript: vi.fn().mockResolvedValue({ content: 'transcript text', filename: 'transcript.txt' }),
    },
    certificatesApi: {
      getForEnrollments: vi.fn().mockResolvedValue({ data: {} }),
      record: vi.fn().mockResolvedValue({ data: {} }),
    },
    classroomApi: {
      getCohorts: vi.fn().mockResolvedValue({ data: [] }),
      joinCohort: vi.fn().mockResolvedValue({ data: {} }),
    },
    feeFlagsApi: {
      getOutstandingForStudent: vi.fn().mockResolvedValue({ data: [] }),
      waive: vi.fn(),
      recordPayment: vi.fn(),
      markStudentFeesPaid: vi.fn().mockResolvedValue({ data: [] }),
      getHistoryForStudent: vi.fn().mockResolvedValue({ data: [] }),
      undoPaidToInstructor: vi.fn().mockResolvedValue({ data: {} }),
    },
  };
});

function guardianCandidate(overrides: Partial<GuardianCandidate> = {}): GuardianCandidate {
  return {
    id: 'guardian-1',
    tenantId: 'tenant-1',
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane@example.com',
    phone: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    linkedStudentNames: [],
    ...overrides,
  } as GuardianCandidate;
}

// The school's today. Age (adult vs minor, turning 18) is judged on
// tenantNow.today (fix/date-decisions, ARCHITECTURE section 61), so the mock
// must provide one - before, there was none and age silently used the
// browser clock. It is the UTC calendar day of "now", the same day this
// file's relative birth dates (`new Date()` minus N years) represent when
// read as a DATE value, so their ages stay exact at any time of day. Created
// ONCE (vi.hoisted): returning a new object on every render would re-fire
// any effect keyed on tenantNow.
const tenantMock = vi.hoisted(() => {
  const today = new Date().toISOString().slice(0, 10);
  return {
    tenantNow: {
      timezone: 'America/Los_Angeles',
      today,
      tomorrow: today,
      currentTime: '12:00',
      weekStart: today,
      weekEnd: today,
      monthBoundaries: { start: today, end: today },
    },
  };
});

// The signed-in role - some actions are owner/admin only (§72). Owner
// unless a test says otherwise.
const authRole = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: authRole.role } }),
}));

// Stable object; a test may set defaultHoursRequired to the API's "6.00".
const tenantSettingsMock = vi.hoisted(() => ({ defaultHoursRequired: 6 as number | string }));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    tenant: null,
    tenantType: 'school',
    settings: tenantSettingsMock,
    tenantNow: tenantMock.tenantNow,
    loading: false,
    error: null,
    refreshSettings: vi.fn(),
    updateTheme: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  authRole.role = 'owner';
  (feeFlagsApi.getHistoryForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
});

function renderModal(
  student: Student | null = null,
  extraProps: Partial<ComponentProps<typeof StudentModal>> = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <StudentModal student={student} onClose={() => {}} {...extraProps} />
      </QueryClientProvider>
    </MemoryRouter>
  );
}

function editableStudent(overrides: Partial<Student> = {}): Student {
  return {
    id: 'student-1',
    tenantId: 'tenant-1',
    fullName: 'Existing Student',
    email: 'existing@example.com',
    phone: '5550100',
    status: 'active',
    enrollmentDate: new Date('2026-01-01'),
    totalHoursCompleted: 0,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  } as Student;
}

// student-dob-optional: date of birth must NEVER be required to create a
// student - replaces the prior "date of birth required" describe block,
// which tested the opposite (now-removed) behavior.
describe('StudentModal create form - date of birth is optional', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not mark the date of birth input as required on create', () => {
    renderModal();
    const dobInput = screen.getByTitle('Date of Birth') as HTMLInputElement;
    expect(dobInput).not.toBeRequired();
  });

  it('submits successfully with no date of birth at all, treating the student as a minor', async () => {
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'student-new-1', fullName: 'Jane Doe', dateOfBirth: null },
    });
    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], {
      target: { value: '5550100' },
    });

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    const [createdPayload] = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(createdPayload.dateOfBirth).toBeFalsy();
    // No email requirement either - an unknown DOB is never treated as an
    // adult (rule 4), so the adult-only email rule never applies.
    expect(screen.queryByText(/date of birth is required/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/email is required for adult/i)).not.toBeInTheDocument();
  });
});

// The success state after creating a student offers an optional "Book
// Lesson" action wired to the onBookLesson prop, preselecting the
// just-created student for the parent page's booking flow (Students.tsx
// wires this to SmartBookingForm). Creating a student without booking must
// stay a one-click path - the action is additive, never required, and
// "Close" alone is enough to finish.
describe('StudentModal - create success offers an optional "Book Lesson" action', () => {
  const createdStudent = {
    id: 'student-new-1',
    tenantId: 'tenant-1',
    fullName: 'Jane Doe',
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane.doe@example.com',
    phone: '5550100',
    status: 'active',
    enrollmentDate: new Date('2026-01-01'),
    totalHoursCompleted: 0,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  } as Student;

  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({ data: createdStudent });
  });

  function fillAndSubmitAdult() {
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_email_input')[0], {
      target: { value: 'jane.doe@example.com' },
    });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '1990-01-01' } });

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);
  }

  it('shows "Book Lesson" after a successful create when onBookLesson is provided, and clicking it calls onBookLesson with the created student and closes the modal', async () => {
    const onBookLesson = vi.fn();
    const onClose = vi.fn();
    renderModal(null, { onBookLesson, onClose });

    fillAndSubmitAdult();

    await waitFor(() => expect(screen.getByText(/student added!/i)).toBeInTheDocument());
    expect(screen.getByText(/Jane Doe is ready for their first lesson/i)).toBeInTheDocument();

    const bookButton = screen.getByRole('button', { name: /book lesson/i });
    fireEvent.click(bookButton);

    expect(onBookLesson).toHaveBeenCalledWith(createdStudent, null);
    expect(onClose).toHaveBeenCalled();
  });

  it('creating a student stays a one-click path - "Close" dismisses without booking, even when onBookLesson is provided', async () => {
    const onBookLesson = vi.fn();
    const onClose = vi.fn();
    renderModal(null, { onBookLesson, onClose });

    fillAndSubmitAdult();

    await waitFor(() => expect(screen.getByText(/student added!/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /^close$/i }));

    expect(onClose).toHaveBeenCalled();
    expect(onBookLesson).not.toHaveBeenCalled();
  });

  it('does not show "Book Lesson" when onBookLesson is not provided - booking remains optional, not required', async () => {
    renderModal(null, {});

    fillAndSubmitAdult();

    await waitFor(() => expect(screen.getByText(/student added!/i)).toBeInTheDocument());

    expect(screen.queryByRole('button', { name: /book lesson/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^close$/i })).toBeInTheDocument();
  });
});

// Regression coverage: the create-success block previously showed "Book
// Lesson" unconditionally ({onBookLesson && (...)}, no program check at
// all) - wrong for a Driver Education creation, which never books a
// lesson. Branches on initialProgramType/initialCohortId (the same state
// StudentModal already tracks for the creation-time program toggle):
// driver_training -> "Book Lesson" (unchanged); driver_education with no
// cohort picked -> "Go to Classroom" (navigates to /classroom); driver_
// education WITH a cohort already picked at creation -> no lesson/
// classroom button at all, since creation + enrollment + join already
// completed in one step.
describe('StudentModal - program-aware create-success block', () => {
  const createdAdult = {
    id: 'student-new-3',
    tenantId: 'tenant-1',
    fullName: 'Adult Student',
    firstName: 'Adult',
    lastName: 'Student',
    email: 'adult.student@example.com',
    phone: '5550100',
    status: 'active',
    enrollmentDate: new Date('2026-01-01'),
    totalHoursCompleted: 0,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  } as Student;

  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({ data: createdAdult });
    (classroomApi.getCohorts as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: 'cohort-1',
          tenantId: 'tenant-1',
          name: 'Fall Weekend Class',
          teacherInstructorId: 'instructor-1',
          capacity: 20,
          status: 'scheduled',
          createdBy: null,
          createdAt: '2026-01-01',
          updatedAt: '2026-01-01',
          enrolledCount: 5,
          sessions: [
            { id: 's1', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 1, sessionDate: '2026-10-03', startTime: '08:00', endTime: '14:00' },
          ],
        },
      ],
    });
    (classroomApi.joinCohort as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'de-enrollment-1', programType: 'driver_education' } as Enrollment],
    });
  });

  function fillBasicFields() {
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Adult' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Student' } });
    fireEvent.change(document.getElementsByName('student_email_input')[0], {
      target: { value: 'adult.student@example.com' },
    });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '1990-01-01' } });
  }

  it('driver_training creation shows "Book Lesson", not "Go to Classroom"', async () => {
    renderModal(null, { onBookLesson: vi.fn() });

    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(screen.getByText(/student added!/i)).toBeInTheDocument());
    expect(screen.getByText(/adult student is ready for their first lesson/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /book lesson/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /go to classroom/i })).not.toBeInTheDocument();
  });

  it('driver_education creation with NO cohort selected shows "Go to Classroom", not "Book Lesson"', async () => {
    renderModal(null, { onBookLesson: vi.fn() });

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    fireEvent.click(await screen.findByRole('button', { name: 'online' })); // avoid the cohort picker entirely
    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(screen.getByText(/student added!/i)).toBeInTheDocument());
    expect(screen.getByText(/adult student is enrolled in driver education - assign them to a class when ready/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /go to classroom/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /book lesson/i })).not.toBeInTheDocument();
  });

  it('driver_education creation WITH a cohort already selected shows neither button - a clean done state', async () => {
    renderModal(null, { onBookLesson: vi.fn() });

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    fireEvent.click(await screen.findByText('Fall Weekend Class'));
    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(screen.getByText(/student added!/i)).toBeInTheDocument());
    expect(screen.getByText(/adult student is enrolled in driver education and assigned to their class/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /book lesson/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /go to classroom/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^close$/i })).toBeInTheDocument();
  });

  it('"Go to Classroom" navigates to /classroom and closes the modal', async () => {
    const onClose = vi.fn();
    renderModal(null, { onClose });

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    fireEvent.click(await screen.findByRole('button', { name: 'online' }));
    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(screen.getByText(/student added!/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /go to classroom/i }));

    expect(onClose).toHaveBeenCalled();
  });
});

describe('StudentModal - program toggle at creation', () => {
  const createdStudent = {
    id: 'student-new-2',
    tenantId: 'tenant-1',
    fullName: 'Jane Doe',
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane.doe@example.com',
    phone: '5550100',
    status: 'active',
    enrollmentDate: new Date('2026-01-01'),
    totalHoursCompleted: 0,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  } as Student;

  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({ data: createdStudent });
    (classroomApi.getCohorts as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: 'cohort-1',
          tenantId: 'tenant-1',
          name: 'Fall Weekend Class',
          teacherInstructorId: 'instructor-1',
          capacity: 20,
          status: 'scheduled',
          createdBy: null,
          createdAt: '2026-01-01',
          updatedAt: '2026-01-01',
          enrolledCount: 5,
          sessions: [
            { id: 's1', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 1, sessionDate: '2026-10-03', startTime: '08:00', endTime: '14:00' },
            { id: 's2', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 2, sessionDate: '2026-10-04', startTime: '08:00', endTime: '14:00' },
            { id: 's3', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 3, sessionDate: '2026-10-10', startTime: '08:00', endTime: '14:00' },
            { id: 's4', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 4, sessionDate: '2026-10-11', startTime: '08:00', endTime: '14:00' },
          ],
        },
      ],
    });
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'de-enrollment-1', programType: 'driver_education' } as Enrollment],
    });
  });

  function fillBasicFields() {
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_email_input')[0], {
      target: { value: 'jane.doe@example.com' },
    });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '1990-01-01' } });
  }

  it('defaults to Behind-the-Wheel with no extra fields, matching current behavior', async () => {
    renderModal(null, {});

    expect(screen.getByRole('button', { name: 'Behind-the-Wheel' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/driver education details/i)).not.toBeInTheDocument();

    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    const submittedData = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(submittedData.initialEnrollment).toEqual({ programType: 'driver_training' });
    expect(classroomApi.joinCohort).not.toHaveBeenCalled();
  });

  it('switching to Driver Education reveals delivery mode, defaulting to Classroom with an inline cohort picker', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));

    expect(await screen.findByText(/driver education details/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'classroom' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Fall Weekend Class')).toBeInTheDocument();
    expect(screen.getByText('5/20')).toBeInTheDocument();
  });

  it('the course fee field pre-fills to the tenant default and stays editable', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));

    const costInput = (await screen.findByLabelText(/course fee/i)) as HTMLInputElement;
    expect(costInput.value).toBe('150');

    fireEvent.change(costInput, { target: { value: '199' } });
    expect(costInput.value).toBe('199');

    fillBasicFields();
    fireEvent.click(screen.getByText('Fall Weekend Class'));
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    const submittedData = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(submittedData.initialEnrollment.totalCost).toBe(199);
  });

  it('the course fee re-prefills when switching delivery mode, as long as it has not been manually edited', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    const costInput = (await screen.findByLabelText(/course fee/i)) as HTMLInputElement;
    expect(costInput.value).toBe('150');

    fireEvent.click(screen.getByRole('button', { name: 'online' }));
    expect((await screen.findByLabelText(/course fee/i) as HTMLInputElement).value).toBe('150');
  });

  it('Online delivery shows no cohort picker and creates an online driver_education enrollment', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    fireEvent.click(await screen.findByRole('button', { name: 'online' }));

    expect(screen.queryByText('Fall Weekend Class')).not.toBeInTheDocument();

    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    const submittedData = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(submittedData.initialEnrollment).toEqual({ programType: 'driver_education', deDeliveryMode: 'online', totalCost: 150 });
    expect(classroomApi.joinCohort).not.toHaveBeenCalled();
  });

  it('picking a cohort under Classroom joins it via joinCohort after creation, and the submit button reflects both actions', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    fireEvent.click(await screen.findByText('Fall Weekend Class'));

    expect(await screen.findByText(/create & enroll in fall weekend class/i)).toBeInTheDocument();

    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    const submittedData = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(submittedData.initialEnrollment).toEqual({ programType: 'driver_education', deDeliveryMode: 'classroom', totalCost: 150 });

    await waitFor(() => expect(classroomApi.joinCohort).toHaveBeenCalledWith('cohort-1', 'de-enrollment-1'));
  });

  // Item 6 of the DE-lifecycle-edges investigation: a concurrent admin can
  // fill the last spot between when this modal opened and when the join
  // actually runs. The student is already created by then (step 1 is its
  // own atomic transaction) - "Try a different class" lets the admin
  // recover in-modal instead of leaving them unenrolled with no path
  // forward but a separate trip to the Classroom page.
  it('offers "Try a different class" when joinCohort 400s (capacity race), and retrying against a different cohort succeeds', async () => {
    (classroomApi.getCohorts as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: 'cohort-1', tenantId: 'tenant-1', name: 'Fall Weekend Class', teacherInstructorId: 'instructor-1',
          capacity: 20, status: 'scheduled', createdBy: null, createdAt: '2026-01-01', updatedAt: '2026-01-01',
          enrolledCount: 5,
          sessions: [
            { id: 's1', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 1, sessionDate: '2026-10-03', startTime: '08:00', endTime: '14:00' },
            { id: 's2', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 2, sessionDate: '2026-10-04', startTime: '08:00', endTime: '14:00' },
            { id: 's3', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 3, sessionDate: '2026-10-10', startTime: '08:00', endTime: '14:00' },
            { id: 's4', tenantId: 'tenant-1', cohortId: 'cohort-1', curriculumDay: 4, sessionDate: '2026-10-11', startTime: '08:00', endTime: '14:00' },
          ],
        },
        {
          id: 'cohort-2', tenantId: 'tenant-1', name: 'Winter Class', teacherInstructorId: 'instructor-1',
          capacity: 20, status: 'scheduled', createdBy: null, createdAt: '2026-01-01', updatedAt: '2026-01-01',
          enrolledCount: 3,
          sessions: [
            { id: 's5', tenantId: 'tenant-1', cohortId: 'cohort-2', curriculumDay: 1, sessionDate: '2026-11-03', startTime: '08:00', endTime: '14:00' },
            { id: 's6', tenantId: 'tenant-1', cohortId: 'cohort-2', curriculumDay: 2, sessionDate: '2026-11-04', startTime: '08:00', endTime: '14:00' },
            { id: 's7', tenantId: 'tenant-1', cohortId: 'cohort-2', curriculumDay: 3, sessionDate: '2026-11-10', startTime: '08:00', endTime: '14:00' },
            { id: 's8', tenantId: 'tenant-1', cohortId: 'cohort-2', curriculumDay: 4, sessionDate: '2026-11-11', startTime: '08:00', endTime: '14:00' },
          ],
        },
      ],
    });
    (classroomApi.joinCohort as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce({ response: { data: { error: 'This cohort is at capacity' } } })
      .mockResolvedValueOnce({ data: {} });

    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    fireEvent.click(await screen.findByText('Fall Weekend Class'));

    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    expect(await screen.findByText(/this cohort is at capacity/i)).toBeInTheDocument();
    const retryButton = screen.getByRole('button', { name: /try a different class/i });
    fireEvent.click(retryButton);

    const pickerHeading = await screen.findByText('Pick a different class');
    const picker = pickerHeading.closest('div')!.parentElement as HTMLElement;
    const winterOption = within(picker).getByRole('button', { name: /winter class/i });
    fireEvent.click(winterOption);

    await waitFor(() =>
      expect(classroomApi.joinCohort).toHaveBeenLastCalledWith('cohort-2', 'de-enrollment-1')
    );
    await waitFor(() => expect(screen.queryByText(/this cohort is at capacity/i)).not.toBeInTheDocument());
  });

  it('Classroom with no cohort picked creates the student without joining any cohort - "assign later" stays valid', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    await screen.findByText('Fall Weekend Class'); // Classroom picker visible, nothing selected

    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    const submittedData = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(submittedData.initialEnrollment).toEqual({ programType: 'driver_education', deDeliveryMode: 'classroom', totalCost: 150 });
    expect(classroomApi.joinCohort).not.toHaveBeenCalled();
  });

  it('a full cohort is disabled in the picker and cannot be selected', async () => {
    (classroomApi.getCohorts as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: 'cohort-full',
          tenantId: 'tenant-1',
          name: 'Full Class',
          teacherInstructorId: null,
          capacity: 5,
          status: 'scheduled',
          createdBy: null,
          createdAt: '2026-01-01',
          updatedAt: '2026-01-01',
          enrolledCount: 5,
          sessions: [],
        },
      ],
    });

    renderModal(null, {});
    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));

    const fullCohortButton = await screen.findByRole('button', { name: /full class/i });
    expect(fullCohortButton).toBeDisabled();
  });

  // Program-appropriate fields: a Driver Education student has no
  // learner's permit yet (they earn one BY completing DE - the permit is
  // then the prerequisite for BTW) and training hours is a BTW-only
  // concept (the fixed 30-hour DE requirement isn't a per-student input).
  it('Behind-the-Wheel (default) shows the learner\'s permit fields and training hours', () => {
    renderModal(null, {});

    expect(screen.getByText("Learner's Permit")).toBeInTheDocument();
    expect(document.querySelector('input[name="permit_number_input"]')).toBeInTheDocument();
    expect(document.querySelector('input[name="permit_issue_input"]')).toBeInTheDocument();
    expect(document.querySelector('input[name="permit_expiry_input"]')).toBeInTheDocument();
    expect(screen.getByText('Training Hours')).toBeInTheDocument();
    expect(document.querySelector('input[name="hoursRequired"]')).toBeInTheDocument();
  });

  it('Driver Education hides the learner\'s permit fields and the training-hours input entirely', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    await screen.findByText(/driver education details/i);

    expect(screen.queryByText("Learner's Permit")).not.toBeInTheDocument();
    expect(document.querySelector('input[name="permit_number_input"]')).not.toBeInTheDocument();
    expect(document.querySelector('input[name="permit_issue_input"]')).not.toBeInTheDocument();
    expect(document.querySelector('input[name="permit_expiry_input"]')).not.toBeInTheDocument();
    expect(screen.queryByText('Training Hours')).not.toBeInTheDocument();
    expect(document.querySelector('input[name="hoursRequired"]')).not.toBeInTheDocument();

    // Notes stays visible for both programs - only the BTW-specific permit
    // block and hours input are gated, not the whole section.
    expect(document.querySelector('textarea[name="student_notes_input"]')).toBeInTheDocument();
  });

  it('DE creation still submits successfully with permit fields never having existed on the form', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    await screen.findByText(/driver education details/i);
    fireEvent.click(await screen.findByRole('button', { name: 'online' }));

    fillBasicFields();
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    const submittedData = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    // No permit fields were ever rendered/edited - they stay at their
    // untouched initial empty-string default, which the backend persists
    // as NULL (correct: no permit yet), not a missing/omitted value.
    expect(submittedData.learnerPermitNumber).toBe('');
  });

  // Home address: optional for DE (still present/fillable, never blocks
  // submission), unchanged/as-today for BTW (also never blocks submission
  // today - no required attribute has ever been set on these fields; DE
  // gets an explicit "(optional)" hint so the admin isn't left guessing).
  it('Behind-the-Wheel shows the Home Address heading with no "(optional)" hint', () => {
    renderModal(null, {});

    const heading = screen.getByText('Home Address').closest('h3')!;
    expect(within(heading).queryByText('(optional)')).not.toBeInTheDocument();
  });

  it('Driver Education shows an explicit "(optional)" hint on Home Address, and address stays fillable', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    await screen.findByText(/driver education details/i);

    const heading = screen.getByText('Home Address').closest('h3')!;
    expect(within(heading).getByText('(optional)')).toBeInTheDocument();

    // Still present and fillable - not removed, just not required.
    const streetInput = document.querySelector('input[name="student_street_input"]') as HTMLInputElement;
    expect(streetInput).toBeInTheDocument();
    expect(streetInput).not.toBeRequired();
  });

  it('DE creation submits successfully with no address entered at all', async () => {
    renderModal(null, {});

    fireEvent.click(screen.getByRole('button', { name: 'Driver Education' }));
    await screen.findByText(/driver education details/i);
    fireEvent.click(await screen.findByRole('button', { name: 'online' }));

    fillBasicFields(); // deliberately no address fields filled
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
  });
});

// Create-mode auto-scroll: as each section is completed, the next one
// scrolls into view instead of requiring the user to scroll manually.
// scrollIntoView/matchMedia are polyfilled globally in src/test/setup.ts
// (jsdom implements neither) - here they're spied on to assert calls.
describe('StudentModal - create-mode auto-scroll', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
  });

  it('scrolls the Address section into view once Basic Info is complete', () => {
    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();

    // A real 10-digit number, not the file's usual '5550100' placeholder -
    // Basic Info's completion check uses hasAtLeastOnePhone (>=10 digits),
    // the same stricter validity check the submit button itself gates on.
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5551234567' } });

    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'smooth', block: 'start' })
    );
  });

  it('scrolls the Guardian section into view once Address is complete', () => {
    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5551234567' } });
    (Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mockClear();

    fireEvent.change(document.getElementsByName('student_street_input')[0], { target: { value: '123 Main St' } });
    fireEvent.change(document.getElementsByName('student_city_input')[0], { target: { value: 'San Diego' } });
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();

    fireEvent.change(document.getElementsByName('student_zip_input')[0], { target: { value: '92101' } });

    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('does not re-trigger a scroll when a field is edited again after its section was already complete', () => {
    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5551234567' } });
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);

    // Editing the now-complete section again must never re-fire the jump -
    // this is what keeps the feature from fighting the user's own scrolling.
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Janet' } });
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('uses an instant jump instead of a smooth scroll when prefers-reduced-motion is set', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    } as unknown as MediaQueryList));

    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5551234567' } });

    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'auto', block: 'start' })
    );
  });

  it('never auto-scrolls in edit mode', () => {
    const student = editableStudent();
    renderModal(student);

    const firstNameInputs = document.getElementsByName('student_firstname_input');
    if (firstNameInputs.length > 0) {
      fireEvent.change(firstNameInputs[0], { target: { value: 'Updated' } });
    }
    const phoneInputs = document.getElementsByName('student_phone_input');
    if (phoneInputs.length > 0) {
      fireEvent.change(phoneInputs[0], { target: { value: '5559999' } });
    }

    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('scrolls to the bottom (success block) once the student is created', async () => {
    const created = {
      id: 'student-new-2',
      tenantId: 'tenant-1',
      fullName: 'Jane Doe',
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane.doe@example.com',
      phone: '5550100',
      status: 'active',
      enrollmentDate: new Date('2026-01-01'),
      totalHoursCompleted: 0,
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
    } as Student;
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({ data: created });

    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_email_input')[0], { target: { value: 'jane.doe@example.com' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '1990-01-01' } });
    (Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mockClear();

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(screen.getByText(/student added!/i)).toBeInTheDocument());

    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'end' })
    );
  });
});

// "Book Lesson" on an existing student's record is the single booking
// entry point - there is no separate "Book Again" button. When a most
// recent lesson exists, clicking it passes that lesson along so the
// caller (Students.tsx) can prefill the wizard; with no history it's
// still shown, just passing null.
describe('StudentModal - "Book Lesson" entry point (edit mode)', () => {
  function mostRecentLesson(overrides: Partial<Lesson> = {}): Lesson {
    return {
      id: 'lesson-1',
      tenantId: 'tenant-1',
      studentId: 'student-1',
      instructorId: 'instructor-1',
      vehicleId: 'vehicle-1',
      date: '2026-08-01',
      startTime: '14:00:00',
      endTime: '16:00:00',
      duration: 120,
      lessonType: 'behind_wheel',
      pickupAddress: '123 Main St, 90008',
      cost: 75,
      status: 'completed',
      createdAt: new Date('2026-08-01'),
      updatedAt: new Date('2026-08-01'),
      ...overrides,
    } as Lesson;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getMostRecentByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });
  });

  it('when the student has a most recent lesson, clicking "Book Lesson" calls onBookLesson with the student and that lesson, then closes', async () => {
    const lesson = mostRecentLesson();
    (lessonsApi.getMostRecentByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: lesson });
    const onBookLesson = vi.fn();
    const onClose = vi.fn();
    const student = editableStudent();

    renderModal(student, { onBookLesson, onClose });

    await waitFor(() => expect(lessonsApi.getMostRecentByStudent).toHaveBeenCalled());
    const bookButton = await screen.findByRole('button', { name: /book lesson/i });
    fireEvent.click(bookButton);

    expect(onBookLesson).toHaveBeenCalledWith(student, lesson);
    expect(onClose).toHaveBeenCalled();
  });

  it('when the student has no lesson history, "Book Lesson" is still shown and calls onBookLesson with null instead of a lesson', async () => {
    (lessonsApi.getMostRecentByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });
    const onBookLesson = vi.fn();
    const student = editableStudent();

    renderModal(student, { onBookLesson });

    await waitFor(() => expect(lessonsApi.getMostRecentByStudent).toHaveBeenCalled());
    const bookButton = await screen.findByRole('button', { name: /book lesson/i });
    fireEvent.click(bookButton);

    expect(onBookLesson).toHaveBeenCalledWith(student, null);
  });

  it('does not show "Book Lesson" when onBookLesson is not provided, even with lesson history', async () => {
    (lessonsApi.getMostRecentByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: mostRecentLesson() });

    renderModal(editableStudent(), {});

    await waitFor(() => expect(lessonsApi.getMostRecentByStudent).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /book lesson/i })).not.toBeInTheDocument();
  });
});

// Regression coverage: the backend guardian-feature session renamed
// emergencyContactName -> emergencyContactFirstName/emergencyContactLastName
// (and emergencyContact2Name -> its first/last split) and dropped the
// legacy emergencyContact field entirely. StudentModal previously still
// submitted the old field names, which the backend silently ignored -
// parent contact names typed into the form were discarded on save with
// no error. This locks the submitted payload to the new field contract.
describe('StudentModal create form - emergency contact field contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });
  });

  it('renders separate first/last name inputs for the parent/guardian contact once enabled', () => {
    renderModal();
    fireEvent.click(screen.getByLabelText(/add an emergency contact/i));
    expect(document.getElementsByName('guardian_firstname_input')).toHaveLength(1);
    expect(document.getElementsByName('guardian_lastname_input')).toHaveLength(1);
    // The old single combined-name input no longer exists.
    expect(document.getElementsByName('guardian_name_input')).toHaveLength(0);
  });

  it('submits emergencyContactFirstName/emergencyContactLastName and omits the legacy fields', async () => {
    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_email_input')[0], {
      target: { value: 'jane.doe@example.com' },
    });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '2010-01-01' } });

    fireEvent.click(screen.getByLabelText(/add an emergency contact/i));
    fireEvent.change(document.getElementsByName('guardian_firstname_input')[0], { target: { value: 'Parent' } });
    fireEvent.change(document.getElementsByName('guardian_lastname_input')[0], { target: { value: 'Contact' } });
    fireEvent.change(document.getElementsByName('guardian_phone_input')[0], { target: { value: '5551234567' } });

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalledTimes(1));
    const payload = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];

    expect(payload.emergencyContactFirstName).toBe('Parent');
    expect(payload.emergencyContactLastName).toBe('Contact');
    expect(payload).not.toHaveProperty('emergencyContact');
    expect(payload).not.toHaveProperty('emergencyContactName');
    expect(payload).not.toHaveProperty('emergencyContact2Name');
  });
});

describe('StudentModal - progressive emergency contact disclosure (item 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });
  });

  it('starts unchecked and hides the contact fields for a blank create-mode student', () => {
    renderModal();
    const checkbox = screen.getByLabelText(/add an emergency contact/i) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(document.getElementsByName('guardian_firstname_input')).toHaveLength(0);
  });

  it('starts checked and shows the contact fields when editing a student with existing emergency-contact data', () => {
    renderModal(editableStudent({
      emergencyContactFirstName: 'Pat',
      emergencyContactLastName: 'Guardian',
      emergencyContactPhone: '5559998888',
    } as Partial<Student>));

    const checkbox = screen.getByLabelText(/add an emergency contact/i) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect((document.getElementsByName('guardian_firstname_input')[0] as HTMLInputElement).value).toBe('Pat');
  });

  it('hides the "+ Add secondary contact" button until the first contact has a name or phone', () => {
    renderModal();
    fireEvent.click(screen.getByLabelText(/add an emergency contact/i));

    expect(screen.queryByRole('button', { name: /\+ add secondary contact/i })).not.toBeInTheDocument();

    fireEvent.change(document.getElementsByName('guardian_firstname_input')[0], { target: { value: 'Parent' } });

    expect(screen.getByRole('button', { name: /\+ add secondary contact/i })).toBeInTheDocument();
  });

  it('unchecking the emergency contact checkbox does not clear already-entered data', () => {
    renderModal();
    fireEvent.click(screen.getByLabelText(/add an emergency contact/i));
    fireEvent.change(document.getElementsByName('guardian_firstname_input')[0], { target: { value: 'Parent' } });

    fireEvent.click(screen.getByLabelText(/add an emergency contact/i));
    expect(document.getElementsByName('guardian_firstname_input')).toHaveLength(0);

    fireEvent.click(screen.getByLabelText(/add an emergency contact/i));
    expect((document.getElementsByName('guardian_firstname_input')[0] as HTMLInputElement).value).toBe('Parent');
  });
});

// Regression coverage: the backend made students.email nullable - required
// only for adults (18+ by dateOfBirth), optional for minors. StudentModal
// previously hard-required email for every student (HTML `required` +
// disabled-button predicate), which blocked saving minors with no email
// even though the backend now allows it.
describe('StudentModal create form - email conditional on age', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });
  });

  function fillBasicFields(dob: string) {
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: dob } });
  }

  it('marks the email input as optional (not required) for a minor', () => {
    renderModal();
    fillBasicFields('2015-01-01'); // well under 18

    const emailInput = document.getElementsByName('student_email_input')[0] as HTMLInputElement;
    expect(emailInput).not.toBeRequired();
    expect(screen.getByText(/optional for minors/i)).toBeInTheDocument();
  });

  it('marks the email input as required for an adult', () => {
    renderModal();
    fillBasicFields('1990-01-01'); // well over 18

    const emailInput = document.getElementsByName('student_email_input')[0] as HTMLInputElement;
    expect(emailInput).toBeRequired();
  });

  it('a minor saves successfully with no email', async () => {
    renderModal();
    fillBasicFields('2015-01-01');

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalledTimes(1));
    const payload = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.email).toBe('');
    expect(screen.queryByText(/email is required/i)).not.toBeInTheDocument();
  });

  it('blocks submission with a clear message when an adult has no email', () => {
    renderModal();
    fillBasicFields('1990-01-01');

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    expect(screen.getByText(/email is required for adult students/i)).toBeInTheDocument();
    expect(studentsApi.create).not.toHaveBeenCalled();
  });

  it('an adult saves successfully once an email is provided', async () => {
    renderModal();
    fillBasicFields('1990-01-01');
    fireEvent.change(document.getElementsByName('student_email_input')[0], {
      target: { value: 'adult@example.com' },
    });

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalledTimes(1));
    const payload = (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.email).toBe('adult@example.com');
  });
});

// Regression coverage: the backend rejects marking a minor's program
// complete while needsGuardian is true, but the frontend previously gave
// no indication of this requirement anywhere in the form - an admin would
// only discover it after a rejected save. This surfaces the requirement
// proactively in the Parent/Guardian section.
describe('StudentModal - needsGuardian surfaced in the guardian section', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a warning when editing an existing student with needsGuardian=true', () => {
    renderModal(editableStudent({ needsGuardian: true }));
    expect(screen.getByText(/needs a linked guardian record/i)).toBeInTheDocument();
  });

  it('shows no warning when editing an existing student with needsGuardian=false', () => {
    renderModal(editableStudent({ needsGuardian: false }));
    expect(screen.queryByText(/needs a linked guardian record/i)).not.toBeInTheDocument();
  });

  it('shows the required-guardian asterisk and blank guardian fields for a new minor student', () => {
    renderModal(); // create mode, student is null

    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '2015-01-01' } });

    expect(screen.getByTitle('Required for minors before their program can be marked complete')).toBeInTheDocument();
    // Fields-first (item 1 of the add-flow UX fix): the blank guardian
    // entry fields are the default landing spot, not a search box. "First"
    // also matches the student's own first-name field, so scope the query.
    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    expect(newGuardianSection.querySelector('input[placeholder="First"]')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /link existing guardian/i })).toBeInTheDocument();
  });

  it('does not show the required-guardian asterisk for a new adult student, but the fields are still available', () => {
    renderModal();

    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '1990-01-01' } });

    expect(screen.queryByTitle('Required for minors before their program can be marked complete')).not.toBeInTheDocument();
    // Adults may also link a guardian - it's optional either way, not gated by age.
    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    expect(newGuardianSection.querySelector('input[placeholder="First"]')).toBeInTheDocument();
  });
});

// Constraint B: the frontend calls the backend matching endpoint and
// renders exactly what it returns - no client-side ranking/dedup. Only the
// query-param routing (which single field a free-text box maps to) is
// decided client-side.
describe('StudentModal - guardian type-ahead (Constraint B)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it('"Link existing guardian" reveals the search box, shows candidates with disambiguating context, and a "create new" fallback', async () => {
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        guardianCandidate({ id: 'g1', firstName: 'Jane', lastName: 'Smith', linkedStudentNames: ['Alice Smith', 'Bob Smith'] }),
      ],
    });

    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /link existing guardian/i }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'Smith' } });

    await waitFor(() => {
      expect(guardiansApi.findCandidates).toHaveBeenCalledWith({ lastName: 'Smith' });
    });

    expect(await screen.findByText(/Jane Smith/)).toBeInTheDocument();
    expect(screen.getByText(/Parent of: Alice Smith, Bob Smith/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create new guardian instead/i })).toBeInTheDocument();
  });

  it('routes an email-shaped query to the email param, not lastName', async () => {
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /link existing guardian/i }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), {
      target: { value: 'jane@example.com' },
    });

    await waitFor(() => {
      expect(guardiansApi.findCandidates).toHaveBeenCalledWith({ email: 'jane@example.com' });
    });
  });

  it('selecting a candidate shows it as selected and never calls a link/create endpoint before submit', async () => {
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [guardianCandidate({ id: 'g1', firstName: 'Jane', lastName: 'Doe' })],
    });

    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /link existing guardian/i }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'Doe' } });

    const candidateButton = await screen.findByText(/Jane Doe/);
    fireEvent.click(candidateButton);

    expect(screen.getByText('Change')).toBeInTheDocument();
    expect(studentsApi.createWithGuardian).not.toHaveBeenCalled();
  });

  it('"Create new guardian instead" (from the search picker) returns to the editable fields and is always present regardless of results', async () => {
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [guardianCandidate({ id: 'g1' })],
    });

    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /link existing guardian/i }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'Doe' } });
    await screen.findByText(/Jane Doe/);

    fireEvent.click(screen.getByRole('button', { name: /create new guardian instead/i }));

    expect(screen.getByText('New Guardian')).toBeInTheDocument();
  });
});

// The "New Guardian" block starts light (name only) and expands to reveal
// phone/email once the admin actually begins entering this guardian - not
// upfront. Once revealed, phone/email are grouped under one label so they
// read as "this guardian's contact info," not two unrelated fields. This
// is the SAME newGuardianFields state the submit path already sends to
// createWithGuardian/linkGuardian, so the captured values are exactly
// what feeds student.primaryGuardian and the "(Guardian)" contact-fallback
// display elsewhere (getStudentContactDisplay) - no parallel data path.
describe('StudentModal - guardian progressive reveal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it('shows only name fields when the New Guardian block first opens - phone/email are hidden', async () => {
    renderModal();

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    expect(newGuardianSection.querySelector('input[placeholder="First"]')).toBeInTheDocument();
    expect(newGuardianSection.querySelector('input[placeholder="Last"]')).toBeInTheDocument();
    expect(newGuardianSection.querySelector('input[placeholder="email@example.com"]')).not.toBeInTheDocument();
    expect(newGuardianSection.querySelector('input[type="tel"]')).not.toBeInTheDocument();
    expect(screen.queryByText("Guardian's contact info")).not.toBeInTheDocument();
  });

  it('typing a first name reveals phone and email, grouped under one label', async () => {
    renderModal();

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const firstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    fireEvent.change(firstNameInput, { target: { value: 'J' } });

    expect(screen.getByText("Guardian's contact info")).toBeInTheDocument();
    expect(newGuardianSection.querySelector('input[placeholder="email@example.com"]')).toBeInTheDocument();
    expect(newGuardianSection.querySelector('input[type="tel"]')).toBeInTheDocument();
  });

  it('typing a last name (with no first name) also reveals phone and email', async () => {
    renderModal();

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const lastNameInput = newGuardianSection.querySelector('input[placeholder="Last"]') as HTMLInputElement;
    fireEvent.change(lastNameInput, { target: { value: 'Doe' } });

    expect(newGuardianSection.querySelector('input[placeholder="email@example.com"]')).toBeInTheDocument();
    expect(newGuardianSection.querySelector('input[type="tel"]')).toBeInTheDocument();
  });

  it('captured guardian phone/email are sent through the same createWithGuardian call - the existing data path, not a new one', async () => {
    (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { student: { id: 'student-1', fullName: 'New Student' }, guardians: [{ guardian: { id: 'g1' }, link: { id: 'link-1' } }] },
    });

    renderModal();
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'New' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Student' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '2015-01-01' } });

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const firstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    fireEvent.change(firstNameInput, { target: { value: 'Pat' } });
    const lastNameInput = newGuardianSection.querySelector('input[placeholder="Last"]') as HTMLInputElement;
    fireEvent.change(lastNameInput, { target: { value: 'Guardian' } });
    const emailInput = newGuardianSection.querySelector('input[placeholder="email@example.com"]') as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: 'pat.guardian@example.com' } });
    const phoneInput = newGuardianSection.querySelector('input[type="tel"]') as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: '5559998888' } });

    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));
    await waitFor(() => expect(screen.queryByText(/no guardians linked yet/i)).not.toBeInTheDocument());

    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.createWithGuardian).toHaveBeenCalledTimes(1));
    const call = (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.guardians[0]).toMatchObject({
      mode: 'new',
      firstName: 'Pat',
      lastName: 'Guardian',
      email: 'pat.guardian@example.com',
      phone: '(555) 999-8888',
    });
  });

  it('the red asterisk for a minor still shows on the Guardian heading', () => {
    renderModal();
    fireEvent.change(document.getElementsByName('student_dob_input')[0], { target: { value: '2015-01-01' } });

    const heading = screen.getByText('Guardian').closest('h3')!;
    expect(within(heading).getByText('*')).toBeInTheDocument();
  });
});

// Constraint A: creating a student with one or more guardians must go
// through the single atomic endpoint, never create() followed by separate
// link calls - not even for multiple staged guardians (item 4).
describe('StudentModal - atomic create with guardian (Constraint A)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        guardianCandidate({ id: 'g1', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' }),
        guardianCandidate({ id: 'g2', firstName: 'John', lastName: 'Doe', email: 'john@example.com' }),
      ],
    });
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { student: { id: 'student-1', fullName: 'Minor Student' }, guardians: [{ guardian: { id: 'g1' }, link: { id: 'link-1' } }] },
    });
  });

  function fillBasicFields() {
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Minor' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Student' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '2015-01-01' } });
  }

  async function stageExistingGuardian(name: RegExp, isFirst = false) {
    if (!isFirst) {
      // After the first stage, the picker collapses; reopening it via
      // "+ Add guardian" lands back on the fields-first default, so
      // "Link existing guardian" is needed again to reach the search box.
      fireEvent.click(screen.getByRole('button', { name: /^\+?\s*add guardian$/i }));
    }
    fireEvent.click(screen.getByRole('button', { name: /link existing guardian/i }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'Doe' } });
    const candidateButton = await screen.findByText(name);
    fireEvent.click(candidateButton);
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));
  }

  it('calls studentsApi.createWithGuardian (not create) when an existing guardian is staged, and never calls create()', async () => {
    renderModal();
    fillBasicFields();
    await stageExistingGuardian(/Jane Doe/, true);

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.createWithGuardian).toHaveBeenCalledTimes(1));
    expect(studentsApi.create).not.toHaveBeenCalled();

    const payload = (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.guardians).toEqual([{ mode: 'existing', guardianId: 'g1', relationship: undefined, isPrimary: true }]);
  });

  it('calls studentsApi.createWithGuardian with mode=new when a new guardian is staged via the fields-first default, and never calls create()', async () => {
    renderModal();
    fillBasicFields();

    // Fields-first (item 1): no click needed to reach the new-guardian
    // fields - they're already open by default.
    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const firstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    const lastNameInput = newGuardianSection.querySelector('input[placeholder="Last"]') as HTMLInputElement;
    fireEvent.change(firstNameInput, { target: { value: 'New' } });
    fireEvent.change(lastNameInput, { target: { value: 'Guardian' } });
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.createWithGuardian).toHaveBeenCalledTimes(1));
    expect(studentsApi.create).not.toHaveBeenCalled();

    const payload = (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.guardians).toHaveLength(1);
    expect(payload.guardians[0].mode).toBe('new');
    expect(payload.guardians[0].firstName).toBe('New');
    expect(payload.guardians[0].lastName).toBe('Guardian');
  });

  // Regression coverage: hasAtLeastOnePhone only checked the student's own
  // phone/emergencyContactPhone, so a minor whose real contact is a staged
  // guardian's phone couldn't enable Create at all, even though the backend
  // (createStudentWithGuardian) accepts exactly this case.
  it('enables Create and submits for a minor with no phone of their own when a staged guardian has a phone', async () => {
    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Minor' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Student' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '2015-01-01' } });
    // Deliberately no student_phone_input and no student_email_input.

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const firstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    const lastNameInput = newGuardianSection.querySelector('input[placeholder="Last"]') as HTMLInputElement;
    fireEvent.change(firstNameInput, { target: { value: 'Guardian' } });
    fireEvent.change(lastNameInput, { target: { value: 'Contact' } });

    // Phone/email are progressively revealed only once a name is entered -
    // re-query after the name change reveals them.
    const phoneInput = newGuardianSection.querySelector('input[type="tel"]') as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: '5551234567' } });

    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    await waitFor(() => expect(guardiansApi.findExactMatch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(/no guardians linked yet/i)).not.toBeInTheDocument());
    expect(screen.queryByText(/phone required/i)).not.toBeInTheDocument();

    const createButton = screen.getByRole('button', { name: /create student/i });
    expect(createButton).not.toBeDisabled();

    fireEvent.click(createButton);

    await waitFor(() => expect(studentsApi.createWithGuardian).toHaveBeenCalledTimes(1));
    expect(studentsApi.create).not.toHaveBeenCalled();
  });

  it('keeps Create disabled for a minor with no phone/email of their own and no guardian staged', () => {
    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Minor' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Student' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '2015-01-01' } });
    // No phone, no email, and the new-guardian fields are left blank -
    // never staged via "Add Guardian".

    const createButton = screen.getByRole('button', { name: /create student/i });
    expect(createButton).toBeDisabled();
  });

  it('keeps Create disabled for an adult with no phone of their own, even if a guardian is staged', async () => {
    renderModal();

    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Adult' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Student' } });
    fireEvent.change(document.getElementsByName('student_email_input')[0], { target: { value: 'adult@example.com' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '1990-01-01' } });

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const firstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    const lastNameInput = newGuardianSection.querySelector('input[placeholder="Last"]') as HTMLInputElement;
    fireEvent.change(firstNameInput, { target: { value: 'Guardian' } });
    fireEvent.change(lastNameInput, { target: { value: 'Contact' } });

    const phoneInput = newGuardianSection.querySelector('input[type="tel"]') as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: '5551234567' } });
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    expect(screen.getByText(/phone required/i)).toBeInTheDocument();
    expect(studentsApi.createWithGuardian).not.toHaveBeenCalled();
    expect(studentsApi.create).not.toHaveBeenCalled();
  });

  it('plain create() is still used when no guardian is staged (adults, or minors deferring guardian setup)', async () => {
    renderModal();
    fillBasicFields();

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.create).toHaveBeenCalledTimes(1));
    expect(studentsApi.createWithGuardian).not.toHaveBeenCalled();
  });

  it('staging two guardians and submitting sends both in ONE createWithGuardian call - never create() or a separate link call', async () => {
    renderModal();
    fillBasicFields();
    await stageExistingGuardian(/Jane Doe/, true);
    await stageExistingGuardian(/John Doe/);

    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText('John Doe')).toBeInTheDocument();

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.createWithGuardian).toHaveBeenCalledTimes(1));
    expect(studentsApi.create).not.toHaveBeenCalled();
    expect(guardiansApi.linkToStudent).not.toHaveBeenCalled();

    const payload = (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.guardians).toHaveLength(2);
    expect(payload.guardians[0]).toMatchObject({ mode: 'existing', guardianId: 'g1', isPrimary: true });
    expect(payload.guardians[1]).toMatchObject({ mode: 'existing', guardianId: 'g2', isPrimary: false });
  });

  it('staging the same guardian twice is blocked locally, with no API call', async () => {
    renderModal();
    fillBasicFields();
    await stageExistingGuardian(/Jane Doe/, true);

    fireEvent.click(screen.getByRole('button', { name: /^\+?\s*add guardian$/i }));
    fireEvent.click(screen.getByRole('button', { name: /link existing guardian/i }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'Doe' } });
    const candidateButtons = await screen.findAllByText(/Jane Doe/);
    // The first match is the already-staged row; the candidate list result
    // is a later match.
    fireEvent.click(candidateButtons[candidateButtons.length - 1]);
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    expect(await screen.findByText(/already staged/i)).toBeInTheDocument();
    expect(guardiansApi.findExactMatch).not.toHaveBeenCalled();
  });

  it('changing which staged guardian is primary before submit is reflected in the submitted payload', async () => {
    renderModal();
    fillBasicFields();
    await stageExistingGuardian(/Jane Doe/, true);
    await stageExistingGuardian(/John Doe/);

    // Jane (g1) is primary by default (staged first) - promote John (g2) instead.
    const stars = screen.getAllByTitle(/set as primary guardian/i);
    fireEvent.click(stars[0]);

    const form = screen.getByTitle('Date of Birth').closest('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(studentsApi.createWithGuardian).toHaveBeenCalledTimes(1));
    const payload = (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const primaryEntry = payload.guardians.find((g: { isPrimary: boolean }) => g.isPrimary);
    expect(primaryEntry.guardianId).toBe('g2');
  });

  it('"same as guardian" copies immediately with exactly one staged guardian, no radio list', async () => {
    renderModal();
    fillBasicFields();
    await stageExistingGuardian(/Jane Doe/, true);

    fireEvent.click(screen.getByLabelText(/add an emergency contact/i));
    fireEvent.click(screen.getByLabelText(/same as guardian/i));

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect((document.getElementsByName('guardian_firstname_input')[0] as HTMLInputElement).value).toBe('Jane');
  });

  it('"same as guardian" shows a radio per staged guardian with 2+ staged, and copies the selected one', async () => {
    renderModal();
    fillBasicFields();
    await stageExistingGuardian(/Jane Doe/, true);
    await stageExistingGuardian(/John Doe/);

    fireEvent.click(screen.getByLabelText(/add an emergency contact/i));
    fireEvent.click(screen.getByLabelText(/^same as guardian$/i));

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);

    fireEvent.click(screen.getByLabelText(/John Doe/));

    expect((document.getElementsByName('guardian_firstname_input')[0] as HTMLInputElement).value).toBe('John');
  });

  // Regression coverage: submitGuardianForEdit and stageGuardian each called
  // guardiansApi.findExactMatch with a bare, unguarded await. If that call
  // rejected (429 from the rate limiter, a network error, a 500), the
  // "Add Guardian" click silently did nothing - no error, no staged row,
  // no loading state (the button's label/disabled state only reacts to
  // linkGuardianMutation, a mutation this code path never reaches). This
  // exercises the real click path (fields-first form + "Add Guardian"
  // button), not a shortcut, and a mocked rejection rather than a resolved
  // empty result - the gap the previous tests didn't cover.
  it('shows a visible error and keeps the fields populated when findExactMatch rejects while staging a new guardian', async () => {
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error('Too many requests'), { response: { data: { error: 'Too many requests. Please try again later.' } } })
    );

    renderModal();
    fillBasicFields();

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const firstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    fireEvent.change(firstNameInput, { target: { value: 'Some' } });

    const emailInput = newGuardianSection.querySelector('input[placeholder="email@example.com"]') as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: 'some.person@example.com' } });

    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    expect(await screen.findByText(/too many requests/i)).toBeInTheDocument();
    // Nothing was staged, and the fields the user typed are still there -
    // the failure is visible, not a silent data loss.
    expect(screen.queryByText('Some Person')).not.toBeInTheDocument();
    expect(firstNameInput.value).toBe('Some');
    expect(emailInput.value).toBe('some.person@example.com');
    expect(studentsApi.createWithGuardian).not.toHaveBeenCalled();
  });
});

// Constraint C: never merge silently. A new guardian whose email/phone
// exactly matches an existing record must surface a confirm panel with an
// explicit choice, never an automatic link, and never on name alone.
describe('StudentModal - duplicate guardian confirm (Constraint C)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.getStudentsForGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 's1', fullName: 'Alice Smith' }],
    });
    (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { student: { id: 'student-1', fullName: 'New Student' }, guardians: [{ guardian: { id: 'g-existing' }, link: { id: 'link-1' } }] },
    });
  });

  function fillBasicFieldsAndNewGuardian(email: string) {
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'New' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Student' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '2015-01-01' } });

    // Fields-first (item 1): the new-guardian fields are already open.
    // Phone/email are only revealed once a name is entered - type a name
    // first so the email field exists to query.
    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const guardianFirstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    fireEvent.change(guardianFirstNameInput, { target: { value: 'Guardian' } });

    const emailInput = newGuardianSection.querySelector('input[placeholder="email@example.com"]') as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: email } });
  }

  it('shows the confirm panel when staging a new guardian whose email exactly matches an existing one, and does not stage it yet', async () => {
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'g-existing', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null }],
    });

    renderModal();
    fillBasicFieldsAndNewGuardian('jane@example.com');
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    expect(await screen.findByText(/already exists/i)).toBeInTheDocument();
    expect(await screen.findByText(/parent of Alice Smith/i)).toBeInTheDocument();
    expect(studentsApi.createWithGuardian).not.toHaveBeenCalled();
  });

  it('"Link to this guardian" stages the existing match instead of creating a separate record', async () => {
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'g-existing', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null }],
    });

    renderModal();
    fillBasicFieldsAndNewGuardian('jane@example.com');
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));
    await screen.findByText(/already exists/i);

    fireEvent.click(screen.getByRole('button', { name: /link to this guardian/i }));

    // Staged, not yet submitted - confirm it shows in the sub-panel, then
    // submit the form to see what was actually sent.
    expect(await screen.findByText('Jane Doe')).toBeInTheDocument();
    expect(studentsApi.createWithGuardian).not.toHaveBeenCalled();

    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.createWithGuardian).toHaveBeenCalledTimes(1));
    const payload = (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.guardians[0]).toMatchObject({ mode: 'existing', guardianId: 'g-existing' });
  });

  it('"Create separate record" stages the original new-guardian payload, bypassing the match', async () => {
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'g-existing', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null }],
    });

    renderModal();
    fillBasicFieldsAndNewGuardian('jane@example.com');
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));
    await screen.findByText(/already exists/i);

    fireEvent.click(screen.getByRole('button', { name: /create separate record/i }));

    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);

    await waitFor(() => expect(studentsApi.createWithGuardian).toHaveBeenCalledTimes(1));
    const payload = (studentsApi.createWithGuardian as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload.guardians[0]).toMatchObject({ mode: 'new', email: 'jane@example.com' });
  });

  it('never checks for duplicates on name alone - only when email or phone is present', async () => {
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderModal();
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'New' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Student' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.change(screen.getByTitle('Date of Birth'), { target: { value: '2015-01-01' } });

    // Fields-first (item 1): the new-guardian fields are already open.
    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const lastNameInput = newGuardianSection.querySelector('input[placeholder="Last"]') as HTMLInputElement;
    fireEvent.change(lastNameInput, { target: { value: 'Doe' } }); // matches an existing guardian's surname, but no email/phone entered
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    await waitFor(() => expect(screen.getByText('Doe')).toBeInTheDocument());
    expect(guardiansApi.findExactMatch).not.toHaveBeenCalled();
  });
});

// Regression coverage: opening the edit modal for an existing student must
// populate the form from that student's data. (Root cause of a reported
// "blank fields" bug turned out to be seed data missing firstName/lastName,
// not this populate path - but the path itself had no direct test, so it's
// covered here going forward.)
describe('StudentModal edit form - populates from the existing student', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it('renders the existing student\'s name, email, and date of birth in the form inputs', () => {
    renderModal(
      editableStudent({
        firstName: 'Marcus',
        lastName: 'Lee',
        email: 'marcus.lee@email.com',
        dateOfBirth: new Date('2005-09-17'),
      })
    );

    const firstNameInput = document.getElementsByName('student_firstname_input')[0] as HTMLInputElement;
    const lastNameInput = document.getElementsByName('student_lastname_input')[0] as HTMLInputElement;
    const emailInput = document.getElementsByName('student_email_input')[0] as HTMLInputElement;
    const dobInput = screen.getByTitle('Date of Birth') as HTMLInputElement;

    expect(firstNameInput.value).toBe('Marcus');
    expect(lastNameInput.value).toBe('Lee');
    expect(emailInput.value).toBe('marcus.lee@email.com');
    expect(dobInput.value).toBe('2005-09-17');
  });
});

// Siblings display: derived from shared guardians, shown on the student
// detail view for existing students only.
describe('StudentModal - siblings display', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it('shows a "Siblings" line listing other students linked to the same guardian(s)', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'guardian-1', firstName: 'Jane', lastName: 'Doe' }],
    });
    (guardiansApi.getStudentsForGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: 'student-1', fullName: 'Existing Student' }, // self - must be excluded
        { id: 'student-2', fullName: 'Sibling One' },
        { id: 'student-3', fullName: 'Sibling Two' },
      ],
    });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => {
      expect(screen.getByText(/siblings:/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Sibling One, Sibling Two')).toBeInTheDocument();
  });

  it('shows nothing when the student has no siblings', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'guardian-1', firstName: 'Jane', lastName: 'Doe' }],
    });
    (guardiansApi.getStudentsForGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'student-1', fullName: 'Existing Student' }], // only self
    });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => {
      expect(guardiansApi.getStudentsForGuardian).toHaveBeenCalled();
    });
    expect(screen.queryByText(/siblings:/i)).not.toBeInTheDocument();
  });

  it('does not fetch siblings for a new (not-yet-created) student', () => {
    renderModal(); // create mode
    expect(guardiansApi.getForStudent).not.toHaveBeenCalled();
  });
});

// Item 3: the guardian sub-panel is now available in edit mode, calling the
// API immediately for each action (unlike create mode's staged local state,
// item 4) - this is what lets existing/seeded students finally get
// guardians through the UI (the type-ahead used to be enabled: !isEditing).
describe('StudentModal - guardian sub-panel in edit mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.getStudentsForGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it('renders one row per linked guardian when editing an existing student', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: 'guardian-1', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null, relationship: 'mother', isPrimary: true },
        { id: 'guardian-2', firstName: 'John', lastName: 'Doe', email: 'john@example.com', phone: null, relationship: 'father', isPrimary: false },
      ],
    });

    renderModal(editableStudent());

    await waitFor(() => expect(screen.getByText('Jane Doe')).toBeInTheDocument());
    expect(screen.getByText('John Doe')).toBeInTheDocument();
  });

  it('clicking unlink on a row calls guardiansApi.unlinkFromStudent with the student and guardian ids', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: 'guardian-1', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null, relationship: 'mother', isPrimary: false },
        { id: 'guardian-2', firstName: 'John', lastName: 'Doe', email: 'john@example.com', phone: null, relationship: 'father', isPrimary: true },
      ],
    });
    (guardiansApi.unlinkFromStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => expect(screen.getByText('Jane Doe')).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button', { name: 'Unlink' })[0]);

    await waitFor(() => expect(guardiansApi.unlinkFromStudent).toHaveBeenCalledWith('student-1', 'guardian-1'));
  });

  it('clicking "Add guardian" opens the blank fields directly (fields-first), not a search box', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderModal(editableStudent());

    await waitFor(() => expect(screen.getByRole('button', { name: /add guardian/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /add guardian/i }));

    // "First" also matches the student's own first-name field, so scope to
    // the New Guardian fields section.
    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    expect(newGuardianSection.querySelector('input[placeholder="First"]')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/search by name, email, or phone/i)).not.toBeInTheDocument();
  });

  it('"Link existing guardian" switches to the type-ahead picker, and the candidates query is no longer disabled in edit mode', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderModal(editableStudent());

    await waitFor(() => expect(screen.getByRole('button', { name: /add guardian/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /add guardian/i }));
    fireEvent.click(screen.getByRole('button', { name: /link existing guardian/i }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'Doe' } });

    await waitFor(() => {
      expect(guardiansApi.findCandidates).toHaveBeenCalledWith({ lastName: 'Doe' });
    });
  });

  it('selecting a candidate and confirming calls guardiansApi.linkToStudent immediately (not createWithGuardian)', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [guardianCandidate({ id: 'guardian-9', firstName: 'Jane', lastName: 'Doe' })],
    });
    (guardiansApi.linkToStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'link-1' } });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => expect(screen.getByRole('button', { name: /add guardian/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /add guardian/i }));
    fireEvent.click(screen.getByRole('button', { name: /link existing guardian/i }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'Doe' } });

    const candidateButton = await screen.findByText(/Jane Doe/);
    fireEvent.click(candidateButton);

    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    await waitFor(() => expect(guardiansApi.linkToStudent).toHaveBeenCalledWith('student-1', {
      guardianId: 'guardian-9',
      relationship: undefined,
    }));
    expect(studentsApi.createWithGuardian).not.toHaveBeenCalled();
  });

  it('changing the relationship select on a row calls guardiansApi.updateRelationship', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'guardian-1', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null, relationship: 'mother', isPrimary: true }],
    });
    (guardiansApi.updateRelationship as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => expect(screen.getByText('Jane Doe')).toBeInTheDocument());
    const select = screen.getByDisplayValue('Mother');
    fireEvent.change(select, { target: { value: 'grandparent' } });

    await waitFor(() =>
      expect(guardiansApi.updateRelationship).toHaveBeenCalledWith('student-1', 'guardian-1', 'grandparent')
    );
  });

  it('clicking the star on a non-primary row calls guardiansApi.setPrimary', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: 'guardian-1', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null, relationship: 'mother', isPrimary: true },
        { id: 'guardian-2', firstName: 'John', lastName: 'Doe', email: 'john@example.com', phone: null, relationship: 'father', isPrimary: false },
      ],
    });
    (guardiansApi.setPrimary as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => expect(screen.getByText('John Doe')).toBeInTheDocument());
    fireEvent.click(screen.getByTitle('Set as primary guardian'));

    await waitFor(() => expect(guardiansApi.setPrimary).toHaveBeenCalledWith('student-1', 'guardian-2'));
  });

  it('disables unlink for a minor with exactly one linked guardian', async () => {
    const minorDob = new Date();
    minorDob.setFullYear(minorDob.getFullYear() - 10);

    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'guardian-1', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null, relationship: 'mother', isPrimary: true }],
    });

    renderModal(editableStudent({ id: 'student-1', dateOfBirth: minorDob }));

    await waitFor(() => expect(screen.getByText('Jane Doe')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Unlink' })).toBeDisabled();
  });

  it('enables unlink for an adult with exactly one linked guardian', async () => {
    const adultDob = new Date();
    adultDob.setFullYear(adultDob.getFullYear() - 25);

    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'guardian-1', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null, relationship: 'mother', isPrimary: true }],
    });

    renderModal(editableStudent({ id: 'student-1', dateOfBirth: adultDob }));

    await waitFor(() => expect(screen.getByText('Jane Doe')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Unlink' })).not.toBeDisabled();
  });

  // Item 2: inline match hint. Same candidate endpoint the type-ahead uses
  // (Constraint B), just triggered by typing into the fields instead of a
  // search box.
  it('typing a matching last name into the fields surfaces an inline match hint', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [guardianCandidate({ id: 'guardian-9', firstName: 'Ana', lastName: 'Rodriguez', linkedStudentNames: ['Diego Rodriguez'] })],
    });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => expect(screen.getByRole('button', { name: /add guardian/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /add guardian/i }));

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const lastNameInput = newGuardianSection.querySelector('input[placeholder="Last"]') as HTMLInputElement;
    fireEvent.change(lastNameInput, { target: { value: 'Rodriguez' } });

    expect(await screen.findByText(/Ana Rodriguez/)).toBeInTheDocument();
    expect(screen.getByText(/parent of Diego Rodriguez/i)).toBeInTheDocument();
    expect(screen.getByText(/link instead\?/i)).toBeInTheDocument();
  });

  it('clicking the inline match hint links that guardian and collapses the form', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.findCandidates as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [guardianCandidate({ id: 'guardian-9', firstName: 'Ana', lastName: 'Rodriguez' })],
    });
    (guardiansApi.linkToStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'link-1' } });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => expect(screen.getByRole('button', { name: /add guardian/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /add guardian/i }));

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const lastNameInput = newGuardianSection.querySelector('input[placeholder="Last"]') as HTMLInputElement;
    fireEvent.change(lastNameInput, { target: { value: 'Rodriguez' } });

    const hint = await screen.findByText(/link instead\?/i);
    fireEvent.click(hint);
    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    await waitFor(() => expect(guardiansApi.linkToStudent).toHaveBeenCalledWith('student-1', {
      guardianId: 'guardian-9',
      relationship: undefined,
    }));
    // Collapses back to the row list, not left open on the fields.
    await waitFor(() => expect(screen.queryByText('New Guardian')).not.toBeInTheDocument());
  });

  // Item 3: ignoring the inline hint (or never triggering it - e.g. an
  // email/phone match with no visible hint interaction) and submitting
  // anyway still hits the save-time exact-match backstop, unchanged.
  it('ignoring the inline hint and submitting still triggers the exact-match duplicate confirm', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.getStudentsForGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 's1', fullName: 'Diego Rodriguez' }],
    });
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'guardian-9', firstName: 'Ana', lastName: 'Rodriguez', email: 'ana@example.com', phone: null }],
    });

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => expect(screen.getByRole('button', { name: /add guardian/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /add guardian/i }));

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const firstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    fireEvent.change(firstNameInput, { target: { value: 'Ana' } });

    const emailInput = newGuardianSection.querySelector('input[placeholder="email@example.com"]') as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: 'ana@example.com' } });

    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    expect(await screen.findByText(/already exists/i)).toBeInTheDocument();
    expect(guardiansApi.linkToStudent).not.toHaveBeenCalled();
  });

  // Regression coverage (edit-mode counterpart to the create-mode test in
  // "atomic create with guardian"): submitGuardianForEdit had the same
  // unguarded findExactMatch await - a rejection (429, network error, 500)
  // made "Add Guardian" silently do nothing in edit mode too, since
  // linkToStudent (and the mutation driving the button's label/disabled
  // state) was never reached.
  it('shows a visible error and keeps the fields populated when findExactMatch rejects while adding a guardian in edit mode', async () => {
    (guardiansApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (guardiansApi.findExactMatch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error('Too many requests'), { response: { data: { error: 'Too many requests. Please try again later.' } } })
    );

    renderModal(editableStudent({ id: 'student-1' }));

    await waitFor(() => expect(screen.getByRole('button', { name: /add guardian/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /add guardian/i }));

    const newGuardianSection = screen.getByText('New Guardian').closest('div')!.parentElement!;
    const firstNameInput = newGuardianSection.querySelector('input[placeholder="First"]') as HTMLInputElement;
    fireEvent.change(firstNameInput, { target: { value: 'Some' } });

    const emailInput = newGuardianSection.querySelector('input[placeholder="email@example.com"]') as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: 'some.person@example.com' } });

    fireEvent.click(screen.getByRole('button', { name: /^add guardian$/i }));

    expect(await screen.findByText(/too many requests/i)).toBeInTheDocument();
    expect(firstNameInput.value).toBe('Some');
    expect(emailInput.value).toBe('some.person@example.com');
    expect(guardiansApi.linkToStudent).not.toHaveBeenCalled();
    expect(guardiansApi.create).not.toHaveBeenCalled();
  });
});

// Regression coverage: the turning-18 admin actions (keep on hours track /
// switch to lessons track / mark complete) call studentsApi.update /
// studentsApi.complete, both of which target the now-deleted
// /students/:id trackOverride field and the removed /students/:id/complete
// route. These moved to enrollmentsApi.update/complete against the
// student's active driver_training enrollment (Constraint A/D) - this
// suite pins that the modal calls the enrollment endpoints with the
// enrollment's id, not the student's id.
describe('StudentModal turning-18 admin actions - target the enrollment, not the student', () => {
  function enrollmentFixture(overrides: Partial<Enrollment> = {}): Enrollment {
    return {
      id: 'enrollment-1',
      tenantId: 'tenant-1',
      studentId: 'student-1',
      programType: 'driver_training',
      status: 'active',
      enrollmentDate: new Date('2026-01-01'),
      hoursRequired: 6,
      trackOverride: null,
      assignedInstructorId: null,
      licenseType: 'car',
      totalCost: null,
      completed: false,
      completedAt: null,
      completedBy: null,
      completionReason: null,
      reopenedAt: null,
      reopenedBy: null,
      reopenedReason: null,
      withdrawnAt: null,
      withdrawnBy: null,
      withdrawnReason: null,
      externalDeCompleted: false,
      externalDeCompletedDate: null,
      externalDeProvider: null,
      manualCompletedHours: null,
      deDeliveryMode: null,
      completionHash: null,
      ledgerTxid: null,
      paymentArrangementSetAt: null,
      paymentArrangementSetBy: null,
      paymentArrangementNote: null,
      createdBy: null,
      updatedBy: null,
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
      ...overrides,
    };
  }

  function turningEighteenStudent(overrides: Partial<Student> = {}): Student {
    const adultBirthYear = new Date().getFullYear() - 19;
    return editableStudent({
      dateOfBirth: new Date(`${adultBirthYear}-01-01`),
      activeEnrollment: {
        id: 'enrollment-1',
        programType: 'driver_training',
        status: 'active',
        enrollmentDate: new Date('2026-01-01'),
        completed: false,
        completionReason: null,
        withdrawnReason: null,
      },
      progress: {
        track: 'hours',
        hoursCompleted: 1,
        hoursRequired: 6,
        hoursScheduled: 0,
        hoursToBook: 5,
        needsDateOfBirth: false,
        displayLabel: '1 / 6 hrs',
        percentComplete: 17,
      },
      ...overrides,
    });
  }

  beforeEach(() => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollmentFixture()],
    });
  });

  // fix/date-display (docs/ARCHITECTURE.md section 62): "Completed on
  // [date]" for driver education done elsewhere shows the date that was
  // entered, in every browser zone. It is a DATE value; the old
  // `new Date(date)` read it as midnight UTC - the previous evening
  // (Aug 31) in every US zone.
  for (const zone of [
    { tz: 'America/Los_Angeles', utcMidnightLocalDay: 31 },
    { tz: 'Pacific/Auckland', utcMidnightLocalDay: 1 },
  ]) {
    describe(`external DE completion date - browser in ${zone.tz} (fix/date-display)`, () => {
      const ORIGINAL_TZ = process.env.TZ;
      beforeEach(() => {
        process.env.TZ = zone.tz;
      });
      afterEach(() => {
        process.env.TZ = ORIGINAL_TZ;
      });

      it('the time-zone switch is really in effect', () => {
        expect(new Date('2026-09-01T00:00:00.000Z').getDate()).toBe(zone.utcMidnightLocalDay);
      });

      it('DE completed elsewhere on 2026-09-01 shows "Completed on Sep 1, 2026", never Aug 31', async () => {
        (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
          data: [
            enrollmentFixture({
              externalDeCompleted: true,
              externalDeCompletedDate: '2026-09-01T00:00:00.000Z' as unknown as Date,
              externalDeProvider: 'Acme Driving School',
            }),
          ],
        });
        renderModal(turningEighteenStudent());

        fireEvent.click(screen.getByRole('button', { name: /^progress$/i }));

        const line = await screen.findByText(
          (_content, element) => element?.tagName === 'P' && /^Completed on /.test(element.textContent ?? '')
        );
        expect(line.textContent).toBe('Completed on Sep 1, 2026 - Acme Driving School');
      });
    });
  }

  it('trackOverrideMutation calls enrollmentsApi.update with the enrollment id, not studentsApi.update', async () => {
    renderModal(turningEighteenStudent());

    fireEvent.click(screen.getByRole('button', { name: /^progress$/i }));

    const keepOnHoursButton = await screen.findByRole('button', { name: /keep on hours track/i });
    fireEvent.click(keepOnHoursButton);

    await waitFor(() =>
      expect(enrollmentsApi.update).toHaveBeenCalledWith('enrollment-1', { trackOverride: 'hours' })
    );
  });

  it('completeMutation calls enrollmentsApi.complete with the enrollment id, not studentsApi.complete', async () => {
    renderModal(turningEighteenStudent());

    fireEvent.click(screen.getByRole('button', { name: /^progress$/i }));

    const markCompleteButton = await screen.findByRole('button', { name: /mark program complete/i });
    fireEvent.click(markCompleteButton);

    fireEvent.click(screen.getByRole('button', { name: 'Complete with 1 of 6 hours' }));

    await waitFor(() =>
      expect(enrollmentsApi.complete).toHaveBeenCalledWith('enrollment-1')
    );
  });

  // Both places in the record that complete a program (fix/complete-once).
  it.each([
    ['Progress', /^progress$/i, /mark program complete/i],
    ['Enrollments', /^enrollments$/i, /^mark complete$/i],
  ])('%s tab: a double click on the confirm button sends one request; a refusal is said and it works again', async (_tab, tab, start) => {
    const complete = enrollmentsApi.complete as ReturnType<typeof vi.fn>;
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollmentFixture({ progress: turningEighteenStudent().progress })],
    });
    complete.mockReset();
    const words = "This program was withdrawn, so it can't be marked complete.";
    complete.mockRejectedValueOnce({ response: { data: { success: false, error: words } } }).mockResolvedValue({ data: {} });
    renderModal(turningEighteenStudent());
    fireEvent.click(screen.getByRole('button', { name: tab }));
    fireEvent.click(await screen.findByRole('button', { name: start }));
    const twice = () =>
      act(async () => {
        const confirm = screen.getByRole('button', { name: 'Complete with 1 of 6 hours' });
        confirm.click();
        confirm.click();
      });

    await twice();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Complete with 1 of 6 hours' })).toBeEnabled());
    await twice();
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('item 1: the complete path shows only a confirm dialog, with no reason field at all', async () => {
    renderModal(turningEighteenStudent());

    fireEvent.click(screen.getByRole('button', { name: /^progress$/i }));

    const markCompleteButton = await screen.findByRole('button', { name: /mark program complete/i });
    fireEvent.click(markCompleteButton);

    expect(screen.queryByPlaceholderText(/completion reason/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/reason \(optional\)/i)).not.toBeInTheDocument();

    const confirmButton = await screen.findByRole('button', { name: 'Complete with 1 of 6 hours' });
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(enrollmentsApi.complete).toHaveBeenCalledWith('enrollment-1')
    );
  });

  // Too few driving hours (§122): it says so first, and refuses nothing.
  describe('completing with too few hours', () => {
    const three = { track: 'hours', hoursCompleted: 3, hoursRequired: 6, hoursToBook: 3, percentComplete: 50, displayLabel: '3 / 6 hrs', needsDateOfBirth: false } as Student['progress'];
    const born = (years: number) => new Date(`${new Date().getFullYear() - years}-01-01`);
    const MINOR = "A minor can't get the DMV certificate before 6 hours.";
    const openConfirm = async (over: Partial<Student>, progress = three, enrollment: Partial<Enrollment> = {}) => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [enrollmentFixture({ progress, ...enrollment })] });
      renderModal(turningEighteenStudent({ firstName: 'Mia', fullName: 'Mia Minor', progress, ...over }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
      fireEvent.click(await screen.findByRole('button', { name: /^mark complete$/i }));
    };

    it.each<[string, Partial<Student>, string[]]>([
      ['a minor', { dateOfBirth: born(16) }, ['Mia has 3 of 6 driving hours.', MINOR]],
      ['18 or older', { dateOfBirth: born(30) }, ['Mia has 3 of 6 driving hours.']],
      ['no date of birth', { dateOfBirth: undefined }, ['Mia has 3 of 6 driving hours.', 'The date of birth is missing.']],
    ])('%s: the hours first, in amber with an icon, and on the button; it still completes', async (_who, over, words) => {
      await openConfirm(over);
      const warning = screen.getByTestId('short-hours');
      expect([...warning.querySelectorAll('p')].map((p) => p.textContent)).toEqual(words);
      expect(warning.className).toContain('bg-status-warning-bg');
      expect(warning.querySelector('svg')).toBeInTheDocument();
      expect(warning.compareDocumentPosition(screen.getByText(/^Mark Mia Minor complete\?/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.queryByRole('textbox', { name: /reason/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Complete with 3 of 6 hours' }));
      await waitFor(() => expect(enrollmentsApi.complete).toHaveBeenCalledWith('enrollment-1'));
    });

    it.each<[string, Student['progress'], Partial<Enrollment>]>([
      ['the hours are reached', { ...three!, hoursCompleted: 7, hoursToBook: 0, percentComplete: 100 }, {}],
      ['an adult counted in lessons', { track: 'lessons', lessonsCompleted: 1, lessonsRequired: 2, percentComplete: 50, displayLabel: '1 of 2 lessons (50%)', needsDateOfBirth: false }, {}],
      ['driver education', three, { programType: 'driver_education', deDeliveryMode: 'online' }],
    ])('%s: no warning, "Confirm complete" as before', async (_what, progress, enrollment) => {
      await openConfirm({}, progress, enrollment);
      expect(screen.queryByTestId('short-hours')).toBeNull();
      expect(screen.getByRole('button', { name: 'Confirm complete' })).toBeInTheDocument();
    });

    it('also in the Progress tab, for somebody who turned 18', async () => {
      renderModal(turningEighteenStudent({ firstName: 'Mia', progress: three }));
      fireEvent.click(screen.getByRole('button', { name: /^progress$/i }));
      fireEvent.click(await screen.findByRole('button', { name: /mark program complete/i }));
      expect(screen.getByTestId('short-hours')).toHaveTextContent(/^Mia has 3 of 6 driving hours\.$/);
      expect(screen.getByRole('button', { name: 'Complete with 3 of 6 hours' })).toBeInTheDocument();
    });
  });

  // Item 3: external driver_education prerequisite - display + edit on the
  // driver_training enrollment, display-only (no booking gate).
  it('displays "Not recorded" by default, and saves externalDeCompleted/date/provider via enrollmentsApi.update on the enrollment id', async () => {
    renderModal(turningEighteenStudent());

    fireEvent.click(screen.getByRole('button', { name: /^progress$/i }));

    expect(await screen.findByText(/not recorded as completed elsewhere/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    fireEvent.click(screen.getByLabelText(/completed driver education elsewhere/i));
    fireEvent.change(screen.getByLabelText(/completion date/i), { target: { value: '2026-03-01' } });
    fireEvent.change(screen.getByLabelText(/provider/i), { target: { value: 'Acme Driving School' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() =>
      expect(enrollmentsApi.update).toHaveBeenCalledWith('enrollment-1', {
        externalDeCompleted: true,
        externalDeCompletedDate: '2026-03-01',
        externalDeProvider: 'Acme Driving School',
      })
    );
  });

  it('displays the completed date and provider once recorded', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        enrollmentFixture({
          externalDeCompleted: true,
          externalDeCompletedDate: new Date('2026-02-15'),
          externalDeProvider: 'Acme Driving School',
        }),
      ],
    });

    renderModal(turningEighteenStudent());
    fireEvent.click(screen.getByRole('button', { name: /^progress$/i }));

    expect(await screen.findByText(/acme driving school/i)).toBeInTheDocument();
  });
});

// Item 4: the Enrollments tab - lists a person's enrollments, and gates
// "add" independently per program type (driver_education when none exists,
// driver_training only when there's no ACTIVE one - the returning-student
// case the partial unique index exists to support).
describe('StudentModal - Enrollments tab (Item 4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function enrollment(overrides: Partial<Enrollment> = {}): Enrollment {
    return {
      id: 'enrollment-1',
      tenantId: 'tenant-1',
      studentId: 'student-1',
      programType: 'driver_training',
      status: 'active',
      enrollmentDate: new Date('2026-01-01'),
      hoursRequired: 6,
      trackOverride: null,
      assignedInstructorId: null,
      licenseType: 'car',
      totalCost: null,
      completed: false,
      completedAt: null,
      completedBy: null,
      completionReason: null,
      reopenedAt: null,
      reopenedBy: null,
      reopenedReason: null,
      withdrawnAt: null,
      withdrawnBy: null,
      withdrawnReason: null,
      externalDeCompleted: false,
      externalDeCompletedDate: null,
      externalDeProvider: null,
      manualCompletedHours: null,
      deDeliveryMode: null,
      completionHash: null,
      ledgerTxid: null,
      paymentArrangementSetAt: null,
      paymentArrangementSetBy: null,
      paymentArrangementNote: null,
      createdBy: null,
      updatedBy: null,
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
      ...overrides,
    };
  }

  // student-dob-optional (rule 3): the backend rejects completion,
  // certificate recording, and transcript generation with a DOB_REQUIRED
  // code while the student's date of birth is unknown - these three
  // tests confirm the frontend surfaces that distinctly (not a generic
  // error) with a link back to the Details tab's DOB field.
  describe('DOB_REQUIRED errors (student-dob-optional)', () => {
    it('shows "Add this student\'s date of birth to continue" instead of a generic error when completing is rejected for a missing DOB', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [enrollment()] });
      (enrollmentsApi.complete as ReturnType<typeof vi.fn>).mockRejectedValue({
        response: { data: { success: false, error: "Add this student's date of birth to continue", code: 'DOB_REQUIRED' } },
      });

      renderModal(editableStudent({ id: 'student-1', dateOfBirth: undefined }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText(/^driver training$/i);
      fireEvent.click(screen.getByRole('button', { name: /mark complete/i }));
      fireEvent.click(screen.getByRole('button', { name: /confirm complete/i }));

      await screen.findByText(/add this student's date of birth to continue/i);
      expect(screen.getByRole('button', { name: /go to details tab/i })).toBeInTheDocument();
    });

    it('clicking the DOB banner\'s link switches to the Details tab', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [enrollment()] });
      (enrollmentsApi.complete as ReturnType<typeof vi.fn>).mockRejectedValue({
        response: { data: { success: false, error: "Add this student's date of birth to continue", code: 'DOB_REQUIRED' } },
      });

      renderModal(editableStudent({ id: 'student-1', dateOfBirth: undefined }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText(/^driver training$/i);
      fireEvent.click(screen.getByRole('button', { name: /mark complete/i }));
      fireEvent.click(screen.getByRole('button', { name: /confirm complete/i }));

      await screen.findByRole('button', { name: /go to details tab/i });
      fireEvent.click(screen.getByRole('button', { name: /go to details tab/i }));

      expect(screen.getByTitle('Date of Birth')).toBeInTheDocument();
    });

    it('shows the DOB banner (not the generic serial-number message) when recording a certificate is rejected for a missing DOB', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [enrollment({ completed: true, status: 'completed' })],
      });
      (certificatesApi.record as ReturnType<typeof vi.fn>).mockRejectedValue({
        response: { data: { success: false, error: "Add this student's date of birth to continue", code: 'DOB_REQUIRED' } },
      });

      renderModal(editableStudent({ id: 'student-1', dateOfBirth: undefined }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText(/^driver training$/i);
      fireEvent.click(screen.getByRole('button', { name: /record certificate/i }));

      fireEvent.change(screen.getByPlaceholderText('CS7218767'), { target: { value: 'CS123' } });
      const dateInputs = document.querySelectorAll('input[type="date"]');
      fireEvent.change(dateInputs[dateInputs.length - 1], { target: { value: '2026-08-01' } });
      const recordButtons = screen.getAllByRole('button', { name: /record certificate/i });
      fireEvent.click(recordButtons[recordButtons.length - 1]);

      await screen.findByText(/add this student's date of birth to continue/i);
      expect(screen.queryByText(/could not record certificate/i)).not.toBeInTheDocument();
    });

    it('shows the DOB banner when generating a transcript is rejected for a missing DOB', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [enrollment()] });
      (enrollmentsApi.getWithdrawalTranscript as ReturnType<typeof vi.fn>).mockRejectedValue({
        response: { data: { success: false, error: "Add this student's date of birth to continue", code: 'DOB_REQUIRED' } },
      });

      renderModal(editableStudent({ id: 'student-1', dateOfBirth: undefined }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText(/^driver training$/i);
      fireEvent.click(screen.getByRole('button', { name: /generate transcript/i }));

      await screen.findByText(/add this student's date of birth to continue/i);
    });
  });

  // fix/student-record-certificate-date (ARCHITECTURE §97): "Record
  // certificate" pre-fills the issue date with the school's completion day
  // exactly as the server sent it (completionDate), never a day the browser
  // works out from completedAt. The payload is the real JSON shape:
  // completedAt is the UTC instant as a string. A 5:30 PM completion in Los
  // Angeles is 2026-12-22T01:30Z - the 22nd in UTC, the 21st at the school.
  describe('Record certificate pre-fills the server\'s completion day (fix/student-record-certificate-date)', () => {
    const EVENING_COMPLETION_UTC = '2026-12-22T01:30:00.000Z' as unknown as Date;

    function issueDateInput(): HTMLInputElement {
      const form = screen.getByPlaceholderText('CS7218767').closest('div.grid') as HTMLElement;
      return form.querySelector('input[type="date"]') as HTMLInputElement;
    }

    it('refused: shows the server\'s own words and reads the programs again', async () => {
      const why = 'This program was withdrawn, so no certificate can be issued. Reopen the program first.';
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [enrollment({ completed: true, status: 'completed', completedAt: EVENING_COMPLETION_UTC, completionDate: '2026-12-21' })],
      });
      (certificatesApi.record as ReturnType<typeof vi.fn>).mockRejectedValue({ response: { status: 409, data: { success: false, error: why } } });
      renderModal(editableStudent({ id: 'student-1', dateOfBirth: new Date('2010-03-15') }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
      await screen.findByText(/^driver training$/i);
      fireEvent.click(screen.getByRole('button', { name: /record certificate/i }));
      fireEvent.change(screen.getByPlaceholderText('CS7218767'), { target: { value: 'CS123' } });
      const reads = (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mock.calls.length;
      const recordButtons = screen.getAllByRole('button', { name: /record certificate/i });
      fireEvent.click(recordButtons[recordButtons.length - 1]);
      expect(await screen.findByText(why)).toBeInTheDocument();
      await waitFor(() => expect((enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(reads));
    });

    it('behind-the-wheel: pre-fills 2026-12-21 for an evening completion, and records that date', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [
          enrollment({ completed: true, status: 'completed', completedAt: EVENING_COMPLETION_UTC, completionDate: '2026-12-21' }),
        ],
      });

      renderModal(editableStudent({ id: 'student-1', dateOfBirth: new Date('2010-03-15') }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
      await screen.findByText(/^driver training$/i);
      fireEvent.click(screen.getByRole('button', { name: /record certificate/i }));

      expect(issueDateInput().value).toBe('2026-12-21');

      fireEvent.change(screen.getByPlaceholderText('CS7218767'), { target: { value: 'CS123' } });
      const recordButtons = screen.getAllByRole('button', { name: /record certificate/i });
      fireEvent.click(recordButtons[recordButtons.length - 1]);

      await waitFor(() =>
        expect(certificatesApi.record).toHaveBeenCalledWith('enrollment-1', { serialNumber: 'CS123', issueDate: '2026-12-21' })
      );
    });

    it('driver education: pre-fills 2026-12-21 for an evening completion', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [
          enrollment({
            id: 'enrollment-de',
            programType: 'driver_education',
            deDeliveryMode: 'online',
            hoursRequired: 30,
            manualCompletedHours: 30,
            completed: true,
            status: 'completed',
            completedAt: EVENING_COMPLETION_UTC,
            completionDate: '2026-12-21',
          }),
        ],
      });

      renderModal(editableStudent({ id: 'student-1', dateOfBirth: new Date('2010-03-15') }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
      await screen.findByText(/^driver education/i);
      fireEvent.click(screen.getByRole('button', { name: /record certificate/i }));

      expect(issueDateInput().value).toBe('2026-12-21');
    });

    it('a null completionDate leaves the issue date empty, even when completedAt is set', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [
          enrollment({ completed: true, status: 'completed', completedAt: EVENING_COMPLETION_UTC, completionDate: null }),
        ],
      });

      renderModal(editableStudent({ id: 'student-1', dateOfBirth: new Date('2010-03-15') }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
      await screen.findByText(/^driver training$/i);
      fireEvent.click(screen.getByRole('button', { name: /record certificate/i }));

      expect(issueDateInput().value).toBe('');
    });
  });

  it('offers only "add driver education" (no "Enroll in BTW" row) when an active driver_training enrollment already exists', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollment()],
    });

    renderModal(editableStudent({ id: 'student-1' }));
    fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

    // Wait for the real enrollment row (not just the always-visible "add"
    // buttons, which render identically before data loads too - both
    // canAdd* flags default true against an empty enrollments array).
    await screen.findByText(/^driver training$/i);

    expect(screen.getByRole('button', { name: /add driver education enrollment/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /enroll in btw/i })).not.toBeInTheDocument();
  });

  it('offers the "Enroll in BTW" row (item 5, replacing the old generic link) once the only driver_training enrollment has completed', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollment({ status: 'completed', completed: true, completionReason: 'Passed road test' })],
    });

    renderModal(editableStudent({ id: 'student-1' }));
    fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

    await screen.findByText(/^driver training$/i);
    expect(screen.getByText('Behind-the-Wheel')).toBeInTheDocument();
    expect(screen.getByText('Not enrolled')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /enroll in btw/i })).toBeInTheDocument();
  });

  describe('"Enroll in BTW" (item 5, directional DE -> BTW)', () => {
    it('shows "Requires DE completion" and a disabled confirm button when the student has not completed DE, internally or externally', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
      (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { hasCompletedInternalDe: false } });

      renderModal(editableStudent({ id: 'student-1' }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText('Behind-the-Wheel');
      expect(screen.getByText('Requires DE completion')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /enroll in btw/i }));
      await screen.findByText('Enroll in Behind-the-Wheel');

      expect(screen.getByRole('button', { name: /^enroll in btw$/i })).toBeDisabled();
    });

    it('enables the confirm button once the internal-DE-completion signal is true, without checking the escape hatch', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
      (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { hasCompletedInternalDe: true } });

      renderModal(editableStudent({ id: 'student-1' }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText('Behind-the-Wheel');
      await waitFor(() => expect(screen.queryByText('Requires DE completion')).not.toBeInTheDocument());

      fireEvent.click(screen.getByRole('button', { name: /enroll in btw/i }));
      await screen.findByText('Enroll in Behind-the-Wheel');

      expect(screen.getByRole('button', { name: /^enroll in btw$/i })).not.toBeDisabled();
    });

    it('the escape hatch ("record DE completed elsewhere") enables the confirm button for THIS submission, even when DE-incomplete', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
      (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { hasCompletedInternalDe: false } });

      renderModal(editableStudent({ id: 'student-1' }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText('Behind-the-Wheel');
      fireEvent.click(screen.getByRole('button', { name: /enroll in btw/i }));
      await screen.findByText('Enroll in Behind-the-Wheel');

      const confirmButton = screen.getByRole('button', { name: /^enroll in btw$/i });
      expect(confirmButton).toBeDisabled();

      fireEvent.click(screen.getByLabelText(/record de completed elsewhere/i));
      expect(confirmButton).not.toBeDisabled();
    });

    it('submits enrollInBtw with permit fields and the escape-hatch external-DE fields together, then closes the form', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
      (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { hasCompletedInternalDe: false } });

      renderModal(editableStudent({ id: 'student-1', learnerPermitNumber: undefined }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText('Behind-the-Wheel');
      fireEvent.click(screen.getByRole('button', { name: /enroll in btw/i }));
      await screen.findByText('Enroll in Behind-the-Wheel');

      fireEvent.click(screen.getByLabelText(/record de completed elsewhere/i));
      fireEvent.change(screen.getByLabelText(/provider/i), { target: { value: 'Other Driving School' } });
      fireEvent.change(screen.getByLabelText(/permit number/i), { target: { value: 'X999' } });

      fireEvent.click(screen.getByRole('button', { name: /^enroll in btw$/i }));

      await waitFor(() =>
        expect(enrollmentsApi.enrollInBtw).toHaveBeenCalledWith(
          'student-1',
          expect.objectContaining({
            permit: expect.objectContaining({ number: 'X999' }),
            externalDeCompleted: expect.objectContaining({ provider: 'Other Driving School' }),
          })
        )
      );

      await waitFor(() => expect(screen.queryByText('Enroll in Behind-the-Wheel')).not.toBeInTheDocument());
    });

    it('submits with no permit and no external-DE fields when the student is already DE-eligible and none are filled in', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
      (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { hasCompletedInternalDe: true } });

      renderModal(editableStudent({ id: 'student-1', learnerPermitNumber: undefined }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText('Behind-the-Wheel');
      fireEvent.click(screen.getByRole('button', { name: /enroll in btw/i }));
      await screen.findByText('Enroll in Behind-the-Wheel');

      fireEvent.click(screen.getByRole('button', { name: /^enroll in btw$/i }));

      await waitFor(() =>
        expect(enrollmentsApi.enrollInBtw).toHaveBeenCalledWith(
          'student-1',
          expect.objectContaining({ permit: undefined, externalDeCompleted: undefined })
        )
      );
    });

    // fix/phase1-polish (section 91): the hours box follows the server's rule
    // (more than 0, at most 200); empty still means "the school's default".
    it.each([
      ['0', 'Training hours must be more than 0.'],
      ['-1', 'Training hours must be more than 0.'],
      ['250', 'Training hours must be 200 or less.'],
    ])('hours %j: a message under the box and Enroll in BTW stays disabled', async (typed, message) => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
      (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { hasCompletedInternalDe: true } });

      renderModal(editableStudent({ id: 'student-1', learnerPermitNumber: undefined }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
      await screen.findByText('Behind-the-Wheel');
      await waitFor(() => expect(screen.queryByText('Requires DE completion')).not.toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: /enroll in btw/i }));
      await screen.findByText('Enroll in Behind-the-Wheel');

      fireEvent.change(screen.getByLabelText(/hours required/i), { target: { value: typed } });
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^enroll in btw$/i })).toBeDisabled();

      fireEvent.change(screen.getByLabelText(/hours required/i), { target: { value: '8' } });
      expect(screen.queryByText(message)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /^enroll in btw$/i }));
      await waitFor(() =>
        expect(enrollmentsApi.enrollInBtw).toHaveBeenCalledWith('student-1', expect.objectContaining({ hoursRequired: 8 }))
      );
    });

    it('no reverse "Enroll in DE" affordance ever appears on a BTW enrollment', async () => {
      (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [enrollment({ programType: 'driver_training', status: 'active' })],
      });

      renderModal(editableStudent({ id: 'student-1' }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

      await screen.findByText(/^driver training$/i);
      expect(screen.queryByRole('button', { name: /enroll in de/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /enroll in btw/i })).not.toBeInTheDocument();
    });
  });

  it('creates an online driver_education enrollment via enrollmentsApi.create with the manually entered hours, only after picking Online and the explicit confirm click', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollment()],
    });

    renderModal(editableStudent({ id: 'student-1' }));
    fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

    await screen.findByText(/^driver training$/i);
    const addButton = screen.getByRole('button', { name: /add driver education enrollment/i });
    fireEvent.click(addButton);

    // Nothing committed yet - only the delivery-mode picker appeared.
    expect(enrollmentsApi.create).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/hours completed/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^online$/i }));
    const hoursInput = await screen.findByLabelText(/hours completed/i);
    fireEvent.change(hoursInput, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: /^add enrollment$/i }));

    await waitFor(() =>
      expect(enrollmentsApi.create).toHaveBeenCalledWith('student-1', {
        programType: 'driver_education',
        deDeliveryMode: 'online',
        manualCompletedHours: 30,
        totalCost: 150,
      })
    );
    expect(classroomApi.joinCohort).not.toHaveBeenCalled();
  });

  it('creates a classroom driver_education enrollment and joins the picked cohort in a second call', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollment()],
    });
    (classroomApi.getCohorts as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: 'cohort-1',
          tenantId: 'tenant-1',
          name: 'Fall Weekend Class',
          teacherInstructorId: null,
          capacity: 20,
          status: 'scheduled',
          createdBy: null,
          createdAt: '2026-09-01',
          updatedAt: '2026-09-01',
          enrolledCount: 5,
          sessions: [],
        },
      ],
    });

    renderModal(editableStudent({ id: 'student-1' }));
    fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

    await screen.findByText(/^driver training$/i);
    fireEvent.click(screen.getByRole('button', { name: /add driver education enrollment/i }));
    fireEvent.click(screen.getByRole('button', { name: /^classroom$/i }));

    const cohortOption = await screen.findByText('Fall Weekend Class');
    fireEvent.click(cohortOption);

    fireEvent.click(screen.getByRole('button', { name: /^add enrollment$/i }));

    await waitFor(() =>
      expect(enrollmentsApi.create).toHaveBeenCalledWith('student-1', {
        programType: 'driver_education',
        deDeliveryMode: 'classroom',
        totalCost: 150,
      })
    );
    await waitFor(() => expect(classroomApi.joinCohort).toHaveBeenCalledWith('cohort-1', 'enrollment-new'));
  });

  // fix/phase1-polish (section 91): the API sends numeric hours as "12.50".
  it('an online driver education enrollment shows its hours without forced decimals', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        enrollment({
          id: 'de-1',
          programType: 'driver_education',
          deDeliveryMode: 'online',
          manualCompletedHours: '12.50' as unknown as number,
          progress: undefined,
        }),
      ],
    });
    renderModal(editableStudent({ id: 'student-1' }));
    fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
    expect(await screen.findByText('Manually entered - 12.5 hours logged so far')).toBeInTheDocument();
  });

  it('disables "Add enrollment" for driver_education until a delivery mode (and, for classroom, a cohort) is chosen', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollment()],
    });
    (classroomApi.getCohorts as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: 'cohort-1',
          tenantId: 'tenant-1',
          name: 'Fall Weekend Class',
          teacherInstructorId: null,
          capacity: 20,
          status: 'scheduled',
          createdBy: null,
          createdAt: '2026-09-01',
          updatedAt: '2026-09-01',
          enrolledCount: 5,
          sessions: [],
        },
      ],
    });

    renderModal(editableStudent({ id: 'student-1' }));
    fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

    await screen.findByText(/^driver training$/i);
    fireEvent.click(screen.getByRole('button', { name: /add driver education enrollment/i }));

    expect(screen.getByRole('button', { name: /^add enrollment$/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /^classroom$/i }));
    expect(screen.getByRole('button', { name: /^add enrollment$/i })).toBeDisabled();

    const cohortOption = await screen.findByText('Fall Weekend Class');
    fireEvent.click(cohortOption);
    expect(screen.getByRole('button', { name: /^add enrollment$/i })).not.toBeDisabled();
  });

  it('reopen requires a non-empty reason and calls enrollmentsApi.reopen with the enrollment id and reason', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollment({ status: 'completed', completed: true })],
    });

    renderModal(editableStudent({ id: 'student-1' }));
    fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

    const reopenButton = await screen.findByRole('button', { name: /reopen/i });
    fireEvent.click(reopenButton);

    const confirmButton = await screen.findByRole('button', { name: /confirm reopen/i });
    expect(confirmButton).toBeDisabled();

    const reasonInput = screen.getByPlaceholderText(/marked complete by mistake/i);
    fireEvent.change(reasonInput, { target: { value: 'Booked by mistake' } });
    expect(confirmButton).not.toBeDisabled();

    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(enrollmentsApi.reopen).toHaveBeenCalledWith('enrollment-1', 'Booked by mistake')
    );
  });

  it('shows the certificate notice after a reopen response confirms one exists, and it can be dismissed', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [enrollment({ status: 'completed', completed: true })],
    });
    (enrollmentsApi.reopen as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { ...enrollment({ status: 'active', completed: false }), certificateExists: true },
    });

    renderModal(editableStudent({ id: 'student-1' }));
    fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));

    fireEvent.click(await screen.findByRole('button', { name: /reopen/i }));
    fireEvent.change(screen.getByPlaceholderText(/marked complete by mistake/i), { target: { value: 'Wrong student' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm reopen/i }));

    const notice = await screen.findByText(/reopening did not void, unlink/i);
    expect(notice).toBeInTheDocument();

    const dismissButtons = screen.getAllByRole('button');
    const closeButton = dismissButtons.find(b => b.querySelector('.lucide-x') && b.closest('.bg-status-warning-bg'));
    fireEvent.click(closeButton!);
    expect(screen.queryByText(/reopening did not void, unlink/i)).not.toBeInTheDocument();
  });

  // fix/reopen-withdrawn-program (docs/ARCHITECTURE.md §11).
  describe('reopening a withdrawn program', () => {
    const getForStudent = enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>;
    const reopen = enrollmentsApi.reopen as ReturnType<typeof vi.fn>;
    const withdraw = enrollmentsApi.withdraw as ReturnType<typeof vi.fn>;
    const WITHDRAWN = 'This makes the program active again. Lessons that were cancelled stay cancelled, and a balance that was written off stays written off.';
    const COMPLETED = "Reopening clears this enrollment's completion status and requires re-completing it later. If a certificate was already issued for this enrollment, reopening will NOT void or unlink it - that must be handled separately.";
    const withdrawn = { status: 'withdrawn', completed: false, withdrawnReason: 'Moved away' } as const;
    const refused = (error: string) => ({ response: { status: 409, data: { success: false, error } } });
    afterEach(() => {
      authRole.role = 'owner';
      reopen.mockReset().mockResolvedValue({ data: {} });
      withdraw.mockReset().mockResolvedValue({ data: {} });
    });

    async function openPrograms(...programs: Partial<Enrollment>[]) {
      getForStudent.mockResolvedValue({ data: programs.map((p) => enrollment(p)) });
      renderModal(editableStudent({ id: 'student-1' }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
      await screen.findAllByText(/^driver training$/i);
    }

    it.each(['driver_training', 'driver_education'] as const)('%s: its own words, a required reason, and then the program is active', async (programType) => {
      const { status, completed, withdrawnReason } = withdrawn;
      getForStudent.mockResolvedValue({ data: [enrollment({ programType, status, completed, withdrawnReason })] });
      reopen.mockImplementation(async () => {
        const now = enrollment({ programType, status: 'active', completed: false, withdrawnReason });
        getForStudent.mockResolvedValue({ data: [now] });
        return { data: { ...now, certificateExists: false } };
      });
      renderModal(editableStudent({ id: 'student-1' }));
      fireEvent.click(screen.getByRole('button', { name: /^enrollments$/i }));
      fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }));
      expect(screen.getByText(WITHDRAWN)).toBeInTheDocument();
      expect(screen.queryByText(COMPLETED)).not.toBeInTheDocument();
      const confirm = screen.getByRole('button', { name: 'Confirm reopen' });
      expect(confirm).toBeDisabled();
      const reason = screen.getByPlaceholderText('e.g. The student came back');
      fireEvent.change(reason, { target: { value: '   ' } });
      expect(confirm).toBeDisabled();
      fireEvent.change(reason, { target: { value: 'Back in town' } });
      fireEvent.click(confirm);
      await waitFor(() => expect(reopen).toHaveBeenCalledWith('enrollment-1', 'Back in town'));
      expect(await screen.findByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reopen' })).not.toBeInTheDocument();
      expect(screen.queryByText(/^Withdrawn:/)).not.toBeInTheDocument();
      expect(screen.queryByText(WITHDRAWN)).not.toBeInTheDocument();
    });

    it('a completed program keeps its own words', async () => {
      await openPrograms({ status: 'completed', completed: true });
      fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
      expect(screen.getByText(COMPLETED)).toBeInTheDocument();
      expect(screen.getByPlaceholderText('e.g. Marked complete by mistake')).toBeInTheDocument();
      expect(screen.queryByText(WITHDRAWN)).not.toBeInTheDocument();
    });

    it('no Reopen on an active, inactive or suspended program', async () => {
      await openPrograms({ id: 'a', status: 'active' }, { id: 'b', status: 'inactive' }, { id: 'c', status: 'suspended' });
      expect(screen.queryByRole('button', { name: 'Reopen' })).not.toBeInTheDocument();
    });

    it.each([['owner', 1], ['admin', 1], ['staff', 0], ['viewer', 0]])('%s sees it: %d', async (role, shown) => {
      authRole.role = role as string;
      await openPrograms(withdrawn);
      expect(screen.queryAllByRole('button', { name: 'Reopen' })).toHaveLength(shown as number);
    });

    it('refused: the window shows what is there now, and the message, the words and the reason stay', async () => {
      await openPrograms(withdrawn);
      reopen.mockImplementation(async () => {
        getForStudent.mockResolvedValue({ data: [enrollment({ status: 'active' })] });
        throw refused('This program is already active.');
      });
      fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
      fireEvent.change(screen.getByPlaceholderText('e.g. The student came back'), { target: { value: 'Back' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm reopen' }));
      expect(await screen.findByText('This program is already active.')).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
      expect(screen.getByText('This program is already active.')).toBeInTheDocument();
      expect(screen.getByText(WITHDRAWN)).toBeInTheDocument();
      expect(screen.getByPlaceholderText('e.g. The student came back')).toHaveValue('Back');
    });

    it('a refusal is not still there when the box is opened for another program', async () => {
      await openPrograms({ id: 'a', ...withdrawn }, { id: 'b', status: 'completed', completed: true });
      reopen.mockRejectedValue(refused('This student already has an active program of this kind.'));
      fireEvent.click(screen.getAllByRole('button', { name: 'Reopen' })[0]);
      fireEvent.change(screen.getByPlaceholderText('e.g. The student came back'), { target: { value: 'Back' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm reopen' }));
      await screen.findByText('This student already has an active program of this kind.');
      fireEvent.click(screen.getAllByRole('button', { name: 'Reopen' })[1]);
      expect(screen.queryByText('This student already has an active program of this kind.')).not.toBeInTheDocument();
      expect(screen.getByPlaceholderText('e.g. Marked complete by mistake')).toHaveValue('');
    });

    it('Withdraw says that it can be reopened; refused, the programs are read again and the message stays', async () => {
      const changed = 'This program changed in the meantime. Look at it again.';
      await openPrograms({ status: 'active' });
      withdraw.mockImplementation(async () => {
        getForStudent.mockResolvedValue({ data: [enrollment({ status: 'completed', completed: true })] });
        throw refused(changed);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
      expect(screen.getByText(
        "Withdrawing marks this program as left before completing. An owner or admin can reopen it later, but cancelled lessons don't come back by themselves."
      )).toBeInTheDocument();
      expect(screen.queryByText(/cannot be undone|stays withdrawn/i)).not.toBeInTheDocument();
      fireEvent.change(screen.getByPlaceholderText('e.g. Moved out of state'), { target: { value: 'Moved' } });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm withdraw' }));
      expect(await screen.findByText(changed)).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Reopen' })).toBeInTheDocument();
      expect(screen.getByText(changed)).toBeInTheDocument();
    });
  });
});

// Item 2: a persistent actions bar (Mark Complete when eligible, fee
// Paid/Waive when outstanding), visible regardless of which tab is
// active - not buried inside one tab. "Edit" isn't included (the whole
// modal already is the edit surface) and "Book Lesson" stays where it
// already was (the header, already always visible) rather than being
// duplicated. Eligibility/endpoints are the same ones the Students list
// uses (isReadyToMarkComplete, feeFlagsApi.markStudentFeesPaid) - one
// source of truth, per item 2's explicit requirement.
describe('StudentModal - persistent actions bar (Item 2)', () => {
  function readyToCompleteStudent(overrides: Partial<Student> = {}): Student {
    return editableStudent({
      activeEnrollment: {
        id: 'enrollment-1',
        programType: 'driver_training',
        status: 'active',
        enrollmentDate: new Date('2026-01-01'),
        completed: false,
        completionReason: null,
        withdrawnReason: null,
      },
      progress: {
        track: 'hours',
        hoursCompleted: 6,
        hoursRequired: 6,
        hoursScheduled: 0,
        hoursToBook: 0,
        needsDateOfBirth: false,
        displayLabel: '6 / 6 hrs',
        percentComplete: 100,
      },
      ...overrides,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it('shows a "Mark Complete" button on the Details tab (no tab-switching needed) when the student is eligible', async () => {
    renderModal(readyToCompleteStudent());

    expect(await screen.findByRole('button', { name: /mark complete/i })).toBeInTheDocument();
  });

  it('does not show "Mark Complete" when the student is not eligible', async () => {
    renderModal(editableStudent({
      activeEnrollment: {
        id: 'enrollment-1',
        programType: 'driver_training',
        status: 'active',
        enrollmentDate: new Date('2026-01-01'),
        completed: false,
        completionReason: null,
        withdrawnReason: null,
      },
      progress: {
        track: 'hours',
        hoursCompleted: 2,
        hoursRequired: 6,
        hoursScheduled: 0,
        hoursToBook: 4,
        needsDateOfBirth: false,
        displayLabel: '2 / 6 hrs',
        percentComplete: 33,
      },
    }));

    await screen.findByText('Existing Student');
    expect(screen.queryByRole('button', { name: /mark complete/i })).not.toBeInTheDocument();
  });

  it('clicking "Mark Complete" switches to the Enrollments tab and opens that tab\'s existing confirm flow (no duplicate flow, no reason field)', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{
        id: 'enrollment-1',
        tenantId: 'tenant-1',
        studentId: 'student-1',
        programType: 'driver_training',
        status: 'active',
        enrollmentDate: new Date('2026-01-01'),
        hoursRequired: 6,
        completed: false,
        completedAt: null,
        completionReason: null,
        withdrawnAt: null,
        withdrawnReason: null,
      }],
    });

    renderModal(readyToCompleteStudent());
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /mark complete/i }));

    // Landed on the Enrollments tab, and its own confirm dialog (the one
    // existing implementation of this flow) is now open - item 1: no
    // reason field at all, just a confirm.
    expect(await screen.findByText(/mark .* complete\?/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Completion reason')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /confirm complete/i })).not.toBeDisabled();
  });

  it('shows an outstanding-fee summary with Mark Paid and Waive when the student has an outstanding fee', async () => {
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'flag-1', tenantId: 'tenant-1', studentId: 'student-1', lessonId: 'lesson-1', lessonDate: '2026-01-01', amount: 50, kind: 'no_show', reason: 'No-show', status: 'outstanding', waivedBy: null, waivedReason: null, waivedAt: null, paidPaymentId: null, paidAt: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    });

    renderModal(editableStudent());

    expect(await screen.findByText(/1 outstanding fee/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /mark paid/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^waive$/i })).toBeInTheDocument();
  });

  it('does not show the fee summary when there are no outstanding fees', async () => {
    renderModal(editableStudent());

    await screen.findByText('Existing Student');
    expect(screen.queryByText(/outstanding fee/i)).not.toBeInTheDocument();
  });

  it('"Mark Paid" opens the shared Mark fees paid dialog, then calls feeFlagsApi.markStudentFeesPaid with the fee, how and when', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'flag-1', tenantId: 'tenant-1', studentId: 'student-1', lessonId: 'lesson-1', lessonDate: '2026-01-01', amount: 50, kind: 'no_show', reason: 'No-show', status: 'outstanding', payee: 'school', waivedBy: null, waivedReason: null, waivedAt: null, paidPaymentId: null, paidAt: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    });

    renderModal(editableStudent());
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /^mark paid$/i }));
    expect(await screen.findByText('Owed to the school. Saved as a payment.')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Check'));
    fireEvent.change(screen.getByLabelText('Date paid'), { target: { value: '2026-01-02' } });
    // The dialog's own confirm button (the bar's button is behind it).
    const dialogButtons = screen.getAllByRole('button', { name: /^mark paid$/i });
    await user.click(dialogButtons[dialogButtons.length - 1]);

    await waitFor(() => expect(feeFlagsApi.markStudentFeesPaid).toHaveBeenCalledWith('student-1', [{ id: 'flag-1', method: 'check', paidOn: '2026-01-02' }]));
  });

  it('staff can mark fees paid but get no Waive, on the bar or on the fee itself (§72)', async () => {
    authRole.role = 'staff';
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'flag-1', tenantId: 'tenant-1', studentId: 'student-1', lessonId: 'lesson-1', lessonDate: '2026-01-01', amount: 50, kind: 'no_show', reason: 'No-show', status: 'outstanding', payee: 'school', waivedBy: null, waivedReason: null, waivedAt: null, paidPaymentId: null, paidAt: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    });

    renderModal(editableStudent(), { initialTab: 'progress' });

    expect(await screen.findByText('$50 no-show fee')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^mark paid$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /record payment/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^waive$/i })).not.toBeInTheDocument();
    authRole.role = 'owner';
  });

  it('Record payment follows the flag\'s own payee: none for a fee owed to the instructor (§72)', async () => {
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'flag-1', tenantId: 'tenant-1', studentId: 'student-1', lessonId: 'lesson-1', lessonDate: '2026-01-01', amount: 50, kind: 'no_show', reason: 'No-show', status: 'outstanding', payee: 'instructor', owedToName: 'Maria Lopez', waivedBy: null, waivedReason: null, waivedAt: null, paidPaymentId: null, paidAt: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    });

    renderModal(editableStudent(), { initialTab: 'progress' });

    expect(await screen.findByText('$50 no-show fee, owed to Maria Lopez')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /record payment/i })).not.toBeInTheDocument();
  });

  it('fee history shows who marked each fee, and only owner/admin can undo "Paid to Maria Lopez" (§72)', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const historyRow = {
      id: 'flag-9', tenantId: 'tenant-1', studentId: 'student-1', lessonId: 'lesson-9', amount: 50, reason: 'Late cancellation',
      status: 'paid_to_instructor', payee: 'instructor', owedToName: 'Maria Lopez', waivedBy: null, waivedReason: null, waivedAt: null, paidPaymentId: null,
      paidAt: null, instructorPaidMethod: 'zelle', instructorPaidOn: '2026-12-05', instructorPaidMarkedBy: 'u-9',
      createdAt: '2026-12-03', updatedAt: '2026-12-05', studentName: 'Existing Student', lessonDate: '2026-12-03',
      waivedOn: null, paidOn: '2026-12-05', markedByName: 'Marcus Webb',
    };
    (feeFlagsApi.getHistoryForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [historyRow] });

    renderModal(editableStudent(), { initialTab: 'progress' });
    expect(await screen.findByText('Paid to Maria Lopez')).toBeInTheDocument();
    expect(screen.getByText(/Dec 5 \(Zelle\) by Marcus Webb/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Undo' }));
    const question = await screen.findByRole('dialog', { name: 'Undo "Paid to Maria Lopez"?' });
    expect(question).toHaveTextContent('The fee goes back to outstanding.');
    expect(feeFlagsApi.undoPaidToInstructor).not.toHaveBeenCalled();
    await userEvent.setup().click(within(question).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(feeFlagsApi.undoPaidToInstructor).toHaveBeenCalledWith('flag-9'));
    cleanup();

    authRole.role = 'staff';
    renderModal(editableStudent(), { initialTab: 'progress' });
    expect(await screen.findByText('Paid to Maria Lopez')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    authRole.role = 'owner';
  });

  it('"Waive" switches to the Progress tab, where the existing waive-with-reason form lives (no duplicate flow)', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'flag-1', tenantId: 'tenant-1', studentId: 'student-1', lessonId: 'lesson-1', lessonDate: '2026-01-01', amount: 50, kind: 'no_show', reason: 'No-show', status: 'outstanding', waivedBy: null, waivedReason: null, waivedAt: null, paidPaymentId: null, paidAt: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    });

    renderModal(editableStudent());
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /^waive$/i }));

    // The Progress tab's own per-flag Waive button (distinct from the
    // persistent bar's summary-level one clicked above) is now visible.
    expect(await screen.findByText('$50 no-show fee')).toBeInTheDocument();
  });

  it('opening the modal with initialTab="progress" (the list\'s Waive shortcut) lands directly on the Progress tab', async () => {
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'flag-1', tenantId: 'tenant-1', studentId: 'student-1', lessonId: 'lesson-1', lessonDate: '2026-01-01', amount: 50, kind: 'no_show', reason: 'No-show', status: 'outstanding', waivedBy: null, waivedReason: null, waivedAt: null, paidPaymentId: null, paidAt: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    });

    renderModal(editableStudent(), { initialTab: 'progress' });

    expect(await screen.findByText('$50 no-show fee')).toBeInTheDocument();
  });
});

// Phase 4 archive: manual overrides live on the Progress tab, gated on
// having at least one completed enrollment (nothing to seal otherwise)
// and hidden entirely once the student is already archived.
describe('StudentModal - Archive manual overrides (Progress tab)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows "Archive early" and "Hold active" once a completed enrollment exists', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'enrollment-1', programType: 'driver_training', completed: true } as Enrollment],
    });

    renderModal(editableStudent(), { initialTab: 'progress' });

    expect(await screen.findByRole('button', { name: /archive early/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /hold active/i })).toBeInTheDocument();
  });

  it('does not show archive actions when the student has no completed enrollment', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'enrollment-1', programType: 'driver_training', completed: false } as Enrollment],
    });

    renderModal(editableStudent(), { initialTab: 'progress' });

    await waitFor(() => expect(enrollmentsApi.getForStudent).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /archive early/i })).not.toBeInTheDocument();
  });

  it('"Archive early" requires a confirm click before calling the archive endpoint', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'enrollment-1', programType: 'driver_training', completed: true } as Enrollment],
    });
    (studentsApi.archive as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderModal(editableStudent({ id: 'student-1' }), { initialTab: 'progress' });

    await userEvent.click(await screen.findByRole('button', { name: /archive early/i }));
    expect(studentsApi.archive).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /confirm archive/i }));
    await waitFor(() => expect(studentsApi.archive).toHaveBeenCalledWith('student-1'));
  });

  it('archiving that fails says why, keeps the window open, and can be tried again', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'enrollment-1', programType: 'driver_training', completed: true } as Enrollment],
    });
    const refused = Object.assign(new Error('Request failed'), {
      isAxiosError: true, response: { status: 409, data: { success: false, error: 'This student still has an open balance.' } },
    });
    (studentsApi.archive as ReturnType<typeof vi.fn>).mockRejectedValueOnce(refused).mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ data: {} });
    const onClose = vi.fn();
    renderModal(editableStudent({ id: 'student-1' }), { initialTab: 'progress', onClose });

    await userEvent.click(await screen.findByRole('button', { name: /archive early/i }));
    await userEvent.click(screen.getByRole('button', { name: /confirm archive/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This student still has an open balance.');
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /confirm archive/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not archive this student. Please try again.'));

    // Gone with Cancel, so that it doesn't stand there next time.
    await userEvent.click(screen.getAllByRole('button', { name: /^cancel$/i })[0]);
    await userEvent.click(screen.getByRole('button', { name: /archive early/i }));
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /confirm archive/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(studentsApi.archive).toHaveBeenCalledTimes(3);
  });

  it('"Hold active" requires a reason before the confirm button is enabled', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'enrollment-1', programType: 'driver_training', completed: true } as Enrollment],
    });
    (studentsApi.archiveHold as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderModal(editableStudent({ id: 'student-1' }), { initialTab: 'progress' });

    await userEvent.click(await screen.findByRole('button', { name: /hold active/i }));
    const confirmButton = screen.getByRole('button', { name: /confirm hold/i });
    expect(confirmButton).toBeDisabled();

    await userEvent.type(screen.getByPlaceholderText(/family said/i), 'Returning in the fall');
    await userEvent.click(confirmButton);

    await waitFor(() =>
      expect(studentsApi.archiveHold).toHaveBeenCalledWith('student-1', 'Returning in the fall')
    );
  });

  it('shows a "Clear hold" action instead when the student is already held', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'enrollment-1', programType: 'driver_training', completed: true } as Enrollment],
    });
    (studentsApi.clearArchiveHold as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderModal(
      editableStudent({ id: 'student-1', archiveHeld: true, archiveHoldReason: 'Returning in spring' }),
      { initialTab: 'progress' }
    );

    expect(await screen.findByText(/returning in spring/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /clear hold/i }));

    await waitFor(() => expect(studentsApi.clearArchiveHold).toHaveBeenCalledWith('student-1'));
  });

  it('hides every archive action once the student is already archived', async () => {
    (enrollmentsApi.getForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: 'enrollment-1', programType: 'driver_training', completed: true } as Enrollment],
    });

    renderModal(editableStudent({ id: 'student-1', archivedAt: '2026-01-01T00:00:00.000Z' }), {
      initialTab: 'progress',
    });

    await waitFor(() => expect(enrollmentsApi.getForStudent).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /archive early/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /hold active/i })).not.toBeInTheDocument();
  });
});

describe('StudentModal header - "Drop student" (docs/ARCHITECTURE.md section 67)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function headerAfterLoad(closeOutAvailable: boolean, canCloseOut: boolean) {
    (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { hasCompletedInternalDe: false, closeOutAvailable },
    });
    renderModal(editableStudent(), { canCloseOut });
    // Owner/admin load the detail on open (for this button); others don't need it.
    if (canCloseOut) await waitFor(() => expect(studentsApi.getById).toHaveBeenCalledWith('student-1'));
  }

  it('shows Drop student to an owner/admin when the server says it is available, and opens the dialog', async () => {
    (studentsApi.getCloseOutPreview as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));
    await headerAfterLoad(true, true);
    const button = await screen.findByRole('button', { name: /drop student/i });
    fireEvent.click(button);
    expect(await screen.findByRole('heading', { name: 'Drop Existing Student' })).toBeInTheDocument();
  });

  it('hides it when a drop is not available (completed, already dropped, archived)', async () => {
    await headerAfterLoad(false, true);
    await screen.findByText('Existing Student');
    expect(screen.queryByRole('button', { name: /drop student/i })).not.toBeInTheDocument();
  });

  it('hides it from a role that cannot drop students, even when available', async () => {
    await headerAfterLoad(true, false);
    await screen.findByText('Existing Student');
    expect(screen.queryByRole('button', { name: /drop student/i })).not.toBeInTheDocument();
  });
});


// fix/balance-placement (docs/ARCHITECTURE.md section 67): the record header
// shows the lifecycle status chip (every role) and the Balance chip (roles
// that see money), on every tab; the Balance box lives on the Enrollments tab.
describe('StudentModal header - status chip, Balance chip, and the Balance box on Enrollments', () => {
  const balance = (b: Partial<NonNullable<Student['balance']>> = {}) => ({
    owed: 0,
    credit: 0,
    unknown: false,
    hasMoneyHistory: true,
    ...b,
  });

  function openRecord(overrides: Partial<Student>, props: Partial<ComponentProps<typeof StudentModal>> = {}) {
    const s = editableStudent(overrides);
    (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { hasCompletedInternalDe: false, ...s } });
    renderModal(s, props);
    return s;
  }

  const statusChip = () => screen.queryByTestId('lifecycle-status-chip');
  const balanceChipEl = () => screen.queryByTestId('balance-chip');

  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.getWriteOffs as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it.each([
    ['active', 'Active', 'default'],
    ['dropped', 'Dropped', 'warning'],
    ['completed', 'Completed', 'success'],
    ['archived', 'Archived', 'info'],
  ] as const)('status chip for %s reads "%s" with the list chip colour (%s)', async (status, label, tone) => {
    openRecord({ lifecycleStatus: status });
    const chip = await screen.findByTestId('lifecycle-status-chip');
    expect(chip).toHaveTextContent(label);
    expect(chip).toHaveAttribute('data-tone', tone);
  });

  it.each([
    [{ owed: 150 }, 'dropped', 'Owes $150.00', 'danger', 'Balance: owes $150.00, open balance'],
    [{ credit: 200 }, 'dropped', 'Credit $200.00', 'warning', 'Balance: credit $200.00 to refund, open balance'],
    [{ credit: 200 }, 'completed', 'Credit $200.00', 'warning', 'Balance: credit $200.00 to refund, open balance'],
    [{ credit: 75 }, 'active', 'Paid ahead $75.00', 'neutral', 'Balance: paid ahead $75.00, open balance'],
    [{ unknown: true }, 'active', 'Balance unknown', 'warning', 'Balance: unknown, open balance'],
    [{}, 'active', 'Settled', 'muted', 'Balance: settled, open balance'],
  ] as const)('Balance chip %o (%s): "%s", %s tone', async (b, status, text, tone, name) => {
    openRecord({ lifecycleStatus: status, balance: balance(b) }, { canSeeMoney: true, canCloseOut: true });
    const chip = await screen.findByRole('button', { name });
    expect(chip).toHaveTextContent(text);
    expect(chip).toHaveAttribute('data-tone', tone);
  });

  it('no Balance chip without money history', async () => {
    openRecord({ lifecycleStatus: 'active', balance: balance({ hasMoneyHistory: false }) }, { canSeeMoney: true });
    expect(await screen.findByTestId('lifecycle-status-chip')).toHaveTextContent('Active');
    expect(balanceChipEl()).not.toBeInTheDocument();
  });

  it('instructor (no money access): the status chip shows, the Balance chip never does', async () => {
    openRecord({ lifecycleStatus: 'dropped', balance: balance({ owed: 150 }) }, { canSeeMoney: false, canCloseOut: false });
    expect(await screen.findByTestId('lifecycle-status-chip')).toHaveTextContent('Dropped');
    expect(balanceChipEl()).not.toBeInTheDocument();
    expect(screen.queryByText(/Owes/)).not.toBeInTheDocument();
  });

  it('both chips stay in the header on every tab', async () => {
    openRecord({ lifecycleStatus: 'dropped', balance: balance({ owed: 150 }) }, { canSeeMoney: true });
    await screen.findByTestId('balance-chip');
    const tabs = screen.getByRole('navigation', { name: 'Tabs' });
    for (const tab of ['Progress', 'Enrollments', 'History', 'Details']) {
      fireEvent.click(within(tabs).getByRole('button', { name: tab }));
      expect(statusChip()).toHaveTextContent('Dropped');
      expect(balanceChipEl()).toHaveTextContent('Owes $150.00');
    }
  });

  it('the Balance box is not on the Details tab; it is first on the Enrollments tab', async () => {
    openRecord({ lifecycleStatus: 'dropped', balance: balance({ owed: 150 }) }, { canSeeMoney: true, canCloseOut: true });
    await screen.findByTestId('balance-chip');
    expect(screen.queryByRole('region', { name: 'Balance' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enrollments' }));
    expect(await screen.findByRole('region', { name: 'Balance' })).toHaveTextContent('Owes you $150.00');
  });

  it('clicking the Balance chip opens the Enrollments tab and focuses the Balance box', async () => {
    openRecord({ lifecycleStatus: 'dropped', balance: balance({ credit: 200 }) }, { canSeeMoney: true, canCloseOut: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Balance: credit $200.00 to refund, open balance' }));
    const box = await screen.findByRole('region', { name: 'Balance' });
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveTextContent('You owe them $200.00 credit');
  });

  it('active student with credit: the box says "Paid ahead", and owner/admin can still Refund credit', async () => {
    openRecord({ lifecycleStatus: 'active', balance: balance({ credit: 75 }) }, { canSeeMoney: true, canCloseOut: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Balance: paid ahead $75.00, open balance' }));
    const box = await screen.findByRole('region', { name: 'Balance' });
    expect(box).toHaveTextContent('Paid ahead $75.00');
    expect(box).not.toHaveTextContent('You owe them');
    expect(within(box).getByRole('button', { name: 'Refund credit' })).toBeInTheDocument();
  });
});

// fix/number-input-display (docs/TESTING.md section 2.120): the training
// hours box shows exactly what was typed, and that number is what is saved.
describe('StudentModal - training hours box shows what is typed, saves exactly that', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'student-new-1', fullName: 'Jane Doe', dateOfBirth: null },
    });
  });

  async function submitNewStudent() {
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);
    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    return (studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
  }

  it.each([
    ['99', 99],
    ['7.5', 7.5],
  ])('clear, type %j: the box shows it and the student is saved with %s hours', async (typed, sent) => {
    const user = userEvent.setup();
    renderModal();
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;

    await user.clear(box);
    expect(box.value).toBe('');
    await user.type(box, typed);
    expect(box.value).toBe(typed);

    expect((await submitNewStudent()).hoursRequired).toBe(sent);
  });

  // fix/phase1-polish (section 91): 0 hours is refused like the server does.
  it('a box left empty shows 0 once you leave it, and Save is refused - nothing is sent', async () => {
    const user = userEvent.setup();
    renderModal();
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;

    await user.clear(box);
    await user.tab();
    expect(box.value).toBe('0');
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);
    expect(await screen.findByText('Training hours must be more than 0.')).toBeInTheDocument();
    expect(studentsApi.create).not.toHaveBeenCalled();
  });
});

// fix/phase1-polish (docs/ARCHITECTURE.md section 91): the same training
// hours rule as the server (more than 0, at most 200), checked before
// anything is sent; and a refusal from the server is shown, not logged.
describe('StudentModal - training hours rule and refusals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'student-new-1', fullName: 'Jane Doe', dateOfBirth: null },
    });
    (studentsApi.update as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'student-1' } });
  });

  const fillAndSubmitNew = () => {
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Jane' } });
    fireEvent.change(document.getElementsByName('student_lastname_input')[0], { target: { value: 'Doe' } });
    fireEvent.change(document.getElementsByName('student_phone_input')[0], { target: { value: '5550100' } });
    fireEvent.submit(screen.getByTitle('Date of Birth').closest('form')!);
  };

  it.each([
    ['-2', 'Training hours must be more than 0.'],
    ['250', 'Training hours must be 200 or less.'],
  ])('new student with %j hours: refused with a clear message, nothing sent', async (typed, message) => {
    const user = userEvent.setup();
    renderModal();
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, typed);
    fillAndSubmitNew();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(studentsApi.create).not.toHaveBeenCalled();
  });

  it('200 hours is accepted (the ceiling itself)', async () => {
    const user = userEvent.setup();
    renderModal();
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, '200');
    fillAndSubmitNew();
    await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
    expect((studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0].hoursRequired).toBe(200);
  });

  const editWith = (hoursRequired: number | string) =>
    editableStudent({
      firstName: 'Existing',
      lastName: 'Student',
      phone: '(555) 555-0100',
      progress: { track: 'lessons' } as Student['progress'],
      activeEnrollment: {
        id: 'enrollment-1',
        programType: 'driver_training',
        status: 'active',
        enrollmentDate: new Date('2026-01-01'),
        completed: false,
        completionReason: null,
        withdrawnReason: null,
        // The API sends Postgres numeric as a string ("6.00").
        hoursRequired: hoursRequired as number,
      },
    });
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

  it('edit: hours changed to 0 are refused before sending', async () => {
    const user = userEvent.setup();
    renderModal(editWith(6));
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, '0');
    save();
    expect(await screen.findByText('Training hours must be more than 0.')).toBeInTheDocument();
    expect(studentsApi.update).not.toHaveBeenCalled();
  });

  // Found in the click-through: the school default arrives as "6.00" too.
  describe('the school default arrives as "6.00"', () => {
    beforeEach(() => {
      tenantSettingsMock.defaultHoursRequired = '6.00';
    });
    afterEach(() => {
      tenantSettingsMock.defaultHoursRequired = 6;
    });

    it('new student: the box shows 6 and 6 is sent as a number', async () => {
      renderModal();
      const box = screen.getByTitle('Training hours required') as HTMLInputElement;
      expect(box.value).toBe('6');
      fillAndSubmitNew();
      await waitFor(() => expect(studentsApi.create).toHaveBeenCalled());
      expect((studentsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0].hoursRequired).toBe(6);
    });

    it('edit, no active program (hours from the default): the box shows 6 and an unrelated edit sends no hours', async () => {
      renderModal(
        editableStudent({
          firstName: 'Existing',
          lastName: 'Student',
          phone: '(555) 555-0100',
          progress: { track: 'lessons' } as Student['progress'],
          activeEnrollment: undefined,
        })
      );
      const box = screen.getByTitle('Training hours required') as HTMLInputElement;
      expect(box.value).toBe('6');
      fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Renamed' } });
      save();
      await waitFor(() => expect(studentsApi.update).toHaveBeenCalled());
      expect((studentsApi.update as ReturnType<typeof vi.fn>).mock.calls[0][1]).not.toHaveProperty('hoursRequired');
    });
  });

  it('edit: hours on file as "6.00" show as 6, and leaving the box alone sends no hours', async () => {
    renderModal(editWith('6.00'));
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;
    expect(box.value).toBe('6');
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Renamed' } });
    save();
    await waitFor(() => expect(studentsApi.update).toHaveBeenCalled());
    expect((studentsApi.update as ReturnType<typeof vi.fn>).mock.calls[0][1]).not.toHaveProperty('hoursRequired');
  });

  it('edit: a deliberate refusal (409, certificate on file) shows the reason and logs no console error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    (studentsApi.update as ReturnType<typeof vi.fn>).mockRejectedValue(
      Object.assign(new Error('Request failed with status code 409'), {
        response: {
          status: 409,
          data: { error: 'Training hours cannot change: a certificate is already on file for this program.' },
        },
      })
    );
    const user = userEvent.setup();
    renderModal(editWith(6));
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, '10');
    save();
    expect(await screen.findByText(/a certificate is already on file/i)).toBeInTheDocument();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('edit: an unexpected failure (500) is still logged for debugging', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    (studentsApi.update as ReturnType<typeof vi.fn>).mockRejectedValue(
      Object.assign(new Error('Request failed with status code 500'), { response: { status: 500, data: {} } })
    );
    renderModal(editWith(6));
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Renamed' } });
    save();
    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    consoleError.mockRestore();
  });
});

// fix/112-followups (docs/ARCHITECTURE.md section 87): Edit Student ->
// Training Hours is saved (it used to be ignored on update). The box sends
// hoursRequired only when it was changed, so an edit that leaves it alone
// (a DE-only student, a finished program, a certificate on file) never trips
// the server's refusal to change hours it cannot change.
describe('StudentModal edit - Training Hours is saved when changed', () => {
  const withHours = (hoursRequired: number) =>
    editableStudent({
      firstName: 'Existing',
      lastName: 'Student',
      phone: '(555) 555-0100', // a full phone, or Save Changes stays disabled
      progress: { hoursRequired } as Student['progress'],
    });

  beforeEach(() => {
    vi.clearAllMocks();
    (studentsApi.update as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'student-1' } });
  });

  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  const sentBody = () => (studentsApi.update as ReturnType<typeof vi.fn>).mock.calls[0][1];

  it('shows the hours on file, and a changed number is sent with the edit', async () => {
    const user = userEvent.setup();
    renderModal(withHours(6));
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;
    expect(box.value).toBe('6');

    await user.clear(box);
    await user.type(box, '7.5');
    save();

    await waitFor(() => expect(studentsApi.update).toHaveBeenCalled());
    expect((studentsApi.update as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('student-1');
    expect(sentBody().hoursRequired).toBe(7.5);
  });

  it("an adult (lessons track: no hours in progress) opens showing their program's own hours, not the school default", () => {
    renderModal(
      editableStudent({
        firstName: 'Existing',
        lastName: 'Student',
        phone: '(555) 555-0100',
        dateOfBirth: new Date('1990-01-01'),
        progress: { track: 'lessons' } as Student['progress'],
        activeEnrollment: {
          id: 'enrollment-1',
          programType: 'driver_training',
          status: 'active',
          enrollmentDate: new Date('2026-01-01'),
          completed: false,
          completionReason: null,
          withdrawnReason: null,
          hoursRequired: 2.5,
        },
      })
    );
    expect((screen.getByTitle('Training hours required') as HTMLInputElement).value).toBe('2.5');
  });

  it('an edit that leaves the box alone does not send hoursRequired', async () => {
    renderModal(withHours(6));
    fireEvent.change(document.getElementsByName('student_firstname_input')[0], { target: { value: 'Renamed' } });
    save();

    await waitFor(() => expect(studentsApi.update).toHaveBeenCalled());
    expect(sentBody()).not.toHaveProperty('hoursRequired');
    expect(sentBody().firstName).toBe('Renamed');
  });

  it('typing the same number back is "unchanged" too', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderModal(withHours(6), { onClose });
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, '6');
    save();

    // Nothing changed at all: it closes without a request (§113).
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(studentsApi.update).not.toHaveBeenCalled();
  });

  it("the server's reason is shown when it refuses the change, and the form stays open", async () => {
    const onClose = vi.fn();
    (studentsApi.update as ReturnType<typeof vi.fn>).mockRejectedValue(
      Object.assign(new Error('Request failed with status code 409'), {
        response: {
          status: 409,
          data: { error: 'Training hours cannot change: a certificate is already on file for this program.' },
        },
      })
    );
    const user = userEvent.setup();
    renderModal(withHours(6), { onClose });
    const box = screen.getByTitle('Training hours required') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, '10');
    save();

    expect(await screen.findByText(/a certificate is already on file/i)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(box.value).toBe('10');
  });
});
