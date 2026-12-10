import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorMyStudentsPage } from './MyStudents';
import { studentsApi, feeFlagsApi } from '@/api';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import type { InstructorStudent } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    studentsApi: {
      ...actual.studentsApi,
      getMyStudentsAsInstructor: vi.fn(),
    },
    feeFlagsApi: {
      ...actual.feeFlagsApi,
      getForInstructor: vi.fn(),
      paidToMe: vi.fn(),
    },
  };
});

const INSTRUCTOR_ID = 'instructor-self-1';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'instructor', instructorId: INSTRUCTOR_ID } }),
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ tenantNow: { today: '2026-12-09', currentTime: '10:00', timezone: 'America/Los_Angeles' } }),
}));

afterEach(cleanup);

function student(overrides: Partial<InstructorStudent>): InstructorStudent {
  return {
    id: 'student-1',
    fullName: 'Test Student',
    phone: null,
    pickupAddress: null,
    permitStatus: 'none',
    permitExpiration: null,
    isMinor: false,
    primaryGuardian: null,
    progress: null,
    lastLessonNote: null,
    activeEnrollment: null,
    ...overrides,
  } as InstructorStudent;
}

function flag(overrides: Partial<FeeFlagForInstructor>): FeeFlagForInstructor {
  return {
    id: 'flag-1',
    studentId: 's1',
    studentName: 'Amy Driver',
    studentPhone: null,
    lessonId: 'lesson-1',
    lessonDate: '2026-12-03',
    reason: 'Late cancellation',
    amount: 50,
    status: 'outstanding',
    waivedOn: null,
    paidOn: null,
    paidMethod: null,
    ...overrides,
  };
}

const mockStudents = (data: InstructorStudent[]) =>
  (studentsApi.getMyStudentsAsInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data });
const mockFlags = (data: FeeFlagForInstructor[]) =>
  (feeFlagsApi.getForInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data });

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <InstructorMyStudentsPage />
    </QueryClientProvider>
  );
}

