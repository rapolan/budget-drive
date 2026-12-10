import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { StudentsPage } from './Students';
import { studentsApi, lessonsApi, dashboardApi, guardiansApi, searchApi, enrollmentsApi, feeFlagsApi } from '@/api';
import type { Student, Guardian, Lesson, StudentProgress } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    studentsApi: { ...actual.studentsApi, getAll: vi.fn(), getById: vi.fn(), delete: vi.fn(), getCloseOutPreview: vi.fn() },
    lessonsApi: { ...actual.lessonsApi, getAll: vi.fn(), getMostRecentByStudent: vi.fn().mockResolvedValue({ data: null }) },
    dashboardApi: { ...actual.dashboardApi, getNoShowAlerts: vi.fn() },
    guardiansApi: {
      ...actual.guardiansApi,
      getAll: vi.fn(),
      getById: vi.fn(),
      getStudentsForGuardian: vi.fn().mockResolvedValue({ data: [] }),
      findCandidates: vi.fn().mockResolvedValue({ data: [] }),
    },
    searchApi: { ...actual.searchApi, people: vi.fn() },
    enrollmentsApi: { ...actual.enrollmentsApi, complete: vi.fn() },
    feeFlagsApi: {
      ...actual.feeFlagsApi,
      markStudentFeesPaid: vi.fn().mockResolvedValue({ data: [] }),
      getOutstandingForStudent: vi.fn().mockResolvedValue({ data: [] }),
    },
  };
});

// SmartBookingForm pulls in the full booking wizard (date presets, slot
// search, etc.) - irrelevant to proving what prop value Students.tsx's
// handleBookAgain hands it. Stub it down to just the one prop under test.
vi.mock('@/components/scheduling/SmartBookingForm', () => ({
  SmartBookingForm: (props: { prefilledDuration?: number }) => (
    <div data-testid="smart-booking-form" data-prefilled-duration={JSON.stringify(props.prefilledDuration)} />
  ),
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    tenant: null,
    tenantType: 'school',
    settings: { defaultHoursRequired: 6 },
    loading: false,
    error: null,
    refreshSettings: vi.fn(),
    updateTheme: vi.fn(),
  }),
}));

// The Delete action is owner/admin only (fix/student-delete-safe) - tests
// default to an owner; the role-gate test below switches it.
const authState = vi.hoisted(() => ({ role: 'owner' as string }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: authState.role } }),
}));

afterEach(() => {
  cleanup();
  authState.role = 'owner';
});

function emptyStudent(overrides: Partial<Student>): Student {
  return {
    id: 'student-1',
    tenantId: 'tenant-1',
    fullName: 'Test Student',
    email: 'test@example.com',
    status: 'active',
    enrollmentDate: new Date('2026-01-01'),
    totalHoursCompleted: 0,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  } as Student;
}

function emptyGuardian(overrides: Partial<Guardian>): Guardian {
  return {
    id: 'guardian-1',
    tenantId: 'tenant-1',
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane@example.com',
    phone: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  } as Guardian;
}

function renderStudentsPage(locationState?: Record<string, unknown>) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const initialEntries = locationState
    ? [{ pathname: '/students', state: locationState }]
    : ['/students'];
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <StudentsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

// Regression coverage: the backend attaches a needsGuardian flag (true only
// for minors with no linked guardian record) to every student read, and
// rejects marking such a student's program complete. needsGuardian no
// longer has its own standalone filter chip - it's one of Needs
// Attention's OVERLAY reasons (a student can be genuinely Scheduled/Ready
// to Book AND need a guardian at the same time - both are shown, neither
// is hidden by the other), surfaced via a per-row "Needs guardian" amber
// flag next to the status badge.
describe('Students list - needsGuardian flagging folds into Needs Attention', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  const readyToBookEnrollment = {
    id: 'enrollment-ready',
    programType: 'driver_training' as const,
    status: 'active' as const,
    enrollmentDate: new Date('2026-01-01'),
    completed: false,
    completionReason: null,
    withdrawnReason: null,
  };

  it('shows a "Needs guardian" flag on an affected student row, additively alongside their base status', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'minor-1', fullName: 'Minor No Guardian', needsGuardian: true, activeEnrollment: readyToBookEnrollment }),
        emptyStudent({ id: 'adult-1', fullName: 'Adult Fine', needsGuardian: false, activeEnrollment: readyToBookEnrollment }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Minor No Guardian')).toBeInTheDocument();
    });

    const minorRow = screen.getByText('Minor No Guardian').closest('tr')!;
    expect(within(minorRow).getByText('Needs guardian')).toBeInTheDocument();
    // Additive, not exclusive (per the standing design decision): the
    // student's base status badge is still shown alongside the flag, not
    // replaced by it.
    expect(within(minorRow).getByText(/ready to book/i)).toBeInTheDocument();

    const adultRow = screen.getByText('Adult Fine').closest('tr')!;
    expect(within(adultRow).queryByText('Needs guardian')).not.toBeInTheDocument();
  });

  // student-dob-optional (rule 5): same shared mechanism as "Needs
  // guardian" above - a "Birth date missing" flag on the row.
  it('shows a "Birth date missing" flag on a student with no date of birth on file, not on one that has it', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'no-dob-1', fullName: 'No DOB Student', dateOfBirth: undefined, activeEnrollment: readyToBookEnrollment }),
        emptyStudent({ id: 'has-dob-1', fullName: 'Has DOB Student', dateOfBirth: new Date('2000-01-01'), activeEnrollment: readyToBookEnrollment }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('No DOB Student')).toBeInTheDocument();
    });

    const noDobRow = screen.getByText('No DOB Student').closest('tr')!;
    expect(within(noDobRow).getByText('Birth date missing')).toBeInTheDocument();

    const hasDobRow = screen.getByText('Has DOB Student').closest('tr')!;
    expect(within(hasDobRow).queryByText('Birth date missing')).not.toBeInTheDocument();
  });

  it('there is no standalone "Needs Guardian" filter chip in the bar', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'minor-1', fullName: 'Minor No Guardian', needsGuardian: true })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Minor No Guardian')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /^needs guardian$/i })).not.toBeInTheDocument();
  });

  it('the "Needs Attention" filter includes a needs-guardian student even when their base status is Ready to Book', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');

    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'minor-1', fullName: 'Minor No Guardian', needsGuardian: true, activeEnrollment: readyToBookEnrollment, dateOfBirth: new Date('2010-01-01') }),
        emptyStudent({ id: 'adult-1', fullName: 'Adult Fine', needsGuardian: false, activeEnrollment: readyToBookEnrollment, dateOfBirth: new Date('1990-01-01') }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Adult Fine')).toBeInTheDocument();
    });

    const filterButton = screen.getByRole('button', { name: /^needs attention/i });
    await userEvent.click(filterButton);

    expect(screen.getByText('Minor No Guardian')).toBeInTheDocument();
    expect(screen.queryByText('Adult Fine')).not.toBeInTheDocument();
  });
});

