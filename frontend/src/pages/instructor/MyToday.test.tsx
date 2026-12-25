import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorMyTodayPage } from './MyToday';
import { lessonsApi, feeFlagsApi } from '@/api';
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
      getLastCompletedNoteByStudent: vi.fn().mockResolvedValue({ data: null }),
      updateInstructorNote: vi.fn(),
    },
    feeFlagsApi: {
      ...actual.feeFlagsApi,
      getForInstructor: vi.fn().mockResolvedValue({ data: [] }),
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

  // feat/roles-model (docs/ARCHITECTURE.md §72): Complete takes an
  // optional after-lesson note.
  describe('Complete asks for an optional after-lesson note', () => {
    const nowLesson = () =>
      lesson({ id: 'now-lesson', startTime: '11:00', endTime: '13:00', studentName: 'Jamie Learner' });

    it('Complete opens the note dialog (no browser confirm); with no note it sends an explicit null', async () => {
      const confirmSpy = vi.spyOn(window, 'confirm');
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });
      (lessonsApi.complete as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'now-lesson', status: 'completed' } });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /mark lesson as completed/i }));

      expect(screen.getByRole('heading', { name: 'Complete lesson' })).toBeInTheDocument();
      expect(screen.getByLabelText(/after-lesson note/i)).toHaveValue('');
      fireEvent.click(screen.getByRole('button', { name: 'Mark completed' }));

      await waitFor(() => expect(lessonsApi.complete).toHaveBeenCalledWith('now-lesson', false, null));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Complete lesson' })).not.toBeInTheDocument());
      expect(confirmSpy).not.toHaveBeenCalled();
      confirmSpy.mockRestore();
    });

    it('a typed note is sent with the complete (trimmed)', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });
      (lessonsApi.complete as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'now-lesson', status: 'completed' } });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /mark lesson as completed/i }));
      fireEvent.change(screen.getByLabelText(/after-lesson note/i), { target: { value: '  Good mirror checks  ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Mark completed' }));

      await waitFor(() => expect(lessonsApi.complete).toHaveBeenCalledWith('now-lesson', false, 'Good mirror checks'));
    });

    // docs/ARCHITECTURE.md §93: the note reaches the next lesson's calendar event.
    it('the note box says who sees it', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /mark lesson as completed/i }));

      expect(screen.getByLabelText(/after-lesson note/i)).toHaveAccessibleDescription(
        expect.stringContaining("The office and the student's next instructor see this.")
      );
    });

    it('"Not yet" closes the dialog without completing', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: /mark lesson as completed/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Not yet' }));

      expect(screen.queryByRole('heading', { name: 'Complete lesson' })).not.toBeInTheDocument();
      expect(lessonsApi.complete).not.toHaveBeenCalled();
    });
  });

  it('shows "Owes you" only on that student\'s next lesson card, not on their later ones (§72)', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        lesson({ id: 'next', startTime: '14:00', endTime: '15:00', studentId: 'student-1', studentName: 'Jamie Learner' }),
        lesson({ id: 'later', startTime: '16:00', endTime: '17:00', studentId: 'student-1', studentName: 'Jamie Learner' }),
      ],
    });
    (feeFlagsApi.getForInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: 'f1', studentId: 'student-1', studentName: 'Jamie Learner', lessonId: 'old', lessonDate: '2026-08-03', reason: 'Late cancellation', amount: 50, status: 'outstanding', waivedOn: null, paidOn: null, paidMethod: null },
      ],
    });

    renderPage();

    expect(await screen.findByText('Owes you $50 - late cancel, Aug 3')).toBeInTheDocument();
    expect(screen.getAllByText(/Owes you/)).toHaveLength(1);
    expect(feeFlagsApi.getForInstructor).toHaveBeenCalledWith(INSTRUCTOR_ID);
  });

  it('a completed lesson\'s detail lets the instructor edit their note while it is still editable, and not after', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        lesson({ id: 'done', startTime: '08:00', endTime: '09:00', status: 'completed', studentName: 'Jamie Learner', instructorNote: 'Old note', instructorNoteEditable: true }),
      ],
    });
    (lessonsApi.updateInstructorNote as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'done', instructorNote: 'New note' } });

    renderPage();
    fireEvent.click(await screen.findByTitle('View details'));

    expect(screen.getByText('Old note')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }));
    // docs/ARCHITECTURE.md §93: the note reaches the next lesson's calendar event.
    expect(screen.getByLabelText('After-lesson note')).toHaveAccessibleDescription(
      "The office and the student's next instructor see this."
    );
    fireEvent.change(screen.getByLabelText('After-lesson note'), { target: { value: 'New note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));

    await waitFor(() => expect(lessonsApi.updateInstructorNote).toHaveBeenCalledWith('done', 'New note'));
    cleanup();

    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        lesson({ id: 'done', startTime: '08:00', endTime: '09:00', status: 'completed', studentName: 'Jamie Learner', instructorNote: 'Old note', instructorNoteEditable: false }),
      ],
    });
    renderPage();
    fireEvent.click(await screen.findByTitle('View details'));
    expect(screen.getByText('Old note')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit note' })).not.toBeInTheDocument();
  });

  it('lists earlier completed lessons whose note is still editable under "Recently completed", and opens them to add a note', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        lesson({ id: 'two-days-ago', date: '2026-08-15' as unknown as Date, status: 'completed', studentName: 'Recent Student', instructorNote: null, instructorNoteEditable: true }),
        lesson({ id: 'too-old', date: '2026-08-01' as unknown as Date, status: 'completed', studentName: 'Old Student', instructorNote: null, instructorNoteEditable: false }),
      ],
    });

    renderPage();

    expect(await screen.findByText('Recently completed')).toBeInTheDocument();
    expect(screen.getByText('Recent Student')).toBeInTheDocument();
    expect(screen.queryByText('Old Student')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(screen.getByText('No note.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Add note' }).length).toBeGreaterThan(1);
  });

  it('a no-show has no "Correct" here: whether its fee stays is for the office (§107)', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        lesson({ id: 'missed', status: 'no_show', studentName: 'Missed Lesson' }),
        lesson({ id: 'done', studentId: 'student-2', status: 'completed', studentName: 'Done Lesson' }),
      ],
    });
    renderPage();
    expect(await screen.findByText('Done Lesson')).toBeInTheDocument();
    expect(screen.queryByText('Missed Lesson')).not.toBeInTheDocument();
    expect(screen.getAllByText('Correct')).toHaveLength(1);
  });

  it('renders the week-ahead strip with a Today chip', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Today')).toBeInTheDocument();
    });
  });
});