describe('InstructorMyStudentsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFlags([]);
  });

  it('fetches the Active tab by default, scoped to this instructor, no history flag', async () => {
    mockStudents([student({ id: 's1', fullName: 'Active Student' })]);

    renderPage();

    await waitFor(() => {
      expect(studentsApi.getMyStudentsAsInstructor).toHaveBeenCalledWith(INSTRUCTOR_ID, { includeHistory: false });
      expect(screen.getByText('Active Student')).toBeInTheDocument();
    });
  });

  it('switching to the History tab refetches with includeHistory: true', async () => {
    mockStudents([]);

    renderPage();

    await waitFor(() => {
      expect(studentsApi.getMyStudentsAsInstructor).toHaveBeenCalledWith(INSTRUCTOR_ID, { includeHistory: false });
    });

    fireEvent.click(screen.getByRole('tab', { name: /history/i }));

    await waitFor(() => {
      expect(studentsApi.getMyStudentsAsInstructor).toHaveBeenCalledWith(INSTRUCTOR_ID, { includeHistory: true });
    });
  });

  it('shows phone, pickup, permit, guardian and the last lesson note, and never email, date of birth, office notes or money (§72)', async () => {
    mockStudents([
      student({
        id: 's1',
        fullName: 'Amy Driver',
        phone: '5551234567',
        pickupAddress: { line1: '12 Home St', line2: null, city: 'Springfield', state: 'CA', zipCode: '90001' },
        permitStatus: 'valid',
        permitExpiration: '2027-06-01',
        isMinor: true,
        primaryGuardian: { firstName: 'Gina', lastName: 'Driver', phone: '5559876543' },
        lastLessonNote: { date: '2026-12-01', note: 'Work on left turns' },
        // A regression that leaked hidden fields must still render nothing.
        ...({
          email: 'amy@example.com',
          dateOfBirth: '2010-01-01',
          notes: 'Office only: payment plan',
          paymentSummary: { totalPaid: 500, outstandingBalance: 100, paymentStatus: 'partial' },
        } as object),
      }),
    ]);

    renderPage();
    await waitFor(() => expect(screen.getByText('Amy Driver')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /amy driver/i }));

    expect(screen.getByText('Minor')).toBeInTheDocument();
    expect(screen.getByText(/Pickup: 12 Home St/)).toBeInTheDocument();
    expect(screen.getByText(/Permit valid until/)).toBeInTheDocument();
    expect(screen.getByText(/Guardian: Gina Driver/)).toBeInTheDocument();
    expect(screen.getByText(/Work on left turns/)).toBeInTheDocument();

    expect(screen.queryByText(/amy@example.com/)).not.toBeInTheDocument();
    expect(screen.queryByText(/2010/)).not.toBeInTheDocument();
    expect(screen.queryByText(/payment plan/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it('shows "Owes you $50 - late cancel, Dec 3" for an outstanding fee, with Paid to me (§72)', async () => {
    mockStudents([student({ id: 's1', fullName: 'Amy Driver' })]);
    mockFlags([flag({})]);

    renderPage();

    await waitFor(() => expect(screen.getByText('Owes you $50 - late cancel, Dec 3')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /amy driver/i }));

    // The expanded row's own button (the "Owed to you" list has one too).
    const row = screen.getByText('Owes you $50 - late cancel, Dec 3', { selector: 'span' }).parentElement!;
    fireEvent.click(within(row).getByRole('button', { name: 'Paid to me' }));
    expect(screen.getByRole('heading', { name: 'Paid to me' })).toBeInTheDocument();
    expect(screen.getByText(/can't undo this yourself/)).toBeInTheDocument();
    // Method is required before it can be saved.
    expect(screen.getByRole('button', { name: 'Mark paid to me' })).toBeDisabled();

    (feeFlagsApi.paidToMe as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'flag-1', status: 'paid_to_instructor' } });
    fireEvent.click(screen.getByLabelText('Zelle'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark paid to me' }));

    await waitFor(() =>
      expect(feeFlagsApi.paidToMe).toHaveBeenCalledWith('flag-1', { method: 'zelle', paidOn: '2026-12-09' })
    );
  });

  it('fee history: Paid to you, Waived with only the date, Cleared (assumed paid)', async () => {
    mockStudents([student({ id: 's1', fullName: 'Amy Driver' })]);
    mockFlags([
      flag({ id: 'f-paid', status: 'paid_to_instructor', paidOn: '2026-12-05', paidMethod: 'venmo' }),
      flag({ id: 'f-waived', status: 'waived', waivedOn: '2026-12-04', reason: 'No-show' }),
      flag({ id: 'f-cleared', status: 'cleared' }),
    ]);

    renderPage();
    // (The name also appears in the "Owed to you" list - wait on the roster row.)
    await waitFor(() => expect(screen.getByRole('button', { name: /amy driver/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /amy driver/i }));

    const history = screen.getByText('Fee history').parentElement!;
    expect(within(history).getByText('Paid to you')).toBeInTheDocument();
    expect(within(history).getByText(/Dec 5 \(Venmo\)/)).toBeInTheDocument();
    expect(within(history).getByText('Waived')).toBeInTheDocument();
    expect(within(history).getByText('Cleared (assumed paid)')).toBeInTheDocument();
    // Nothing outstanding, so no Paid to me and no owes-you line.
    expect(screen.queryByRole('button', { name: 'Paid to me' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Owes you/)).not.toBeInTheDocument();
  });

  describe('"Owed to you" (§72): every fee owed to this instructor, on the roster or not', () => {
    const owedToYou = () => screen.getByRole('region', { name: 'Owed to you' });

    it('lists a fee from a student NOT on the roster - name, date, type, amount, status, phone while outstanding - and Paid to me saves it', async () => {
      mockStudents([]); // Diego isn't assigned to this instructor
      mockFlags([
        flag({ id: 'f-diego', studentId: 'diego', studentName: 'Diego Fuentes', studentPhone: '5550100', lessonDate: '2026-11-30', reason: 'No-show' }),
      ]);
      (feeFlagsApi.paidToMe as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'f-diego', status: 'paid_to_instructor' } });

      renderPage();
      await waitFor(() => expect(owedToYou()).toBeInTheDocument());
      const section = owedToYou();
      expect(within(section).getByText(/Diego Fuentes/)).toBeInTheDocument();
      expect(within(section).getByText('$50')).toBeInTheDocument();
      expect(within(section).getByText(/No-show, Nov 30/)).toBeInTheDocument();
      expect(within(section).getByText('Outstanding')).toBeInTheDocument();
      expect(within(section).getByRole('link', { name: /555/ })).toHaveAttribute('href', 'tel:5550100');
      // Nothing else about the student, and no way into their record.
      expect(within(section).queryByRole('button', { name: /diego/i })).not.toBeInTheDocument();
      expect(within(section).queryByRole('link', { name: /diego/i })).not.toBeInTheDocument();

      fireEvent.click(within(section).getByRole('button', { name: 'Paid to me' }));
      fireEvent.click(screen.getByLabelText('Cash'));
      fireEvent.click(screen.getByRole('button', { name: 'Mark paid to me' }));
      await waitFor(() => expect(feeFlagsApi.paidToMe).toHaveBeenCalledWith('f-diego', { method: 'cash', paidOn: '2026-12-09' }));
    });

    it('a settled fee shows its status and no phone or Paid to me; outstanding fees come first', async () => {
      mockStudents([]);
      mockFlags([
        flag({ id: 'f-paid', studentName: 'Diego Fuentes', studentPhone: null, status: 'paid_to_instructor', paidOn: '2026-12-05', paidMethod: 'zelle' }),
        flag({ id: 'f-out', studentName: 'Mia Torres', studentPhone: '5550101', lessonDate: '2026-12-01' }),
      ]);

      renderPage();
      await waitFor(() => expect(owedToYou()).toBeInTheDocument());
      const items = within(owedToYou()).getAllByRole('listitem');
      expect(items).toHaveLength(2);
      expect(items[0]).toHaveTextContent('Mia Torres');
      expect(within(items[0]).getByRole('button', { name: 'Paid to me' })).toBeInTheDocument();
      expect(items[1]).toHaveTextContent('Diego Fuentes');
      expect(items[1]).toHaveTextContent('Paid to you Dec 5 (Zelle)');
      expect(within(items[1]).queryByRole('button')).not.toBeInTheDocument();
      expect(within(items[1]).queryByRole('link')).not.toBeInTheDocument();
    });

    it('is not shown when nothing is owed to the instructor', async () => {
      mockStudents([student({ id: 's1', fullName: 'Amy Driver' })]);
      renderPage();
      await waitFor(() => expect(screen.getByText('Amy Driver')).toBeInTheDocument());
      expect(screen.queryByRole('region', { name: 'Owed to you' })).not.toBeInTheDocument();
    });
  });

  it('shows an empty state when there are no active students', async () => {
    mockStudents([]);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/no active students/i)).toBeInTheDocument();
    });
  });
});