// The filter bar is exactly 6 working-state chips (All/Scheduled/Ready to
// Book/Needs Attention/Completed/Inactive). new_this_month is stat-card-
// only; turning_18/no_show_followup/needs_guardian have no chip at all
// (turning_18 stays reachable only via Dashboard's deep-link; the other
// two folded entirely into Needs Attention).
describe('Students list - filter bar is exactly 6 chips', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'Solo Student' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
  });

  it('renders exactly the 6 named chips and none of the removed ones', async () => {
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Solo Student')).toBeInTheDocument());

    // The Active / Dropped / Completed / Archived status group (§67) is a
    // separate row; the 6 program chips are everything outside it.
    const statusGroup = screen.getByRole('group', { name: 'Student status' });
    const programChips = screen
      .getAllByRole('button')
      .filter((b) => !statusGroup.contains(b));
    for (const label of ['All', 'Scheduled', 'Ready to Book', 'Needs Attention', 'Completed', 'Inactive']) {
      expect(programChips.filter((b) => new RegExp(`^${label}`, 'i').test(b.textContent ?? ''))).toHaveLength(1);
    }

    expect(screen.queryByRole('button', { name: /^new$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^turning 18/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^needs guardian$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^no.show/i })).not.toBeInTheDocument();
  });

  it('"New This Month" is a stat card, not a filter chip - no filter narrows to it', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Solo Student')).toBeInTheDocument());

    // "New This Month" is a Behind-the-Wheel-only card (the All tab has no
    // cards at all - see the program-tabs describe block below).
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^Behind-the-Wheel/ }));

    await waitFor(() => expect(screen.getByText('New This Month')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /new this month/i })).not.toBeInTheDocument();
  });
});

// Color swap (item 5): Scheduled is now green/success ("on track, all
// set"), Ready to Book is now blue/info ("neutral, between lessons") -
// reversed from the original assignment. Checked at the chip level here;
// StudentStatusBadge.test.tsx covers the status-column pill itself.
describe('Students list - Scheduled/Ready to Book color swap on filter chips', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'Solo Student' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
  });

  it('the Scheduled chip uses success/green tokens, not info/blue', async () => {
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Solo Student')).toBeInTheDocument());

    const chip = screen.getByRole('button', { name: /^scheduled/i });
    expect(chip.className).toContain('status-success');
    expect(chip.className).not.toContain('text-primary');
  });

  it('the Ready to Book chip uses info/blue tokens, not success/green', async () => {
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Solo Student')).toBeInTheDocument());

    const chip = screen.getByRole('button', { name: /^ready to book/i });
    expect(chip.className).toContain('text-primary');
    expect(chip.className).not.toContain('status-success');
  });
});

