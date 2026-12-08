import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorMyTodayPage } from './MyToday';
import { lessonsApi } from '@/api';
import type { Lesson } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    lessonsApi: {
      ...actual.lessonsApi,
      getByInstructor: vi.fn(),
      complete: vi.fn(),
      noShow: vi.fn(),
      cancel: vi.fn(),
    },
  };
});

const INSTRUCTOR_ID = 'instructor-self-1';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'instructor', instructorId: INSTRUCTOR_ID, fullName: 'Pat Instructor' } }),
}));

const MOCK_TENANT_NOW = {
  timezone: 'America/Los_Angeles',
  today: '2026-08-17',
  tomorrow: '2026-08-18',
  currentTime: '12:00',
  weekStart: '2026-08-16',
  weekEnd: '2026-08-22',
  monthBoundaries: { start: '2026-08-01', end: '2026-08-31' },
};

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ tenantNow: MOCK_TENANT_NOW }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function lesson(overrides: Partial<Lesson>): Lesson {
  return {
    id: 'lesson-1',
    tenantId: 'tenant-1',
    studentId: 'student-1',
    instructorId: INSTRUCTOR_ID,
    vehicleId: null,
    date: '2026-08-17' as unknown as Date,
    startTime: '09:00',
    endTime: '10:00',
    duration: 60,
    lessonType: 'behind_wheel',
    status: 'scheduled',
    cost: 100,
    completionVerified: false,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  } as Lesson;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <InstructorMyTodayPage />
    </QueryClientProvider>
  );
}

describe('InstructorMyTodayPage', () => {
  it('fetches lessons scoped to the logged-in instructor\'s own id, not the whole tenant', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderPage();

    await waitFor(() => {
      expect(lessonsApi.getByInstructor).toHaveBeenCalledWith(INSTRUCTOR_ID);
    });
  });

  it('shows today\'s scheduled lesson via the shared TodaysScheduleWidget, using lesson.studentName', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [lesson({ id: 'today-lesson', startTime: '14:00', endTime: '15:00', studentName: 'Jamie Learner' })],
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Jamie Learner')).toBeInTheDocument();
    });
  });

  // The whole point of this fix: a lesson whose student is NOT on this
  // instructor's current roster (reassigned, completed, covering another
  // instructor's lesson) must still show the real name, not "Unknown
  // Student" - because the name now comes from the lesson row itself
  // (server-joined), never from a separate roster fetch.
  it('shows the real student name for a lesson outside the instructor\'s roster, not "Unknown Student"', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [lesson({ id: 'covering-lesson', startTime: '14:00', endTime: '15:00', studentId: 'not-on-roster', studentName: 'Covering Case Student' })],
    });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Covering Case Student')).toBeInTheDocument();
      expect(screen.queryByText('Unknown Student')).not.toBeInTheDocument();
    });
  });

  // fix/permissions-pr-b (docs/ARCHITECTURE.md §71): an instructor's cancel
  // asks why, and can't be sent without a reason.
  describe('Cancel asks why (required reason)', () => {
    const nowLesson = () =>
      lesson({ id: 'now-lesson', startTime: '11:00', endTime: '13:00', studentName: 'Jamie Learner' });

    it('Cancel opens the reason dialog (no browser confirm); "Cancel lesson" stays disabled until a reason is chosen', async () => {
      const confirmSpy = vi.spyOn(window, 'confirm');
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /cancel lesson/i }));

      expect(screen.getByRole('heading', { name: 'Cancel lesson' })).toBeInTheDocument();
      expect(screen.getByText('Why is this lesson cancelled?')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /student asked to cancel/i })).not.toBeChecked();
      expect(screen.getByRole('radio', { name: /instructor \/ school cancelled/i })).not.toBeChecked();
      const submit = screen.getAllByRole('button', { name: /^cancel lesson$/i }).find((b) => b.getAttribute('type') === 'submit')!;
      expect(submit).toBeDisabled();
      fireEvent.click(submit);
      expect(lessonsApi.cancel).not.toHaveBeenCalled();
      expect(confirmSpy).not.toHaveBeenCalled();
      confirmSpy.mockRestore();
    });

    it.each([
      [/instructor \/ school cancelled/i, 'instructor_or_school'],
      [/student asked to cancel/i, 'student_requested'],
    ])('choosing %s sends that reason with the cancel, then closes the dialog', async (label, code) => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });
      (lessonsApi.cancel as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'now-lesson', status: 'cancelled' } });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /cancel lesson/i }));
      fireEvent.click(screen.getByRole('radio', { name: label }));
      const submit = screen.getAllByRole('button', { name: /^cancel lesson$/i }).find((b) => b.getAttribute('type') === 'submit')!;
      fireEvent.click(submit);

      await waitFor(() => expect(lessonsApi.cancel).toHaveBeenCalledWith('now-lesson', false, code));
      await waitFor(() => expect(screen.queryByText('Why is this lesson cancelled?')).not.toBeInTheDocument());
    });

    it('a server refusal is shown in the dialog, which stays open', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });
      (lessonsApi.cancel as ReturnType<typeof vi.fn>).mockRejectedValue({ response: { data: { error: 'Lesson has already been reviewed' } } });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /cancel lesson/i }));
      fireEvent.click(screen.getByRole('radio', { name: /student asked to cancel/i }));
      fireEvent.click(screen.getAllByRole('button', { name: /^cancel lesson$/i }).find((b) => b.getAttribute('type') === 'submit')!);

      expect(await screen.findByRole('alert')).toHaveTextContent('Lesson has already been reviewed');
      expect(screen.getByText('Why is this lesson cancelled?')).toBeInTheDocument();
    });

    it('"Keep lesson" closes the dialog without cancelling', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /cancel lesson/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Keep lesson' }));

      expect(screen.queryByText('Why is this lesson cancelled?')).not.toBeInTheDocument();
      expect(lessonsApi.cancel).not.toHaveBeenCalled();
    });
  });

  it('renders the week-ahead strip with a Today chip', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Today')).toBeInTheDocument();
    });
  });
});
