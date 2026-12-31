import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorMyTodayPage } from './MyToday';
import { lessonsApi, feeFlagsApi, studentsApi } from '@/api';
import type { InstructorStudent, Lesson } from '@/types';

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
    studentsApi: {
      ...actual.studentsApi,
      getMyStudentsAsInstructor: vi.fn().mockResolvedValue({ data: [] }),
    },
    feeFlagsApi: {
      ...actual.feeFlagsApi,
      getForInstructor: vi.fn().mockResolvedValue({ data: [] }),
      getToCollect: vi.fn().mockResolvedValue({ data: [] }),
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

  it('shows today\'s scheduled lesson using lesson.studentName', async () => {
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
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel lesson' }));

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
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel lesson' }));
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
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel lesson' }));
      fireEvent.click(screen.getByRole('radio', { name: /student asked to cancel/i }));
      fireEvent.click(screen.getAllByRole('button', { name: /^cancel lesson$/i }).find((b) => b.getAttribute('type') === 'submit')!);

      expect(await screen.findByRole('alert')).toHaveTextContent('Lesson has already been reviewed');
      expect(screen.getByText('Why is this lesson cancelled?')).toBeInTheDocument();
    });

    it('"Keep lesson" closes the dialog without cancelling', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel lesson' }));
      fireEvent.click(screen.getByRole('button', { name: 'Keep lesson' }));

      expect(screen.queryByText('Why is this lesson cancelled?')).not.toBeInTheDocument();
      expect(lessonsApi.cancel).not.toHaveBeenCalled();
    });
  });

  // feat/roles-model (docs/ARCHITECTURE.md §72): Complete takes an
  // optional after-lesson note.
  const finish = () => screen.getAllByRole('button', { name: 'Finish lesson' }).find((b) => b.getAttribute('type') === 'submit')!;
  describe('Finish lesson asks for an optional after-lesson note', () => {
    const nowLesson = () =>
      lesson({ id: 'now-lesson', startTime: '11:00', endTime: '13:00', studentName: 'Jamie Learner' });

    it('it opens the note window (no browser confirm); with no note it sends an explicit null', async () => {
      const confirmSpy = vi.spyOn(window, 'confirm');
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });
      (lessonsApi.complete as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'now-lesson', status: 'completed' } });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Finish lesson' }));

      expect(screen.getByRole('heading', { name: 'Finish lesson' })).toBeInTheDocument();
      expect(screen.getByLabelText(/note for next time/i)).toHaveValue('');
      fireEvent.click(finish());

      await waitFor(() => expect(lessonsApi.complete).toHaveBeenCalledWith('now-lesson', false, null));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Finish lesson' })).not.toBeInTheDocument());
      expect(confirmSpy).not.toHaveBeenCalled();
      confirmSpy.mockRestore();
    });

    it('a typed note is sent with the complete (trimmed)', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });
      (lessonsApi.complete as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'now-lesson', status: 'completed' } });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Finish lesson' }));
      fireEvent.change(screen.getByLabelText(/note for next time/i), { target: { value: '  Good mirror checks  ' } });
      fireEvent.click(finish());

      await waitFor(() => expect(lessonsApi.complete).toHaveBeenCalledWith('now-lesson', false, 'Good mirror checks'));
    });

    // docs/ARCHITECTURE.md §93: the note reaches the next lesson's calendar event.
    it('the note box says who sees it', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Finish lesson' }));

      expect(screen.getByLabelText(/note for next time/i)).toHaveAccessibleDescription(
        expect.stringContaining("The office and the student's next instructor see this.")
      );
    });

    it('X closes the window without completing', async () => {
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [nowLesson()] });

      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Finish lesson' }));
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      expect(screen.queryByRole('heading', { name: 'Finish lesson' })).not.toBeInTheDocument();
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

    expect((await screen.findByText('Owes you $50')).parentElement).toHaveTextContent(/^Owes you \$50Late cancel, Aug 3$/);
    expect(screen.getAllByText(/Owes you/)).toHaveLength(1);
    expect(feeFlagsApi.getForInstructor).toHaveBeenCalledWith(INSTRUCTOR_ID);
  });

  it('a note can be edited while the server says so, and not after', async () => {
    const done = (instructorNoteEditable: boolean) =>
      (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [lesson({ id: 'done', startTime: '08:00', endTime: '09:00', status: 'completed', studentName: 'Jamie Learner', instructorNote: 'Old note', instructorNoteEditable })],
      });
    done(true);
    (lessonsApi.updateInstructorNote as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'done', instructorNote: 'New note' } });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note, Jamie Learner' }));

    const box = screen.getByLabelText('Note for next time');
    expect(box).toHaveValue('Old note');
    // docs/ARCHITECTURE.md §93: the note reaches the next lesson's calendar event.
    expect(box).toHaveAccessibleDescription("The office and the student's next instructor see this.");
    fireEvent.change(box, { target: { value: 'New note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));

    await waitFor(() => expect(lessonsApi.updateInstructorNote).toHaveBeenCalledWith('done', 'New note'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    cleanup();

    done(false);
    renderPage();
    expect(await screen.findByText('Old note')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /note, Jamie/ })).not.toBeInTheDocument();
  });

  it('an emptied note is sent as null; one that fails to save stays in the window', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [lesson({ id: 'done', startTime: '08:00', endTime: '09:00', status: 'completed', studentName: 'Jamie Learner', instructorNote: 'Old note', instructorNoteEditable: true })],
    });
    (lessonsApi.updateInstructorNote as ReturnType<typeof vi.fn>).mockRejectedValue({ response: { data: { error: 'The 7 days are over.' } } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note, Jamie Learner' }));
    fireEvent.change(screen.getByLabelText('Note for next time'), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The 7 days are over.');
    expect(lessonsApi.updateInstructorNote).toHaveBeenCalledWith('done', null);
    expect(screen.getByLabelText('Note for next time')).toHaveValue('  ');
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

    fireEvent.click(screen.getByRole('button', { name: 'Add note, Recent Student' }));
    expect(screen.getByRole('heading', { name: 'Add note' })).toBeInTheDocument();
    expect(screen.getByLabelText('Note for next time')).toHaveValue('');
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
    fireEvent.click(screen.getByRole('button', { name: /^More for/ }));
    expect(screen.getAllByRole('menuitem', { name: /^Correct/ }).map((item) => item.textContent)).toEqual(["Correct: didn't show up", 'Correct: cancelled']);
  });

  const answer = (...data: Lesson[]) => (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockResolvedValue({ data });
  const region = async (name: string) => within(await screen.findByRole('region', { name }));
  const menu = (opener: HTMLElement) => {
    fireEvent.click(opener);
    return screen.getAllByRole('menuitem');
  };

  it('the week from Sunday to Saturday, with the lessons of each day; cancelled and no-show ones don\'t count', async () => {
    const on = (date: string, more: Partial<Lesson> = {}) => lesson({ id: `${date}-${more.status}`, date: date as unknown as Date, ...more });
    answer(on('2026-08-16', { status: 'completed' }), on('2026-08-17'), on('2026-08-17', { status: 'cancelled' }), on('2026-08-18', { status: 'no_show' }), on('2026-08-22'), on('2026-08-23'));
    renderPage();
    const days = (await screen.findByRole('group', { name: 'Days' })).querySelectorAll('button');
    expect([...days].map((d) => d.textContent)).toEqual(['Sun161', 'Mon171', 'Tue18–', 'Wed19–', 'Thu20–', 'Fri21–', 'Sat221']);
    expect(screen.getByRole('button', { name: 'Today, Monday, August 17, 1 lesson' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Tuesday, August 18, no lessons' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Aug 18');
    expect(screen.getByText('No lessons on Tuesday, August 18.')).toBeInTheDocument();
    // Next week too: tomorrow can be in it.
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(screen.getByRole('button', { name: 'Sunday, August 23, 1 lesson' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'This week' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Today');
  });

  it('the next lesson: when, who, where, the ring, the lesson of how many, and the last note', async () => {
    (studentsApi.getMyStudentsAsInstructor as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: [{
        id: 'student-1',
        activeEnrollment: { id: 'e-1', programType: 'driver_training', status: 'active' },
        enrollments: [],
        progress: { track: 'hours', hoursCompleted: 2, hoursRequired: 6, lessonsCompleted: 1, lessonsToDo: 2, percentComplete: 33 },
        lastLessonNote: { date: '2026-08-03', note: 'Good mirror checks.' },
      }] as unknown as InstructorStudent[],
    });
    answer(
      lesson({ id: 'first', enrollmentId: 'e-1', lessonNumber: 2, startTime: '19:00', endTime: '21:00', studentName: 'Mia Example', pickupAddress: '1 Pickup Road' }),
      lesson({ id: 'second', studentId: 's-2', startTime: '21:15', endTime: '22:15', studentName: 'Olivia Example', pickupAddress: '2 Pickup Road' })
    );
    renderPage();
    const card = await region('Next lesson');
    expect(card.getByText('Next, 7:00 to 9:00 PM')).toBeInTheDocument();
    expect(card.getByRole('heading', { name: 'Mia Example' })).toBeInTheDocument();
    expect(await card.findByRole('img', { name: '2 of 6 driving hours' })).toBeInTheDocument();
    expect(card.getByText('Lesson 2 of 3')).toBeInTheDocument();
    expect(card.getByText(/Good mirror checks/)).toHaveTextContent('Last time, Aug 3: Good mirror checks.');
    expect(card.getByRole('link', { name: 'Directions to 1 Pickup Road' })).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=1%20Pickup%20Road');
    // Not begun: nothing to finish yet, as before.
    expect(screen.queryByRole('button', { name: 'Finish lesson' })).not.toBeInTheDocument();
    const later = await region('Later today');
    expect(later.getByRole('heading')).toHaveTextContent('Later today 1');
    expect(menu(later.getByRole('button', { name: /^More for Olivia/ })).map((i) => i.textContent)).toEqual(['Lesson details', 'Directions']);
  });

  it('a student who isn\'t on the roster: the lesson without a ring and without notes', async () => {
    answer(lesson({ id: 'cover', startTime: '14:00', endTime: '15:00', lessonNumber: 4, studentName: 'Casey Covered' }));
    renderPage();
    const card = await region('Next lesson');
    expect(card.queryByRole('img')).not.toBeInTheDocument();
    expect(card.getByText('Lesson 4')).toBeInTheDocument();
    expect(card.getByText('No pickup address')).toBeInTheDocument();
    expect(card.queryByRole('link')).not.toBeInTheDocument();
  });

  it('during the lesson: "Now, until", and what comes next is under Later today', async () => {
    answer(lesson({ id: 'now', startTime: '11:00', endTime: '13:00', studentName: 'Mia Example' }), lesson({ id: 'then', studentId: 's-2', startTime: '14:00', endTime: '15:00', studentName: 'Olivia Example' }));
    renderPage();
    const card = await region('Now');
    expect(card.getByText('Now, until 1:00 PM')).toBeInTheDocument();
    expect(card.getAllByRole('button').map((b) => b.textContent)).toEqual(['Details', 'Finish lesson', "Didn't show up", 'Cancel lesson']);
    expect((await region('Later today')).getByText('Olivia Example')).toBeInTheDocument();
  });

  it("Didn't show up asks first, sends what it sent before, and stays open when it fails", async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    answer(lesson({ id: 'now', startTime: '11:00', endTime: '13:00', studentName: 'Mia Example' }));
    const noShow = lessonsApi.noShow as ReturnType<typeof vi.fn>;
    noShow.mockRejectedValueOnce({ response: { data: { error: 'Already marked' } } }).mockResolvedValueOnce({ data: {} });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: "Didn't show up" }));
    expect(noShow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Mark as no-show' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Already marked');
    fireEvent.click(screen.getByRole('button', { name: 'Mark as no-show' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(noShow.mock.calls).toEqual([['now', false], ['now', false]]);
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('To mark: the oldest first, also of earlier days, and each of the three ways', async () => {
    answer(
      lesson({ id: 'today', startTime: '09:00', endTime: '10:00', studentName: 'Ava Example' }),
      lesson({ id: 'old', date: '2026-08-14' as unknown as Date, startTime: '15:00', endTime: '16:00', studentName: 'Jordan Example' })
    );
    (lessonsApi.complete as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    renderPage();
    const list = await region('To mark');
    expect(list.getAllByRole('listitem').map((row) => row.querySelector('div p:nth-child(2)')!.textContent)).toEqual(['Aug 14, ended 4:00 PM', 'Ended 10:00 AM']);
    const items = menu(list.getByRole('button', { name: /Jordan Example/ }));
    expect(items.map((i) => i.textContent)).toEqual(['Finish lesson', "Didn't show up", 'Cancel lesson', 'Lesson details']);
    fireEvent.click(items[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Finish lesson' }));
    await waitFor(() => expect(lessonsApi.complete).toHaveBeenCalledWith('old', false, null));
  });

  it('a completed lesson of today is corrected with allowCorrection, as before', async () => {
    answer(lesson({ id: 'done', status: 'completed', studentName: 'Done Example' }));
    (lessonsApi.noShow as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    (lessonsApi.cancel as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    renderPage();
    fireEvent.click(menu(await screen.findByRole('button', { name: /^More for Done/ }))[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Mark as no-show' }));
    await waitFor(() => expect(lessonsApi.noShow).toHaveBeenCalledWith('done', true));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(menu(screen.getByRole('button', { name: /^More for Done/ }))[2]);
    fireEvent.click(screen.getByRole('radio', { name: /student asked to cancel/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel lesson' }));
    await waitFor(() => expect(lessonsApi.cancel).toHaveBeenCalledWith('done', true, 'student_requested'));
  });

  describe('Call', () => {
    const guardian = { firstName: 'Rosa', lastName: 'Example', phone: '(555) 603-2222' };
    const card = async (contact: Lesson['contact']) => {
      answer(lesson({ id: 'n', startTime: '14:00', endTime: '15:00', studentName: 'Mia Example', contact }));
      renderPage();
      return region('Next lesson');
    };

    it('an adult: their number, directly', async () => {
      expect((await card({ studentPhone: '(555) 603-1111', guardian: null })).getByRole('link', { name: 'Call Mia' })).toHaveAttribute('href', 'tel:5556031111');
    });
    it('under 18: a small menu, the student or the guardian', async () => {
      const items = menu((await card({ studentPhone: '(555) 603-1111', guardian })).getByRole('button', { name: 'Call, Mia or Rosa Example' }));
      expect(items.map((i) => [i.textContent, i.getAttribute('href')])).toEqual([
        ['MiaStudent, (555) 603-1111', 'tel:5556031111'],
        ['Rosa ExampleGuardian, (555) 603-2222', 'tel:5556032222'],
      ]);
    });
    it.each([
      ['only the guardian has a number', { studentPhone: null, guardian }, ['Call Rosa Example']],
      ['only the student has one', { studentPhone: '5556031111', guardian: { ...guardian, phone: null } }, ['Call Mia']],
      ['nobody has one', { studentPhone: null, guardian: null }, []],
      ['the server sends none', null, []],
    ] as [string, Lesson['contact'], string[]][])('%s: a missing number is not offered', async (_what, contact, words) => {
      const shown = await card(contact);
      expect(shown.queryAllByRole('link').map((l) => l.textContent)).toEqual(words);
      expect(shown.queryByRole('button', { name: /call/i })).not.toBeInTheDocument();
    });
  });

  describe('nothing left', () => {
    const tomorrow = lesson({ id: 't', date: '2026-08-18' as unknown as Date, studentId: 's-9', studentName: 'Next Example' });
    it.each([
      ['no lessons at all', [], ['No lessons today.']],
      ['none today, one tomorrow', [tomorrow], ['No lessons today.', 'Your next lesson is Tuesday, August 18 at 9:00 AM, with Next Example.']],
      ['all done', [lesson({ status: 'completed' })], ['All done for today.']],
      ['over, but not marked', [lesson({ startTime: '08:00', endTime: '09:00' })], ['No more lessons today.']],
    ] as [string, Lesson[], string[]][])('%s', async (_what, data, words) => {
      answer(...data);
      renderPage();
      for (const word of words) expect(await screen.findByText(word)).toBeInTheDocument();
    });
  });

  it('8 lessons: a long list opens with five', async () => {
    answer(...Array.from({ length: 8 }, (_, i) => lesson({ id: `l${i}`, studentId: `s${i}`, startTime: `${13 + i}:00`, endTime: `${13 + i}:45`, studentName: `Student ${i}` })));
    renderPage();
    const later = await region('Later today');
    expect(later.getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(later.getByRole('button', { name: 'Show 2 more' }));
    expect(later.getAllByRole('listitem')).toHaveLength(7);
  });

  it('lessons that don\'t load are not "No lessons"', async () => {
    (lessonsApi.getByInstructor as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ data: [] });
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent("Your lessons didn't load.");
    expect(screen.queryByText(/No lessons/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No lessons today.')).toBeInTheDocument();
  });
});