// Regression coverage: completion was previously only reachable by opening
// a student and navigating to the Enrollments tab. This is a GUIDED
// surfacing, not a freely editable status dropdown, and the eligibility
// rule is deliberately split by track (progress.track is read as already
// computed by computeStudentProgress, never recomputed here - see
// progressCalculationOwnership.test.ts):
//   - HOURS track (minors): percentComplete is measured against the real
//     DMV-required hours, an objective finish line - the action
//     auto-surfaces once it hits 100%.
//   - LESSONS track (adults): lessonsRequired is defined as lessonsBooked
//     itself, so no percentage ever means "finished" - the action is
//     always available once they have at least one completed lesson,
//     never gated on percentComplete.
// Confirming still requires a non-empty reason, same guarded shape as
// StudentModal's own enrollment-tab flow.
describe('Students list - guided Mark complete action', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  const activeEligibleEnrollment = {
    id: 'enrollment-ready',
    programType: 'driver_training' as const,
    status: 'active' as const,
    enrollmentDate: new Date('2026-01-01'),
    completed: false,
    completionReason: null,
    withdrawnReason: null,
  };

  it('[hours track / minor] shows "Mark complete" once progress reaches 100% of required hours', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({
          id: 'ready-1',
          fullName: 'Ready Student',
          activeEnrollment: activeEligibleEnrollment,
          progress: { track: 'hours', percentComplete: 100, displayLabel: '6 / 6 hrs', needsDateOfBirth: false } as StudentProgress,
        }),
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Ready Student')).toBeInTheDocument();
    });

    expect(screen.getAllByTitle('Mark complete').length).toBeGreaterThan(0);
  });

  it('[hours track / minor] does not show "Mark complete" below 100% of required hours', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({
          id: 'not-ready-1',
          fullName: 'Not Ready Student',
          activeEnrollment: activeEligibleEnrollment,
          progress: { track: 'hours', percentComplete: 67, displayLabel: '4 / 6 hrs', needsDateOfBirth: false } as StudentProgress,
        }),
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Not Ready Student')).toBeInTheDocument();
    });

    expect(screen.queryByTitle('Mark complete')).not.toBeInTheDocument();
  });

  it('[lessons track / adult] shows "Mark complete" with at least one completed lesson, regardless of percentComplete', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({
          id: 'adult-ready-1',
          fullName: 'Adult With Progress',
          activeEnrollment: activeEligibleEnrollment,
          // Only 5 of 8 booked lessons done (63%) - nowhere near "100%",
          // but the lessons track has no objective finish line, so this
          // must still be eligible: it's the admin's judgment call, not a
          // computed milestone.
          progress: {
            track: 'lessons',
            percentComplete: 63,
            lessonsCompleted: 5,
            lessonsBooked: 8,
            lessonsRequired: 8,
            displayLabel: '5 of 8 lessons (63%)',
            needsDateOfBirth: false,
          } as StudentProgress,
        }),
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Adult With Progress')).toBeInTheDocument();
    });

    expect(screen.getAllByTitle('Mark complete').length).toBeGreaterThan(0);
  });

  it('[lessons track / adult] does not show "Mark complete" with zero completed lessons', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({
          id: 'adult-not-ready-1',
          fullName: 'Adult No Lessons Yet',
          activeEnrollment: activeEligibleEnrollment,
          progress: {
            track: 'lessons',
            percentComplete: 0,
            lessonsCompleted: 0,
            lessonsBooked: 0,
            lessonsRequired: 0,
            displayLabel: 'No lessons booked',
            needsDateOfBirth: false,
          } as StudentProgress,
        }),
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Adult No Lessons Yet')).toBeInTheDocument();
    });

    expect(screen.queryByTitle('Mark complete')).not.toBeInTheDocument();
  });

  it('does not show "Mark complete" for an enrollment already completed', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({
          id: 'done-1',
          fullName: 'Already Done',
          activeEnrollment: { ...activeEligibleEnrollment, status: 'completed', completed: true },
          progress: { track: 'completed', percentComplete: 100, displayLabel: 'Completed', needsDateOfBirth: false } as StudentProgress,
        }),
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Already Done')).toBeInTheDocument();
    });

    expect(screen.queryByTitle('Mark complete')).not.toBeInTheDocument();
  });

  it('does not show "Mark complete" for a student with no active enrollment', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'none-1', fullName: 'No Enrollment', activeEnrollment: null })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('No Enrollment')).toBeInTheDocument();
    });

    expect(screen.queryByTitle('Mark complete')).not.toBeInTheDocument();
  });

  it('clicking Mark complete shows a simple confirm dialog with no reason field, and confirms in one call (item 1)', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (enrollmentsApi.complete as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { ...activeEligibleEnrollment, completed: true } });

    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({
          id: 'ready-2',
          fullName: 'Ready Student Two',
          activeEnrollment: activeEligibleEnrollment,
          progress: { track: 'hours', percentComplete: 100, displayLabel: '6 / 6 hrs', needsDateOfBirth: false } as StudentProgress,
        }),
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Ready Student Two')).toBeInTheDocument();
    });

    const markCompleteButton = screen.getAllByTitle('Mark complete')[0];
    await userEvent.click(markCompleteButton);

    // Item 1 regression: the reason step is gone entirely - only a
    // confirm dialog remains, and it's enabled immediately.
    const confirmButton = await screen.findByRole('button', { name: /confirm complete/i });
    expect(confirmButton).not.toBeDisabled();
    expect(screen.queryByPlaceholderText(/finished all required hours/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/completion reason/i)).not.toBeInTheDocument();
    expect(screen.getByText(/mark ready student two complete\?/i)).toBeInTheDocument();

    await userEvent.click(confirmButton);

    await waitFor(() => {
      expect(enrollmentsApi.complete).toHaveBeenCalledWith('enrollment-ready');
    });
  });

  // Regression coverage: the table view's confirm used to render its
  // Cancel/Confirm buttons in a `justify-between`-spread row stretched
  // across the full colSpan width, pushing them out to the far-right edge
  // of the table (where the old sticky action column used to be) even
  // though the row action that opened it lives under the name on the left.
  // The confirm now renders in a width-constrained block anchored under
  // the name, so Cancel/Confirm never drift away from where the user
  // clicked.
  it('renders the table-view confirm compactly under the name, not stretched full-width', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');

    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({
          id: 'ready-3',
          fullName: 'Ready Student Three',
          activeEnrollment: activeEligibleEnrollment,
          progress: { track: 'hours', percentComplete: 100, displayLabel: '6 / 6 hrs', needsDateOfBirth: false } as StudentProgress,
        }),
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Ready Student Three')).toBeInTheDocument();
    });

    const markCompleteButton = screen.getAllByTitle('Mark complete')[0];
    await userEvent.click(markCompleteButton);

    const confirmText = await screen.findByText(/mark ready student three complete\?/i);
    // The confirm's own wrapper (text + buttons together) is width-
    // constrained and NOT spread with justify-between across the row -
    // that's what let Cancel/Confirm drift to the far-right edge before.
    const confirmWrapper = confirmText.parentElement as HTMLElement;
    expect(confirmWrapper.className).toMatch(/max-w-sm/);
    expect(confirmWrapper.className).not.toMatch(/justify-between/);
  });
});

// Coverage for the new Students | Guardians segmented toggle - a shared
// page shell with two independent list sources, not a new top-level nav
// item or a "Clients"/"People" parent section.
describe('Students page - Guardians tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'Jessica Park' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
    (guardiansApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyGuardian({ id: 'guardian-1', firstName: 'Jane', lastName: 'Doe' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
  });

  it('shows the Students list by default and switches to the Guardians list on toggle click', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Jessica Park')).toBeInTheDocument();
    });
    expect(guardiansApi.getAll).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Guardians' }));

    await waitFor(() => {
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    });
    expect(screen.queryByText('Jessica Park')).not.toBeInTheDocument();
  });

  it('the "Add" button label and action follow the active tab', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    renderStudentsPage();

    await waitFor(() => {
      expect(screen.getByText('Jessica Park')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /add student/i })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Guardians' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /add guardian/i })).toBeInTheDocument();
    });
  });

  it('clicking a guardian row opens the guardian detail modal', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    renderStudentsPage();

    await userEvent.click(screen.getByRole('button', { name: 'Guardians' }));
    await waitFor(() => {
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByText('Jane Doe'));

    expect(await screen.findByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });
});

// Guardian-first enrollment (the phone-call flow): "Enroll another student"
// opens the student form pre-seeded with the guardian already linked and a
// specific set of carried-over fields - never date of birth, permit
// details, or anything else student-specific.
describe('Students page - guardian-first enrollment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [],
      pagination: { page: 1, limit: 50, total: 0, totalPages: 1 },
    });
    (guardiansApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: 'guardian-1',
          tenantId: 'tenant-1',
          firstName: 'Jane',
          lastName: 'Doe',
          email: 'jane@example.com',
          phone: null,
          createdAt: new Date('2026-01-01'),
          updatedAt: new Date('2026-01-01'),
        } as Guardian,
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
    (guardiansApi.getStudentsForGuardian as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: 'student-1',
          fullName: 'Alice Doe',
          lastName: 'Doe',
          addressLine1: '123 Main St',
          city: 'Springfield',
          state: 'CA',
          zipCode: '90001',
          emergencyContactFirstName: 'Jane',
          emergencyContactLastName: 'Doe',
          emergencyContactPhone: '5550100',
          isPrimary: true,
          relationship: 'mother',
        },
      ],
    });
  });

  it('opens the student form pre-filled from the guardian\'s primary student, without date of birth', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    renderStudentsPage();

    await userEvent.click(screen.getByRole('button', { name: 'Guardians' }));
    await waitFor(() => expect(screen.getByText('Jane Doe')).toBeInTheDocument());
    await userEvent.click(screen.getByText('Jane Doe'));

    const enrollButton = await screen.findByRole('button', { name: /enroll another student/i });
    await userEvent.click(enrollButton);

    // The student form opened in create mode with the guardian pre-selected.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /create student/i })).toBeInTheDocument();
    });

    const lastNameInput = document.getElementsByName('student_lastname_input')[0] as HTMLInputElement;
    expect(lastNameInput.value).toBe('Doe');

    const streetInput = document.getElementsByName('student_street_input')[0] as HTMLInputElement;
    expect(streetInput.value).toBe('123 Main St');

    const dobInput = document.getElementsByName('student_dob_input')[0] as HTMLInputElement;
    expect(dobInput.value).toBe('');
  });
});

// Unified search: typing in the shared search bar overlays mixed
// student+guardian results regardless of which tab is active, and reverts
// to the tab's normal view when cleared.
describe('Students page - unified search', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'Jessica Park' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
    (guardiansApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyGuardian({ id: 'guardian-1', firstName: 'Jane', lastName: 'Smith' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
  });

  it('shows mixed typed results while on the Students tab, including a guardian match', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (searchApi.people as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { type: 'student', id: 'student-1', name: 'Jessica Park', email: 'jessica@example.com', phone: null },
        { type: 'guardian', id: 'guardian-1', name: 'Jane Smith', email: null, phone: '5550100' },
      ],
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Jessica Park')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/search students and guardians/i);
    await userEvent.type(searchInput, 'Smith');

    await waitFor(() => expect(searchApi.people).toHaveBeenCalledWith('Smith'));

    expect(await screen.findByText('Jane Smith')).toBeInTheDocument();
    expect(screen.getByText('Student')).toBeInTheDocument();
    expect(screen.getByText('Guardian')).toBeInTheDocument();
  });

  it('hides the status filter chips while searching', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (searchApi.people as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Jessica Park')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^All/ })).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/search students and guardians/i);
    await userEvent.type(searchInput, 'xyz');

    await waitFor(() => expect(searchApi.people).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'All' })).not.toBeInTheDocument();
  });

  it('reverts to the normal tab view when the search box is cleared', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (searchApi.people as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Jessica Park')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/search students and guardians/i);
    await userEvent.type(searchInput, 'xyz');
    await waitFor(() => expect(searchApi.people).toHaveBeenCalled());

    await userEvent.clear(searchInput);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^All/ })).toBeInTheDocument();
    });
  });

  it('clicking a guardian result from the Students tab opens the guardian detail modal', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (searchApi.people as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ type: 'guardian', id: 'guardian-1', name: 'Jane Smith', email: null, phone: '5550100' }],
    });
    (guardiansApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: emptyGuardian({ id: 'guardian-1', firstName: 'Jane', lastName: 'Smith' }),
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Jessica Park')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/search students and guardians/i);
    await userEvent.type(searchInput, 'Smith');
    const resultRow = await screen.findByText('Jane Smith');
    await userEvent.click(resultRow);

    await waitFor(() => expect(guardiansApi.getById).toHaveBeenCalledWith('guardian-1'));
    expect(await screen.findByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });

  // Phase 4 archive: an archived student must still be findable by name,
  // clearly tagged but fully present in results - "archived" never means
  // "hidden" in search, only "off the default working list."
  it('tags an archived student result "Archived" but still lets it be clicked into', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (searchApi.people as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { type: 'student', id: 'archived-1', name: 'Ada Chen', email: null, phone: null, archivedAt: '2026-01-15T00:00:00.000Z' },
      ],
    });
    (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: emptyStudent({ id: 'archived-1', fullName: 'Ada Chen' }),
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Jessica Park')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/search students and guardians/i);
    await userEvent.type(searchInput, 'Ada');

    expect(await screen.findByText('Ada Chen')).toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();

    await userEvent.click(screen.getByText('Ada Chen'));
    await waitFor(() => expect(studentsApi.getById).toHaveBeenCalledWith('archived-1'));
  });
});

// Regression: Postgres numeric columns (lessons.duration) come back through
// the API as strings ("60.00", not 60). handleBookLesson must coerce before
// building bookAgainPrefill, or the wizard's duration state initializes as
// that string, which schedulingService's slot-generation arithmetic then
// silently string-concatenates instead of adding (540 + "60.00" =
// "54060.00"), producing zero search results every time.
//
// There is no separate "Book Again" button - "Book Lesson" prefills from
// the student's most recent lesson automatically when one exists.
describe('Students page - "Book Lesson" duration coercion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'Pepper Pottsss' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
  });

  it('coerces mostRecentLesson.duration to a number before it reaches the booking wizard', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');

    (lessonsApi.getMostRecentByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: 'lesson-1',
        instructorId: 'instructor-1',
        // Real Postgres numeric-column shape: a string, not a number.
        duration: '60.00' as unknown as number,
        lessonType: 'behind_wheel',
        startTime: '09:00:00',
        pickupAddress: '123 Main St',
      } as Lesson,
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Pepper Pottsss')).toBeInTheDocument());

    await userEvent.click(screen.getByText('Pepper Pottsss'));

    // The modal's own header "Book Lesson" button, not the table row's
    // icon-only "Book lesson" button underneath it (same accessible name
    // pattern, case-insensitively) - scope by the modal's close button,
    // the one unambiguous anchor for "inside the open modal."
    const modalContainer = (await screen.findByLabelText('Close modal')).closest('div')!.parentElement!;
    const bookButton = await within(modalContainer).findByRole('button', { name: /book lesson/i });
    await userEvent.click(bookButton);

    const form = await screen.findByTestId('smart-booking-form');
    const prefilledDuration = JSON.parse(form.getAttribute('data-prefilled-duration')!);
    expect(prefilledDuration).toBe(60);
    expect(typeof prefilledDuration).toBe('number');
  });
});

// feat/student-close-out: ONE "More" (⋯) menu per student - Edit, Book
// lesson, Drop student (only when the server says it is available) and Delete
// (owner/admin) - identical in the card and table views, replacing the
// scattered per-row icons. The quick status buttons stay on the row.
describe.each(['table', 'cards'] as const)('Students list (%s view) - the "More" menu', (view) => {
  const menuButton = (name: string) => screen.getByRole('button', { name: `More actions for ${name}` });

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.setItem('students-view-mode', view);
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'student-1', fullName: 'Active Student', closeOutAvailable: true }),
        emptyStudent({ id: 'student-2', fullName: 'Finished Student', closeOutAvailable: false }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });
  });
  afterEach(() => sessionStorage.clear());

  async function openMenu(name: string) {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByText(name)).toBeInTheDocument());
    await user.click(menuButton(name));
    const menu = await screen.findByRole('menu', { name: `More actions for ${name}` });
    return { user, menu, items: within(menu).getAllByRole('menuitem').map((i) => i.textContent) };
  }

  it('owner/admin: Edit, Book lesson, Drop student and Delete for a student a drop applies to', async () => {
    authState.role = 'admin';
    renderStudentsPage();
    const { items } = await openMenu('Active Student');
    expect(items).toEqual(['Edit', 'Book lesson', 'Drop student', 'Delete']);
  });

  it('owner/admin: no Drop student for a student the server says it does not apply to', async () => {
    authState.role = 'owner';
    renderStudentsPage();
    const { items } = await openMenu('Finished Student');
    expect(items).toEqual(['Edit', 'Book lesson', 'Delete']);
  });

  it.each(['staff', 'instructor', 'viewer'])('%s: only Edit and Book lesson - never Drop student or Delete', async (role) => {
    authState.role = role;
    renderStudentsPage();
    const { items } = await openMenu('Active Student');
    expect(items).toEqual(['Edit', 'Book lesson']);
  });

  it('there is exactly one menu per student and no loose Edit/Book/Delete icons on the row', async () => {
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Active Student')).toBeInTheDocument());
    expect(screen.getAllByRole('button', { name: /^More actions for / })).toHaveLength(2);
    expect(screen.queryByLabelText('Edit student')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Book a lesson')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Delete student')).not.toBeInTheDocument();
  });

  it('Delete opens the permanent-delete confirm, and nothing is sent until confirmed', async () => {
    renderStudentsPage();
    const { user, menu } = await openMenu('Active Student');
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByText(/permanently delete this student\? this can't be undone\./i)).toBeInTheDocument();
    expect(studentsApi.delete).not.toHaveBeenCalled();
  });

  it('a 409 from Delete is shown, not swallowed', async () => {
    (studentsApi.delete as ReturnType<typeof vi.fn>).mockRejectedValue({
      response: {
        status: 409,
        data: {
          success: false,
          error: "This student has 2 lessons, which must be kept, so they can't be deleted.",
          code: 'STUDENT_HAS_RECORDS_CANNOT_ARCHIVE',
        },
      },
    });
    renderStudentsPage();
    const { user, menu } = await openMenu('Active Student');
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: /delete permanently/i }));
    expect(await screen.findByText(/which must be kept/i)).toBeInTheDocument();
    expect(studentsApi.delete).toHaveBeenCalledWith('student-1');
  });

  it('Drop student opens the drop dialog for that student', async () => {
    (studentsApi.getCloseOutPreview as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));
    renderStudentsPage();
    const { user, menu } = await openMenu('Active Student');
    await user.click(within(menu).getByRole('menuitem', { name: 'Drop student' }));
    expect(await screen.findByRole('heading', { name: 'Drop Active Student' })).toBeInTheDocument();
    expect(studentsApi.getCloseOutPreview).toHaveBeenCalledWith('student-1');
  });

  it('keyboard: Enter opens with focus on the first item, arrows move, Escape closes and returns focus', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Active Student')).toBeInTheDocument());
    const trigger = menuButton('Active Student');
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    trigger.focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: 'Book lesson' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('phone width (375px): the trigger is a 40px touch target and the menu stays inside the screen', async () => {
    const original = { width: window.innerWidth, height: window.innerHeight };
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 667 });
    try {
      renderStudentsPage();
      await waitFor(() => expect(screen.getByText('Active Student')).toBeInTheDocument());
      const trigger = menuButton('Active Student');
      expect(trigger.className).toMatch(/\bh-10\b/);
      expect(trigger.className).toMatch(/\bw-10\b/);
      // A trigger near the left edge of a phone screen.
      trigger.getBoundingClientRect = () => ({ left: 16, right: 56, top: 200, bottom: 240, width: 40, height: 40, x: 16, y: 200, toJSON: () => ({}) });
      const { default: userEvent } = await import('@testing-library/user-event');
      await userEvent.setup().click(trigger);
      const menu = await screen.findByRole('menu');
      const left = parseFloat(menu.style.left);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left + 192).toBeLessThanOrEqual(375 - 8);
      for (const item of within(menu).getAllByRole('menuitem')) {
        expect(item.className).toMatch(/min-h-\[44px\]/);
      }
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: original.width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: original.height });
    }
  });
});

describe('Students list - fee actions (Paid / Waive) under the name', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it('shows Mark-fees-paid and Waive-fees icons when a student has an outstanding fee', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'Fee Student', hasOutstandingFee: true, outstandingFeeAmount: 50 })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Fee Student')).toBeInTheDocument());

    expect(screen.getByLabelText('Mark outstanding fees paid')).toBeInTheDocument();
    expect(screen.getByLabelText('Waive outstanding fees')).toBeInTheDocument();
  });

  it('does not show fee action icons when a student has no outstanding fee', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'No Fee Student', hasOutstandingFee: false })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('No Fee Student')).toBeInTheDocument());

    expect(screen.queryByLabelText('Mark outstanding fees paid')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Waive outstanding fees')).not.toBeInTheDocument();
  });

  // The flags as GET /students/:id/fee-flags sends them - amount already
  // coerced by the api module, payee fixed on each flag (§72).
  const outstandingFlag = (payee: 'school' | 'instructor', id = `flag-${payee}`) => ({
    id,
    tenantId: 'tenant-1',
    studentId: 'student-1',
    lessonId: 'lesson-1',
    amount: 50,
    reason: 'Late cancellation',
    status: 'outstanding',
    payee,
    waivedBy: null,
    waivedReason: null,
    waivedAt: null,
    paidPaymentId: null,
    paidAt: null,
    instructorPaidMethod: null,
    instructorPaidOn: null,
    instructorPaidMarkedBy: null,
    createdAt: '2026-12-03T18:00:00.000Z',
    updatedAt: '2026-12-03T18:00:00.000Z',
  });

  const renderFeeStudent = async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'Fee Student', hasOutstandingFee: true, outstandingFeeAmount: 50 })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Fee Student')).toBeInTheDocument());
  };

  it('fees owed to the school: "Mark outstanding fees paid" asks to confirm, then calls markStudentFeesPaid with no instructor details', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [outstandingFlag('school')] });
    (feeFlagsApi.markStudentFeesPaid as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    await renderFeeStudent();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Mark outstanding fees paid'));

    await waitFor(() => expect(screen.getByText(/Mark \$50.00 in outstanding fees as paid for Fee Student/)).toBeInTheDocument());
    expect(screen.queryByText('How was it paid?')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark paid' }));

    await waitFor(() => expect(feeFlagsApi.markStudentFeesPaid).toHaveBeenCalledWith('student-1', undefined));
  });

  it('a fee owed to the instructor needs how and when they were paid before Mark paid works (§72)', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [outstandingFlag('instructor'), outstandingFlag('school')],
    });
    (feeFlagsApi.markStudentFeesPaid as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    await renderFeeStudent();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Mark outstanding fees paid'));

    await waitFor(() => expect(screen.getByText(/\$50.00 is owed to the instructor/)).toBeInTheDocument());
    expect(screen.getByText(/\$50.00 owed to the school is recorded as a payment/)).toBeInTheDocument();
    const markPaid = screen.getByRole('button', { name: 'Mark paid' });
    expect(markPaid).toBeDisabled();

    await user.click(screen.getByLabelText('Cash'));
    fireEvent.change(screen.getByLabelText('Date paid'), { target: { value: '2026-12-08' } });
    expect(markPaid).not.toBeDisabled();
    await user.click(markPaid);

    await waitFor(() =>
      expect(feeFlagsApi.markStudentFeesPaid).toHaveBeenCalledWith('student-1', { method: 'cash', paidOn: '2026-12-08' })
    );
  });

  it('"Not yet" closes the dialog without marking anything paid', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (feeFlagsApi.getOutstandingForStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [outstandingFlag('school')] });
    await renderFeeStudent();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Mark outstanding fees paid'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Not yet' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Not yet' }));

    expect(screen.queryByRole('button', { name: 'Mark paid' })).not.toBeInTheDocument();
    expect(feeFlagsApi.markStudentFeesPaid).not.toHaveBeenCalled();
  });

  it('staff can mark fees paid but get no Waive action - waivers are owner/admin only (§72)', async () => {
    authState.role = 'staff';
    await renderFeeStudent();

    expect(screen.getByLabelText('Mark outstanding fees paid')).toBeInTheDocument();
    expect(screen.queryByLabelText('Waive outstanding fees')).not.toBeInTheDocument();
  });
});

// Program-aware Students page, restructured as Notion-style tabs (see
// docs/ARCHITECTURE.md's Students-page section): switching the
// Behind-the-Wheel/Driver Education/All tab swaps cards, status filters,
// and columns together. Tabs read only the already-attached
// activeEnrollment/deEnrollment fields, and a dual-program student must
// appear exactly once per tab it matches - never duplicated.
describe('Students list - program tabs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  const btwEnrollment = {
    id: 'enrollment-btw',
    programType: 'driver_training' as const,
    status: 'active' as const,
    enrollmentDate: new Date('2026-01-01'),
    completed: false,
    completionReason: null,
    withdrawnReason: null,
  };

  const deEnrollment = {
    id: 'enrollment-de',
    status: 'active' as const,
    completed: false,
    deDeliveryMode: 'online' as const,
    manualCompletedHours: 10,
    cohortName: null,
    awaitingCertificate: false,
  };

  it('defaults to the "All" tab on first load - the landing view never hides a student behind an unchosen program', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'btw-only', fullName: 'BTW Only Student', activeEnrollment: btwEnrollment, deEnrollment: null }),
        emptyStudent({ id: 'de-only', fullName: 'DE Only Student', activeEnrollment: null, deEnrollment }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    expect(screen.getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
    // Both a BTW-only and a DE-only student are visible without clicking
    // any tab - the default never narrows by program.
    expect(screen.getByText('DE Only Student')).toBeInTheDocument();
    // All has no stat cards - "Scheduled" still exists as a status chip
    // (the 6 BTW-shaped chips are shared with All), so check for the
    // BTW-only "New This Month" card specifically instead.
    expect(screen.queryByText('New This Month')).not.toBeInTheDocument();
  });

  it('"All" tab shows every student, one row each', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'de-only', fullName: 'DE Only Student', activeEnrollment: null, deEnrollment }),
        emptyStudent({ id: 'btw-only', fullName: 'BTW Only Student', activeEnrollment: btwEnrollment, deEnrollment: null }),
        emptyStudent({ id: 'both', fullName: 'Dual Program Student', activeEnrollment: btwEnrollment, deEnrollment }),
      ],
      pagination: { page: 1, limit: 50, total: 3, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^All/ }));

    await waitFor(() => expect(screen.getByText('DE Only Student')).toBeInTheDocument());
    expect(screen.getAllByText('DE Only Student')).toHaveLength(1);
    expect(screen.getAllByText('BTW Only Student')).toHaveLength(1);
    expect(screen.getAllByText('Dual Program Student')).toHaveLength(1);
  });

  it('the "All" tab renders no stat cards, but keeps the 6 BTW-shaped status chips', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'btw-only', fullName: 'BTW Only Student', activeEnrollment: btwEnrollment, deEnrollment: null })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^All/ }));

    await waitFor(() => expect(screen.queryByText('New This Month')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^Needs Attention/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Inactive/ })).toBeInTheDocument();
  });

  it('"Behind-the-Wheel" tab shows only students with a BTW enrollment', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'de-only', fullName: 'DE Only Student', activeEnrollment: null, deEnrollment }),
        emptyStudent({ id: 'btw-only', fullName: 'BTW Only Student', activeEnrollment: btwEnrollment, deEnrollment: null }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^Behind-the-Wheel/ }));

    await waitFor(() => expect(screen.queryByText('DE Only Student')).not.toBeInTheDocument());
    expect(screen.getByText('BTW Only Student')).toBeInTheDocument();
  });

  it('"Driver Education" tab shows only students with a DE enrollment, its own cards, and its own status chips', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'de-only', fullName: 'DE Only Student', activeEnrollment: null, deEnrollment }),
        emptyStudent({ id: 'btw-only', fullName: 'BTW Only Student', activeEnrollment: btwEnrollment, deEnrollment: null }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^Driver Education/ }));

    await waitFor(() => expect(screen.getByText('DE Only Student')).toBeInTheDocument());
    expect(screen.queryByText('BTW Only Student')).not.toBeInTheDocument();

    // BTW's cards and chips are gone (neither "Scheduled" the card label
    // nor the chip exists on the DE tab).
    expect(screen.queryByText('New This Month')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ready to Book/ })).not.toBeInTheDocument();

    // DE's own 4 cards and matching status chips are shown instead - each
    // label appears twice (card + chip), so assert presence via getAllBy.
    expect(screen.getAllByText('In a Class').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unassigned').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Awaiting Cert').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /^In a Class/ })).toBeInTheDocument();
  });

  it('a dual-program student appears in both the BTW and DE tabs, still one row each time', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'both', fullName: 'Dual Program Student', activeEnrollment: btwEnrollment, deEnrollment })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Dual Program Student')).toBeInTheDocument());
    expect(screen.getAllByText('Dual Program Student')).toHaveLength(1);

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^Driver Education/ }));
    await waitFor(() => expect(screen.getAllByText('Dual Program Student')).toHaveLength(1));
  });

  it('the Program column shows "DE·BTW" for a dual-program student, "DE" and "BTW" for single-program students', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'de-only', fullName: 'DE Only Student', activeEnrollment: null, deEnrollment }),
        emptyStudent({ id: 'btw-only', fullName: 'BTW Only Student', activeEnrollment: btwEnrollment, deEnrollment: null }),
        emptyStudent({ id: 'both', fullName: 'Dual Program Student', activeEnrollment: btwEnrollment, deEnrollment }),
      ],
      pagination: { page: 1, limit: 50, total: 3, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^All/ }));
    await waitFor(() => expect(screen.getByText('DE Only Student')).toBeInTheDocument());

    expect(within(screen.getByText('DE Only Student').closest('tr')!).getByText('DE')).toBeInTheDocument();
    expect(within(screen.getByText('BTW Only Student').closest('tr')!).getByText('BTW')).toBeInTheDocument();
    expect(within(screen.getByText('Dual Program Student').closest('tr')!).getByText('DE·BTW')).toBeInTheDocument();
  });

  it('a DE-only student shows DE status and a Class column, not BTW\'s "No Active Enrollment" text or a Progress bar', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'de-only', fullName: 'DE Only Student', activeEnrollment: null, deEnrollment })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('DE Only Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^Driver Education/ }));
    await waitFor(() => expect(screen.getByText('DE Only Student')).toBeInTheDocument());

    const row = screen.getByText('DE Only Student').closest('tr')!;
    expect(within(row).getAllByText('10 hours logged').length).toBeGreaterThan(0);
    expect(within(row).queryByText(/no active enrollment/i)).not.toBeInTheDocument();
    expect(screen.getByText('Class')).toBeInTheDocument(); // column header
  });

  it('a BTW student shows BTW status under "All", not DE status', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'btw-only', fullName: 'BTW Only Student', activeEnrollment: btwEnrollment, deEnrollment: null })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^All/ }));
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    const row = screen.getByText('BTW Only Student').closest('tr')!;
    expect(within(row).getByText(/ready to book/i)).toBeInTheDocument();
  });

  it('per-tab status-filter selection persists independently across a BTW -> DE -> BTW round trip', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'de-only', fullName: 'DE Only Student', activeEnrollment: null, deEnrollment }),
        emptyStudent({ id: 'btw-only', fullName: 'BTW Only Student', activeEnrollment: btwEnrollment, deEnrollment: null }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('BTW Only Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Needs Attention/ }));

    await user.click(screen.getByRole('tab', { name: /^Driver Education/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Unassigned/ })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /^Unassigned/ }));

    await user.click(screen.getByRole('tab', { name: /^Behind-the-Wheel/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Needs Attention/ }).className).toMatch(/bg-status-warning-solid/);
    });

    await user.click(screen.getByRole('tab', { name: /^Driver Education/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Unassigned/ }).className).toMatch(/bg-status-warning-solid/);
    });
  });

  it('clicking a DE card sets the DE status filter and narrows the list', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const unassignedDe = { ...deEnrollment, id: 'de-unassigned', deDeliveryMode: 'classroom' as const, cohortName: null };
    const inClassDe = { ...deEnrollment, id: 'de-in-class', deDeliveryMode: 'classroom' as const, cohortName: 'Fall Class' };
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({ id: 'unassigned', fullName: 'Unassigned Student', activeEnrollment: null, deEnrollment: unassignedDe }),
        emptyStudent({ id: 'in-class', fullName: 'In Class Student', activeEnrollment: null, deEnrollment: inClassDe }),
      ],
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('In Class Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^Driver Education/ }));
    await waitFor(() => expect(screen.getAllByText('Unassigned').length).toBeGreaterThan(0));

    // "Unassigned" renders twice (card label + status chip) - the card is
    // the clickable <div>, found via its cursor-pointer container.
    const unassignedCard = screen.getAllByText('Unassigned')
      .map((el) => el.closest('div.cursor-pointer'))
      .find((el): el is HTMLElement => el !== null);
    await user.click(unassignedCard!);

    await waitFor(() => {
      expect(screen.getByText('Unassigned Student')).toBeInTheDocument();
      expect(screen.queryByText('In Class Student')).not.toBeInTheDocument();
    });
  });

  it('a completed DE minor with no certificate shows under the "Awaiting Cert" card and chip', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const awaitingCertDe = { ...deEnrollment, id: 'de-awaiting', completed: true, awaitingCertificate: true };
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'awaiting', fullName: 'Awaiting Cert Student', activeEnrollment: null, deEnrollment: awaitingCertDe })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Awaiting Cert Student')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^Driver Education/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Awaiting Cert/ }).textContent).toContain('1');
    });

    await user.click(screen.getByRole('button', { name: /^Awaiting Cert/ }));
    await waitFor(() => expect(screen.getByText('Awaiting Cert Student')).toBeInTheDocument());
  });
});

// "Link to the student's record" deep-link (payments-actions, item 4) -
// Payments.tsx navigates here with location.state.openStudentId when a
// payment-history row's "View student record" link is clicked. Reuses
// handleSelectSearchedStudent's own cached-vs-fetch-by-id fallback, so
// this covers both paths rather than assuming the student is always
// already loaded.
describe('Students list - "openStudentId" deep-link opens that student\'s record', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens StudentModal for the deep-linked student (resolved via handleSelectSearchedStudent\'s own cached-or-fetch logic)', async () => {
    // The deep-link effect fires on mount, before the students list query
    // can possibly have resolved yet - handleSelectSearchedStudent's
    // getById fallback is what actually resolves it in this timing, same
    // as it would for a student genuinely not on the currently-loaded
    // page. This is the correct, pre-existing behavior of that shared
    // helper (reused here, not reimplemented) - this test proves the
    // deep-link ends up correct, not that it skips the fetch.
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'deep-link-cached', fullName: 'Cached Student' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
    (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: emptyStudent({ id: 'deep-link-cached', fullName: 'Cached Student' }),
    });

    renderStudentsPage({ openStudentId: 'deep-link-cached' });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Cached Student' })).toBeInTheDocument();
    });
  });

  it('fetches the student by id when not in the loaded list, then opens StudentModal', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'other-student', fullName: 'Other Student' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
    (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: emptyStudent({ id: 'deep-link-uncached', fullName: 'Uncached Student' }),
    });

    renderStudentsPage({ openStudentId: 'deep-link-uncached' });

    await waitFor(() => expect(studentsApi.getById).toHaveBeenCalledWith('deep-link-uncached'));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Uncached Student' })).toBeInTheDocument();
    });
  });
});

describe('Students list - Active / Dropped / Completed / Archived status filter (docs/ARCHITECTURE.md section 67)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [emptyStudent({ id: 'student-1', fullName: 'Solo Student' })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
      statusCounts: { active: 7, dropped: 2, completed: 4, archived: 1 },
    });
  });
  afterEach(() => sessionStorage.clear());

  it('defaults to Active - the first request asks the server for active students only', async () => {
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Solo Student')).toBeInTheDocument());
    expect(studentsApi.getAll).toHaveBeenCalledWith(1, 50, 'active');
    expect(studentsApi.getAll).not.toHaveBeenCalledWith(1, 50, undefined);
  });

  it('shows the four chips with the server counts, in order', async () => {
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Solo Student')).toBeInTheDocument());
    const group = screen.getByRole('group', { name: 'Student status' });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Active7',
      'Dropped2',
      'Completed4',
      'Archived1',
    ]);
  });

  it('picking Dropped re-asks the server with status=dropped, from page 1', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Solo Student')).toBeInTheDocument());
    const group = screen.getByRole('group', { name: 'Student status' });
    await user.click(within(group).getByRole('button', { name: /^Dropped/ }));
    await waitFor(() => expect(studentsApi.getAll).toHaveBeenCalledWith(1, 50, 'dropped'));
  });
});

describe('Students list - a dropped DE-only student reads "Dropped - owes $X" (feat/drop-student-balance-box)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });

  it('shows the Dropped label, not "N hours logged"', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        emptyStudent({
          id: 'student-de',
          fullName: 'Package Student',
          activeEnrollment: null,
          deEnrollment: {
            id: 'de-1', status: 'withdrawn', completed: false, deDeliveryMode: 'online',
            manualCompletedHours: 12, cohortName: null, awaitingCertificate: false,
          },
          paymentSummary: { totalPaid: 0, outstandingBalance: 150, paymentStatus: 'unpaid', creditBalance: 0 },
          closeOut: {
            id: 'co-1', reasonCode: 'moved_away', note: null, closedOnDate: '2026-12-04', closedByName: 'Sam Owner',
            lessonsCancelled: 0, amountWrittenOff: 0, amountKeptOwed: 150, archived: false,
          },
        } as Partial<Student>),
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });
    renderStudentsPage();
    await waitFor(() => expect(screen.getByText('Package Student')).toBeInTheDocument());
    const studentRow = screen.getByText('Package Student').closest('tr') as HTMLElement;
    expect(studentRow).not.toBeNull();
    expect(within(studentRow).getAllByText('Dropped').length).toBeGreaterThan(0);
    expect(screen.queryByText('12 hours logged')).not.toBeInTheDocument();
  });
});


describe('Students - the record header status chip matches the list status chip (docs/ARCHITECTURE.md section 67)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    (lessonsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (dashboardApi.getNoShowAlerts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  });
  afterEach(() => sessionStorage.clear());

  it.each(['dropped', 'completed', 'archived', 'active'] as const)(
    'a %s student: same label and colour in the record header as on the list filter chip',
    async (status) => {
      const s = emptyStudent({ id: 'chip-student', fullName: 'Chip Student', lifecycleStatus: status } as Partial<Student>);
      (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [s],
        pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
        statusCounts: { active: 1, dropped: 1, completed: 1, archived: 1 },
      });
      (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({ data: s });

      renderStudentsPage({ openStudentId: 'chip-student' });
      const headerChip = await screen.findByTestId('lifecycle-status-chip');

      const label = { active: 'Active', dropped: 'Dropped', completed: 'Completed', archived: 'Archived' }[status];
      const toneText = {
        active: 'text-tx-secondary',
        dropped: 'text-status-warning-text',
        completed: 'text-status-success-text',
        archived: 'text-primary',
      }[status];
      expect(headerChip).toHaveTextContent(label);
      expect(headerChip.className).toContain(toneText);

      const listChip = within(screen.getByRole('group', { name: 'Student status' })).getByRole('button', {
        name: new RegExp(`^${label}`),
      });
      // The list chip is selected (solid) only for Active, the default filter;
      // unselected it carries the same text colour as the header chip.
      if (status !== 'active') expect(listChip.className).toContain(toneText);
    }
  );
});
