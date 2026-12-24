import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SmartBookingForm } from '../index';
import type { Student, Instructor, RankedTimeSlot, Lesson } from '@/types';

// This file previously had no afterEach(cleanup), so DOM from earlier
// tests in the same file could remain mounted for later ones (harmless for
// tests that scope queries narrowly, but the new "Book again" tests below
// query by a plain label match across the whole document and were flaky
// without this).
afterEach(cleanup);

const findRankedAvailableSlots = vi.fn();
const getDatePresets = vi.fn();
const createLesson = vi.fn();
const updateLesson = vi.fn();
const getAllStudents = vi.fn();
const getByStudent = vi.fn();
const getAllInstructors = vi.fn();
const getPaymentStatus = vi.fn();

vi.mock('@/api', () => ({
  schedulingApi: {
    findRankedAvailableSlots: (...args: unknown[]) => findRankedAvailableSlots(...args),
    getDatePresets: (...args: unknown[]) => getDatePresets(...args),
  },
  lessonsApi: {
    create: (...args: unknown[]) => createLesson(...args),
    update: (...args: unknown[]) => updateLesson(...args),
    getByStudent: (...args: unknown[]) => getByStudent(...args),
  },
  studentsApi: {
    getAll: (...args: unknown[]) => getAllStudents(...args),
  },
  instructorsApi: {
    getAll: (...args: unknown[]) => getAllInstructors(...args),
  },
  enrollmentsApi: {
    getPaymentStatus: (...args: unknown[]) => getPaymentStatus(...args),
  },
}));

// payment-reminder-only's PaymentNeededBanner is exercised in its own
// isolated PaymentNeededBanner.test.tsx - stubbed here to a simple marker
// so this file's tests only need to assert WHETHER it renders (wired
// correctly by ConfirmStep/index.tsx), not its own internal behavior.
vi.mock('../PaymentNeededBanner', () => ({
  PaymentNeededBanner: ({ lessonCost }: { lessonCost: number }) => (
    <div data-testid="payment-needed-banner-stub">payment-needed-banner:{lessonCost}</div>
  ),
}));

// Mutable so individual tests can override the tenant's defaultLessonCost
// without a full vi.mock reset - defaults back to the base shape in
// beforeEach.
let mockTenantSettings: { defaultLessonCost: number | string } | null = { defaultLessonCost: 150 };
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ settings: mockTenantSettings }),
}));

const STUDENT: Student = {
  id: 'student-1',
  tenantId: 'tenant-1',
  fullName: 'Aisha Williams',
  email: 'aisha@example.com',
  zipCode: '90008',
  address: '555 Maple Ave, Los Angeles, CA 90008',
} as Student;

const INSTRUCTOR: Instructor = {
  id: 'instructor-1',
  tenantId: 'tenant-1',
  fullName: 'John Smith',
  email: 'john@example.com',
  phone: '555-1111',
  zipCode: '90008',
} as Instructor;

const INSTRUCTOR_2: Instructor = {
  id: 'instructor-2',
  tenantId: 'tenant-1',
  fullName: 'Priya Patel',
  email: 'priya@example.com',
  phone: '555-2222',
  zipCode: '90010',
} as Instructor;

const SLOT: RankedTimeSlot = {
  date: '2026-08-03',
  startTime: '10:00',
  endTime: '12:00',
  startTimeLocal: '10:00',
  endTimeLocal: '12:00',
  instructorId: 'instructor-1',
  available: true,
  proximityScore: 100,
  instructorName: 'John Smith',
  instructorZip: '90008',
  comingFrom: 'home',
  outsideServiceArea: false,
};

const EXISTING_LESSON: Lesson = {
  id: 'lesson-to-reschedule',
  tenantId: 'tenant-1',
  studentId: 'student-1',
  enrollmentId: 'enrollment-1',
  instructorId: 'instructor-1',
  vehicleId: 'vehicle-1',
  date: new Date('2026-07-20T00:00:00'),
  startTime: '09:00:00',
  endTime: '10:30:00',
  duration: 90,
  lessonNumber: 3,
  lessonType: 'classroom',
  status: 'scheduled',
  cost: 75,
  pickupAddress: '789 Original Pickup Rd, 90008',
  notes: '',
  completionVerified: false,
  createdAt: new Date('2026-07-01'),
  updatedAt: new Date('2026-07-01'),
} as Lesson;

function renderForm(props: Partial<React.ComponentProps<typeof SmartBookingForm>> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onBookingComplete = vi.fn();
  const onCancel = vi.fn();

  const utils = render(
    <QueryClientProvider client={queryClient}>
      <SmartBookingForm onBookingComplete={onBookingComplete} onCancel={onCancel} {...props} />
    </QueryClientProvider>
  );

  return { ...utils, onBookingComplete, onCancel, queryClient };
}

// Matches the real modal wrapper both callers (Students.tsx, Lessons.tsx)
// use: "w-full max-w-3xl max-h-[90vh] overflow-y-auto". The wizard itself
// has no scroll container of its own - it scrolls this ancestor.
function renderFormInScrollContainer(props: Partial<React.ComponentProps<typeof SmartBookingForm>> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onBookingComplete = vi.fn();
  const onCancel = vi.fn();

  const utils = render(
    <QueryClientProvider client={queryClient}>
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="scroll-container">
        <SmartBookingForm onBookingComplete={onBookingComplete} onCancel={onCancel} {...props} />
      </div>
    </QueryClientProvider>
  );

  return { ...utils, onBookingComplete, onCancel, queryClient };
}

const DATE_PRESETS = {
  next2Weeks: { start: '2026-08-04', end: '2026-08-17' },
  thisMonth: { start: '2026-08-01', end: '2026-08-31' },
  nextMonth: { start: '2026-09-01', end: '2026-09-30' },
};

beforeEach(() => {
  findRankedAvailableSlots.mockReset();
  getDatePresets.mockReset();
  createLesson.mockReset();
  updateLesson.mockReset();
  getAllStudents.mockReset();
  getByStudent.mockReset();
  getAllInstructors.mockReset();
  getPaymentStatus.mockReset();

  getAllStudents.mockResolvedValue({ data: [STUDENT] });
  getByStudent.mockResolvedValue({ data: [] });
  getDatePresets.mockResolvedValue(DATE_PRESETS);
  getAllInstructors.mockResolvedValue({ data: [INSTRUCTOR, INSTRUCTOR_2] });
  mockTenantSettings = { defaultLessonCost: 150 };
});

describe('SmartBookingForm - happy path', () => {
  it('walks setup -> slots -> confirm -> success, and invalidates lesson queries on booking', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({
      slots: [SLOT],
      failedInstructors: [],
    });
    createLesson.mockResolvedValue({ data: { id: 'lesson-1' } });

    const { onBookingComplete, queryClient } = renderForm({ preselectedStudent: STUDENT });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    // Setup step: student is locked (preselected), pickup address auto-filled
    expect(await screen.findByText('Aisha Williams')).toBeInTheDocument();

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    // Slots step
    expect(await screen.findByText('Available Time Slots')).toBeInTheDocument();
    // The default "Next 2 Weeks" preset's server-computed boundary is sent
    // as explicit startDate/endDate - never a client-computed dateRange count.
    expect(findRankedAvailableSlots).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: 'student-1',
        pickupZip: '90008',
        startDate: DATE_PRESETS.next2Weeks.start,
        endDate: DATE_PRESETS.next2Weeks.end,
      })
    );

    // Expand the instructor group, then pick the slot
    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    // Confirm step
    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
    const confirmButton = screen.getByRole('button', { name: /confirm booking/i });
    await user.click(confirmButton);

    await waitFor(() => expect(createLesson).toHaveBeenCalledTimes(1));
    expect(createLesson).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: 'student-1',
        instructorId: 'instructor-1',
        date: '2026-08-03',
        startTime: '10:00:00',
        endTime: '12:00:00',
      })
    );

    // Success step, not an immediate close - onBookingComplete is deferred
    // until the user explicitly clicks "Done" (or "Book Another Lesson").
    expect(await screen.findByText('Lesson Booked!')).toBeInTheDocument();
    expect(onBookingComplete).not.toHaveBeenCalled();

    // Cache invalidation already fired on the booking itself, independent
    // of onBookingComplete's timing - confirms list views stay live even
    // while the wizard remains open on the success step.
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['availability'] })
    );
    const predicateCall = invalidateSpy.mock.calls.find(
      ([arg]) => typeof (arg as { predicate?: unknown })?.predicate === 'function'
    );
    expect(predicateCall).toBeDefined();

    // Regression: the Students list's progress bar reads student.progress,
    // computed server-side from the student's lessons - without also
    // invalidating ['students'] here, a freshly booked lesson wouldn't move
    // the bar until some unrelated action happened to refetch it.
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['students'] })
    );

    await user.click(screen.getByRole('button', { name: /^done$/i }));
    expect(onBookingComplete).toHaveBeenCalledWith('lesson-1');
  });
});

describe('SmartBookingForm - payment-reminder-only banner wiring', () => {
  const STUDENT_WITH_ENROLLMENT: Student = {
    ...STUDENT,
    activeEnrollment: { id: 'enrollment-1' },
  } as Student;

  it('renders the banner on the Confirm step for any non-reschedule booking, with the current cost - there is no setting to gate on any more', async () => {
    const user = userEvent.setup();
    mockTenantSettings = { defaultLessonCost: 150 };
    getAllStudents.mockResolvedValue({ data: [STUDENT_WITH_ENROLLMENT] });
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderForm({ preselectedStudent: STUDENT_WITH_ENROLLMENT });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
    expect(screen.getByTestId('payment-needed-banner-stub')).toHaveTextContent('payment-needed-banner:150');
  });

  it('never renders the banner in reschedule mode', async () => {
    const user = userEvent.setup();
    mockTenantSettings = { defaultLessonCost: 150 };
    getAllStudents.mockResolvedValue({ data: [STUDENT_WITH_ENROLLMENT] });
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderForm({
      preselectedStudent: STUDENT_WITH_ENROLLMENT,
      prefilledInstructorId: EXISTING_LESSON.instructorId,
      prefilledDuration: Number(EXISTING_LESSON.duration),
      prefilledLessonType: EXISTING_LESSON.lessonType,
      prefilledPickupAddress: EXISTING_LESSON.pickupAddress ?? undefined,
      existingLesson: EXISTING_LESSON,
    });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);
    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-needed-banner-stub')).not.toBeInTheDocument();
  });
});

describe('SmartBookingForm - stale-slot conflict recovery', () => {
  it('shows a recovery notice and returns to the slots step when confirm hits a race-condition conflict', async () => {
    const user = userEvent.setup();

    findRankedAvailableSlots
      .mockResolvedValueOnce({ slots: [SLOT], failedInstructors: [] })
      .mockResolvedValueOnce({
        slots: [{ ...SLOT, startTime: '14:00', endTime: '16:00', startTimeLocal: '14:00', endTimeLocal: '16:00' }],
        failedInstructors: [],
      });

    createLesson.mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          success: false,
          error: 'Scheduling conflict: Vehicle is already assigned to another lesson',
          conflictType: 'vehicle_busy',
        },
      },
    });

    renderForm({ preselectedStudent: STUDENT });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    const instructorHeader = (await screen.findAllByText('John Smith'))[0];
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
    const confirmButton = screen.getByRole('button', { name: /confirm booking/i });
    await user.click(confirmButton);

    // Recovery: back on the slots step with a notice, and the search ran a
    // second time (proving the re-search actually happened, not just the UI text)
    expect(await screen.findByText('That slot was just taken - here are updated options.')).toBeInTheDocument();
    expect(findRankedAvailableSlots).toHaveBeenCalledTimes(2);

    // The re-search's fresh 2-4pm slot is available once its instructor group is expanded
    const instructorHeaderAgain = (await screen.findAllByText('John Smith'))[0];
    await user.click(instructorHeaderAgain);
    expect(await screen.findByText(/2:00 PM - 4:00 PM/i)).toBeInTheDocument();
  });
});

describe('SmartBookingForm - preselected-instructor mode', () => {
  it('scopes the search to the preselected instructor and shows it locked', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderForm({ preselectedStudent: STUDENT, preselectedInstructor: INSTRUCTOR });

    // Instructor is shown as a locked card, not a picker
    const instructorLabel = await screen.findByText('Instructor', { selector: 'h3' });
    const instructorSection = instructorLabel.closest('div')?.parentElement as HTMLElement;
    expect(within(instructorSection).getByText('John Smith')).toBeInTheDocument();

    const findButton = await screen.findByRole('button', { name: /find available times/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    await waitFor(() => expect(findRankedAvailableSlots).toHaveBeenCalledTimes(1));
    expect(findRankedAvailableSlots).toHaveBeenCalledWith(
      expect.objectContaining({ instructorId: 'instructor-1' })
    );
  });
});

// "Book again" prefill mode (item 5): only prefilledInstructorId/etc. are
// passed, never the locked preselectedInstructor - the wizard must land on
// 'setup' (canSkipToConfirm stays false) with a real, changeable instructor
// selector, not a locked display.
describe('SmartBookingForm - "Book again" prefill mode', () => {
  it('lands on the setup step (not confirm) with prefilled fields, and shows a changeable instructor selector', async () => {
    renderForm({
      preselectedStudent: STUDENT,
      prefilledInstructorId: 'instructor-1',
      prefilledDuration: 90,
      prefilledLessonType: 'classroom',
      prefilledTimePreference: 'afternoon',
      prefilledPickupAddress: '456 Prior Lesson Ave, 90008',
    });

    // Still on setup, not skipped ahead to confirm - the locked-preselect
    // gate (student+instructor+date+time all required) never fires here.
    expect(await screen.findByText('Aisha Williams')).toBeInTheDocument();
    expect(screen.queryByText('Booking Summary')).not.toBeInTheDocument();

    // A real <select>, pre-populated with the prefilled instructor but
    // changeable - not the locked display card preselectedInstructor renders.
    const instructorSelect = await screen.findByLabelText(/instructor/i) as HTMLSelectElement;
    expect(instructorSelect.tagName).toBe('SELECT');
    expect(instructorSelect.value).toBe('instructor-1');

    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByText('Priya Patel')).toBeInTheDocument());
    await user.selectOptions(instructorSelect, 'instructor-2');
    expect(instructorSelect.value).toBe('instructor-2');
  });

  it('sends the newly-selected instructor (not the original prefill) once changed, and duration/lessonType/timePreference from the prefill', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderForm({
      preselectedStudent: STUDENT,
      prefilledInstructorId: 'instructor-1',
      prefilledDuration: 90,
      prefilledLessonType: 'classroom',
      prefilledTimePreference: 'afternoon',
      prefilledPickupAddress: '456 Prior Lesson Ave, 90008',
    });

    const instructorSelect = await screen.findByLabelText(/instructor/i) as HTMLSelectElement;
    await waitFor(() => expect(screen.getByText('Priya Patel')).toBeInTheDocument());
    await user.selectOptions(instructorSelect, 'instructor-2');

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    await waitFor(() => expect(findRankedAvailableSlots).toHaveBeenCalledTimes(1));
    expect(findRankedAvailableSlots).toHaveBeenCalledWith(
      expect.objectContaining({
        instructorId: 'instructor-2',
        duration: 90,
        timePreference: 'afternoon',
      })
    );
  });

  // Regression: Postgres numeric columns (lessons.duration) come back
  // through the API as strings ("60.00", not 60) - Students.tsx's
  // handleBookAgain is supposed to coerce this before it ever reaches
  // prefilledDuration, but this proves the wizard is ALSO safe on its own
  // if a future caller forgets, since an uncoerced string here used to
  // reach schedulingService's slot-generation arithmetic and silently
  // string-concatenate instead of adding (540 + "60.00" = "54060.00"),
  // producing zero search results every time.
  it('coerces a string-typed prefilledDuration (real Postgres numeric-column shape) to a number before searching', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderForm({
      preselectedStudent: STUDENT,
      prefilledInstructorId: 'instructor-1',
      prefilledDuration: '60.00' as unknown as number,
      prefilledLessonType: 'behind_wheel',
      prefilledTimePreference: 'any',
      prefilledPickupAddress: '456 Prior Lesson Ave, 90008',
    });

    const durationSelect = await screen.findByTitle('Select lesson duration') as HTMLSelectElement;
    expect(durationSelect.value).toBe('60');

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    await waitFor(() => expect(findRankedAvailableSlots).toHaveBeenCalledTimes(1));
    const [callArgs] = findRankedAvailableSlots.mock.calls[0];
    expect(callArgs.duration).toBe(60);
    expect(typeof callArgs.duration).toBe('number');
  });

  it('does not render the free-choice instructor selector when preselectedInstructor is locked', async () => {
    renderForm({ preselectedStudent: STUDENT, preselectedInstructor: INSTRUCTOR });

    // The locked display card renders (already covered by the
    // preselected-instructor describe block above); the new <select>
    // must not also appear alongside it.
    await screen.findByText('Instructor', { selector: 'h3' });
    expect(screen.queryByRole('combobox', { name: /instructor/i })).not.toBeInTheDocument();
  });
});

// existingLesson reschedule mode: presence of the prop locks the student
// (same free lock preselectedStudent already gives - no SetupStep change
// needed, confirmed by reading it directly), seeds the instructor/duration/
// type/pickup-address fields via the same prefilled* mechanism "Book
// again" already uses (a real, changeable selection, never locked), always
// runs a fresh search rather than skipping to confirm, and calls
// lessonsApi.update(existingLesson.id, ...) on confirm instead of create().
describe('SmartBookingForm - existingLesson reschedule mode', () => {
  it('locks the student, seeds instructor/duration/type/pickup-address as changeable prefills, and never skips to confirm', async () => {
    renderForm({
      preselectedStudent: STUDENT,
      prefilledInstructorId: EXISTING_LESSON.instructorId,
      prefilledDuration: Number(EXISTING_LESSON.duration),
      prefilledLessonType: EXISTING_LESSON.lessonType,
      prefilledPickupAddress: EXISTING_LESSON.pickupAddress ?? undefined,
      existingLesson: EXISTING_LESSON,
    });

    // Student locked (read-only card, no "Change" button) - not skipped to confirm.
    expect(await screen.findByText('Aisha Williams')).toBeInTheDocument();
    expect(screen.queryByText('Booking Summary')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^change$/i })).not.toBeInTheDocument();

    // Instructor is a real, changeable <select>, pre-populated from the
    // existing lesson - never the locked display card.
    const instructorSelect = await screen.findByLabelText(/instructor/i) as HTMLSelectElement;
    expect(instructorSelect.tagName).toBe('SELECT');
    expect(instructorSelect.value).toBe(EXISTING_LESSON.instructorId);

    const durationSelect = await screen.findByTitle('Select lesson duration') as HTMLSelectElement;
    expect(durationSelect.value).toBe('90');

    expect(findRankedAvailableSlots).not.toHaveBeenCalled();
  });

  it('calls lessonsApi.update with plain date/startTime/endTime/duration (never scheduledStart/scheduledEnd) and never sends studentId', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });
    updateLesson.mockResolvedValue({ data: { id: EXISTING_LESSON.id } });

    const { onBookingComplete } = renderForm({
      preselectedStudent: STUDENT,
      prefilledInstructorId: EXISTING_LESSON.instructorId,
      prefilledDuration: Number(EXISTING_LESSON.duration),
      prefilledLessonType: EXISTING_LESSON.lessonType,
      prefilledPickupAddress: EXISTING_LESSON.pickupAddress ?? undefined,
      existingLesson: EXISTING_LESSON,
    });

    // "Find Available Instructors" (not "Find Available Times") - the
    // instructor is a free-choice prefill in reschedule mode, never a
    // locked preselectedInstructor, same label logic as "Book again".
    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    // Expand the instructor group, then pick the slot.
    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    const confirmButton = await screen.findByRole('button', { name: /confirm booking/i });
    await user.click(confirmButton);

    await waitFor(() => expect(updateLesson).toHaveBeenCalledTimes(1));
    expect(createLesson).not.toHaveBeenCalled();

    const [calledId, payload] = updateLesson.mock.calls[0];
    expect(calledId).toBe(EXISTING_LESSON.id);
    // This is the single highest-risk detail of reschedule mode - the
    // exact payload-shape bug already happened once in LessonModal.tsx's
    // edit path (see docs/ARCHITECTURE.md §30).
    expect(payload).toMatchObject({
      date: SLOT.date,
      startTime: `${SLOT.startTimeLocal}:00`,
      endTime: `${SLOT.endTimeLocal}:00`,
    });
    expect(payload).not.toHaveProperty('scheduledStart');
    expect(payload).not.toHaveProperty('scheduledEnd');
    expect(payload).not.toHaveProperty('studentId');

    // Fires onBookingComplete immediately - no "book another" for a
    // reschedule, same as the locked slot-click flow above.
    await waitFor(() => expect(onBookingComplete).toHaveBeenCalledWith(EXISTING_LESSON.id));
    expect(screen.queryByText('Lesson Booked!')).not.toBeInTheDocument();
  });

  // Regression: reschedule used to send lessonNumber as part of the SAME
  // scheduleFields object create uses, computed from
  // completedOrScheduled.length + 1 - but that count includes the lesson
  // being rescheduled itself (it's still status: 'scheduled' at that
  // point), so the suggested number is always one higher than it should
  // be. Sending it overwrote the lesson's already-correct stored number
  // with that inflated value - the exact cause of "Lesson #4 of 3"
  // (EXISTING_LESSON here has lessonNumber: 3; a bare re-suggestion from
  // one "scheduled" lesson in studentLessons would wrongly compute 2, or
  // worse once other lessons are counted too). Reschedule must omit
  // lessonNumber from the payload entirely, leaving the stored value
  // untouched server-side.
  it('never sends lessonNumber on reschedule, leaving the stored value untouched', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });
    updateLesson.mockResolvedValue({ data: { id: EXISTING_LESSON.id } });

    renderForm({
      preselectedStudent: STUDENT,
      prefilledInstructorId: EXISTING_LESSON.instructorId,
      prefilledDuration: Number(EXISTING_LESSON.duration),
      prefilledLessonType: EXISTING_LESSON.lessonType,
      prefilledPickupAddress: EXISTING_LESSON.pickupAddress ?? undefined,
      existingLesson: EXISTING_LESSON,
    });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    const confirmButton = await screen.findByRole('button', { name: /confirm booking/i });
    await user.click(confirmButton);

    await waitFor(() => expect(updateLesson).toHaveBeenCalledTimes(1));
    const [, payload] = updateLesson.mock.calls[0];
    expect(payload).not.toHaveProperty('lessonNumber');
  });

  // Regression: the search call used to omit excludeLessonId entirely,
  // despite a code comment claiming it was "threaded into the
  // confirm-time validation." Without it, the real backend search treats
  // the lesson being rescheduled as still occupying its own slot/day -
  // confirmed live to hide the ENTIRE day's availability once the
  // tenant's maxLessonsPerStudentPerDay (default 1) is already met by the
  // lesson being moved. See the real-Postgres test in
  // schedulingServiceExcludeLessonIdRealDb.integration.test.ts for the
  // backend-side proof; this test proves the frontend actually SENDS it.
  it('passes existingLesson.id as excludeLessonId on the search call', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderForm({
      preselectedStudent: STUDENT,
      prefilledInstructorId: EXISTING_LESSON.instructorId,
      prefilledDuration: Number(EXISTING_LESSON.duration),
      prefilledLessonType: EXISTING_LESSON.lessonType,
      prefilledPickupAddress: EXISTING_LESSON.pickupAddress ?? undefined,
      existingLesson: EXISTING_LESSON,
    });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    await waitFor(() => expect(findRankedAvailableSlots).toHaveBeenCalledTimes(1));
    expect(findRankedAvailableSlots).toHaveBeenCalledWith(
      expect.objectContaining({ excludeLessonId: EXISTING_LESSON.id })
    );
  });

  // Create-mode (no existingLesson) must never send excludeLessonId at all -
  // confirms the field is reschedule-specific, not a stray always-on value.
  it('does NOT send excludeLessonId when not rescheduling (plain "Book again" prefill mode)', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderForm({
      preselectedStudent: STUDENT,
      prefilledInstructorId: 'instructor-1',
      prefilledDuration: 90,
      prefilledLessonType: 'classroom',
      prefilledTimePreference: 'afternoon',
      prefilledPickupAddress: '456 Prior Lesson Ave, 90008',
    });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    await waitFor(() => expect(findRankedAvailableSlots).toHaveBeenCalledTimes(1));
    const [callArgs] = findRankedAvailableSlots.mock.calls[0];
    expect(callArgs.excludeLessonId).toBeUndefined();
  });
});

// Locked-slot-click flow regression guard (calendar/weekly-view "click an
// open slot to book it" - handleAvailabilityClick/handleWeeklyBookSlot in
// Lessons.tsx, NOT the existingLesson reschedule-an-existing-lesson mode
// above, despite this describe block's name predating that feature): when
// student+instructor+date+time are ALL preselected (canSkipToConfirm),
// there's no meaningful "book another" - onBookingComplete must still fire
// immediately on confirm, exactly as it did before the success step existed.
describe('SmartBookingForm - locked slot-click flow (canSkipToConfirm) skips the success step', () => {
  it('calls onBookingComplete immediately on confirm, without showing the success step', async () => {
    const user = userEvent.setup();
    createLesson.mockResolvedValue({ data: { id: 'lesson-reschedule-1' } });

    const { onBookingComplete } = renderForm({
      preselectedStudent: STUDENT,
      preselectedInstructor: INSTRUCTOR,
      preselectedDate: new Date('2026-08-03T00:00:00'),
      preselectedTime: { start: '10:00', end: '12:00' },
    });

    // Jumps straight to confirm - no setup/slots search at all.
    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
    expect(findRankedAvailableSlots).not.toHaveBeenCalled();

    const confirmButton = screen.getByRole('button', { name: /confirm booking/i });
    await user.click(confirmButton);

    await waitFor(() => expect(onBookingComplete).toHaveBeenCalledWith('lesson-reschedule-1'));
    // The success step's own text never appears - this path bypasses it entirely.
    expect(screen.queryByText('Lesson Booked!')).not.toBeInTheDocument();
  });
});

// "Book Another": returns to SETUP (not slots) with student, instructor
// choice, duration, lesson type, and time preference intact - only what's
// specific to the lesson just booked (slot/cost/notes/lesson-number) is
// reset, and the date range is pre-advanced to start the day after the
// just-booked lesson so the common case (booking the next one in a
// sequence) needs no editing before the user runs a fresh search.
describe('SmartBookingForm - "Book Another" preserves preferences and returns to setup', () => {
  it('lands on the setup step (not slots) with preferences intact, and pre-advances the date range to the day after the just-booked lesson', async () => {
    const user = userEvent.setup();

    findRankedAvailableSlots.mockResolvedValueOnce({ slots: [SLOT], failedInstructors: [] });
    createLesson.mockResolvedValue({ data: { id: 'lesson-1' } });

    renderForm({ preselectedStudent: STUDENT });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    const confirmButton = await screen.findByRole('button', { name: /confirm booking/i });
    await user.click(confirmButton);

    expect(await screen.findByText('Lesson Booked!')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /book another lesson/i }));

    // Back on the setup step (not slots) - no automatic re-search fires.
    expect(await screen.findByText('Aisha Williams')).toBeInTheDocument();
    expect(screen.queryByText('Available Time Slots')).not.toBeInTheDocument();
    expect(findRankedAvailableSlots).toHaveBeenCalledTimes(1);

    // Date range pre-advanced: SLOT.date is '2026-08-03', so the new range
    // starts '2026-08-04' - the day after - carrying forward the original
    // 13-day span (next2Weeks: 08-04 to 08-17) rather than collapsing to a
    // single day or resetting to a different preset.
    const fromInput = screen.getByLabelText('From') as HTMLInputElement;
    const toInput = screen.getByLabelText('To') as HTMLInputElement;
    await waitFor(() => expect(fromInput.value).toBe('2026-08-04'));
    expect(toInput.value).toBe('2026-08-17');

    // Running a fresh search from here sends the pre-advanced range, and
    // the same student/duration/timePreference preferences as before.
    findRankedAvailableSlots.mockResolvedValueOnce({ slots: [SLOT], failedInstructors: [] });
    const findButtonAgain = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButtonAgain).not.toBeDisabled());
    await user.click(findButtonAgain);

    await waitFor(() => expect(findRankedAvailableSlots).toHaveBeenCalledTimes(2));
    const [firstCallArgs] = findRankedAvailableSlots.mock.calls[0];
    const [secondCallArgs] = findRankedAvailableSlots.mock.calls[1];
    expect(secondCallArgs).toEqual(
      expect.objectContaining({
        studentId: firstCallArgs.studentId,
        duration: firstCallArgs.duration,
        timePreference: firstCallArgs.timePreference,
        startDate: '2026-08-04',
        endDate: '2026-08-17',
      })
    );
  });
});

// Proximity badge consistency (bug fix): GroupedAvailabilityView previously
// only rendered a badge at the instructor-header level using the best score
// across ALL of that instructor's slots, so a slot with a lower score than
// the header could read a different tier in the list vs. ConfirmStep once
// selected. Each slot row now shows its own badge, computed from that
// slot's own proximityScore - the same value ConfirmStep uses - so what you
// pick is what you saw.
describe('SmartBookingForm - proximity badge consistency', () => {
  it("shows the selected slot's own badge on both the slot row and the confirm step, even when a different slot from the same instructor has a better score", async () => {
    const user = userEvent.setup();
    const NEARBY_SLOT = { ...SLOT, startTime: '10:00', endTime: '12:00', startTimeLocal: '10:00', endTimeLocal: '12:00', proximityScore: 95 }; // "Nearby"
    const FAR_SLOT = { ...SLOT, startTime: '14:00', endTime: '16:00', startTimeLocal: '14:00', endTimeLocal: '16:00', proximityScore: 40 }; // "Far"
    findRankedAvailableSlots.mockResolvedValue({ slots: [NEARBY_SLOT, FAR_SLOT], failedInstructors: [] });

    renderForm({ preselectedStudent: STUDENT });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    const instructorHeader = await screen.findByText('John Smith');
    // Header badge reflects the BEST score across this instructor's slots
    // (95 -> "Nearby"), explicitly labeled "Travel distance:" so it reads
    // as a summary rather than a per-slot guarantee.
    expect(await screen.findByText('Travel distance: 🏠 Nearby')).toBeInTheDocument();
    await user.click(instructorHeader);

    // Each slot row shows its OWN badge - the nearby slot reads "Nearby"...
    const nearbySlotRow = (await screen.findByText(/10:00 AM - 12:00 PM/i)).closest('button') as HTMLElement;
    expect(within(nearbySlotRow).getByText('🏠 Nearby')).toBeInTheDocument();

    // ...and the far slot (same instructor, lower score) reads "Far", not
    // the instructor's best score.
    const farSlotRow = (await screen.findByText(/2:00 PM - 4:00 PM/i)).closest('button') as HTMLElement;
    expect(within(farSlotRow).getByText('🗺️ Far')).toBeInTheDocument();

    // Selecting the FAR slot: ConfirmStep's badge must match what that
    // slot's own row showed in the list ("Far"), not the instructor
    // header's "Nearby" summary.
    await user.click(farSlotRow);
    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
    expect(screen.getByText('🗺️ Far')).toBeInTheDocument();
    expect(screen.queryByText('🏠 Nearby')).not.toBeInTheDocument();
  });
});

// Lesson-number auto-suggestion (bug fix): the effect that computes it
// previously required studentLessons.length > 0, so a student with ZERO
// prior lessons never got a suggestion at all (stuck on "Not set") even
// though completedOrScheduled.length + 1 is a valid "1" from an empty array.
describe('SmartBookingForm - lesson number auto-suggestion', () => {
  async function getToConfirmStep(user: ReturnType<typeof userEvent.setup>) {
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });
    renderForm({ preselectedStudent: STUDENT });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
  }

  it('suggests "1" for a student with zero prior lessons', async () => {
    const user = userEvent.setup();
    getByStudent.mockResolvedValue({ data: [] });

    await getToConfirmStep(user);

    const lessonNumberSelect = screen.getByTitle('Select lesson number') as HTMLSelectElement;
    await waitFor(() => expect(lessonNumberSelect.value).toBe('1'));
  });

  it('suggests "2" for a student with 1 prior completed/scheduled lesson', async () => {
    const user = userEvent.setup();
    getByStudent.mockResolvedValue({
      data: [{ id: 'prior-1', status: 'completed' }],
    });

    await getToConfirmStep(user);

    const lessonNumberSelect = screen.getByTitle('Select lesson number') as HTMLSelectElement;
    await waitFor(() => expect(lessonNumberSelect.value).toBe('2'));
  });

  it('suggests "3" for a student with 2 prior completed/scheduled lessons', async () => {
    const user = userEvent.setup();
    getByStudent.mockResolvedValue({
      data: [
        { id: 'prior-1', status: 'completed' },
        { id: 'prior-2', status: 'scheduled' },
      ],
    });

    await getToConfirmStep(user);

    const lessonNumberSelect = screen.getByTitle('Select lesson number') as HTMLSelectElement;
    await waitFor(() => expect(lessonNumberSelect.value).toBe('3'));
  });
});

// Default lesson cost (tenant_settings.default_lesson_cost): prefills the
// Confirm step's cost field from the tenant's configured default, still
// freely editable per lesson - never a substitute for a real per-lesson
// price the user has actually entered.
describe('SmartBookingForm - default lesson cost prefill', () => {
  async function getToConfirmStep(user: ReturnType<typeof userEvent.setup>) {
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });
    renderForm({ preselectedStudent: STUDENT });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
  }

  it('prefills the cost field from the tenant default', async () => {
    const user = userEvent.setup();
    mockTenantSettings = { defaultLessonCost: 175 };

    await getToConfirmStep(user);

    const costInput = screen.getByTitle('Lesson cost') as HTMLInputElement;
    await waitFor(() => expect(costInput.value).toBe('175'));
  });

  // Regression: Postgres numeric columns come back through the API as
  // strings (e.g. "150.00", not 150) - the real tenant_settings response
  // shape, unlike a plain-number test fixture. cost.toFixed() in the
  // Confirm Booking button label throws if cost is ever left as a string.
  it('prefills correctly even when the tenant default arrives as a numeric string (real API shape)', async () => {
    const user = userEvent.setup();
    mockTenantSettings = { defaultLessonCost: '175.00' };

    await getToConfirmStep(user);

    const costInput = screen.getByTitle('Lesson cost') as HTMLInputElement;
    await waitFor(() => expect(costInput.value).toBe('175'));
    expect(screen.getByRole('button', { name: /confirm booking - \$175\.00/i })).toBeInTheDocument();
  });

  it('preserves an explicitly-entered cost rather than reverting to the tenant default', async () => {
    const user = userEvent.setup();
    mockTenantSettings = { defaultLessonCost: 150 };
    createLesson.mockResolvedValue({ data: { id: 'lesson-1' } });

    await getToConfirmStep(user);

    const costInput = screen.getByTitle('Lesson cost') as HTMLInputElement;
    await waitFor(() => expect(costInput.value).toBe('150'));

    await user.clear(costInput);
    await user.type(costInput, '99');
    expect(costInput.value).toBe('99');

    const confirmButton = screen.getByRole('button', { name: /confirm booking/i });
    await user.click(confirmButton);

    await waitFor(() => expect(createLesson).toHaveBeenCalledTimes(1));
    expect(createLesson).toHaveBeenCalledWith(
      expect.objectContaining({ cost: 99 })
    );
  });

  // A controlled number box holding a number made React write "0" the moment
  // the box was cleared, so typing "99" then showed "099" (the cost sent was
  // still 99). The box must show exactly what was typed.
  it('clearing the cost leaves the box empty (not "0") and counts as $0.00', async () => {
    const user = userEvent.setup();
    mockTenantSettings = { defaultLessonCost: 150 };

    await getToConfirmStep(user);

    const costInput = screen.getByTitle('Lesson cost') as HTMLInputElement;
    await waitFor(() => expect(costInput.value).toBe('150'));

    await user.clear(costInput);
    expect(costInput.value).toBe('');
    expect(screen.getByRole('button', { name: /confirm booking - \$0\.00/i })).toBeInTheDocument();

    await user.type(costInput, '12.5');
    expect(costInput.value).toBe('12.5');
    expect(screen.getByRole('button', { name: /confirm booking - \$12\.50/i })).toBeInTheDocument();
  });
});

describe('SmartBookingForm - "Book Another" done button', () => {
  it('"Done" closes without booking again - a one-click exit from the success step', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });
    createLesson.mockResolvedValue({ data: { id: 'lesson-1' } });

    const { onBookingComplete } = renderForm({ preselectedStudent: STUDENT });

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    const confirmButton = await screen.findByRole('button', { name: /confirm booking/i });
    await user.click(confirmButton);

    expect(await screen.findByText('Lesson Booked!')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^done$/i }));

    expect(onBookingComplete).toHaveBeenCalledWith('lesson-1');
    // Only the one search ran - "Done" never re-triggers a search.
    expect(findRankedAvailableSlots).toHaveBeenCalledTimes(1);
  });
});

// Bug fix: after selecting a time slot, the confirm step could render with
// the modal's scroll container still positioned partway down (wherever the
// slots list left it), hiding the top of the Booking Summary. The wizard
// scrolls its nearest ".overflow-y-auto" ancestor back to top whenever the
// confirm step becomes active.
describe('SmartBookingForm - scrolls the summary to top on the confirm step', () => {
  it('scrolls the modal container to top when the confirm step renders', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderFormInScrollContainer({ preselectedStudent: STUDENT });

    const scrollContainer = screen.getByTestId('scroll-container');
    const scrollToSpy = vi.spyOn(scrollContainer, 'scrollTo');

    const findButton = await screen.findByRole('button', { name: /find available instructors/i });
    await waitFor(() => expect(findButton).not.toBeDisabled());
    await user.click(findButton);

    expect(scrollToSpy).not.toHaveBeenCalled();

    const instructorHeader = await screen.findByText('John Smith');
    await user.click(instructorHeader);
    const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
    await user.click(slotButton);

    expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
    await waitFor(() => expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0 })));
  });

  it('uses an instant jump instead of a smooth scroll when prefers-reduced-motion is set', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    } as unknown as MediaQueryList));

    try {
      renderFormInScrollContainer({ preselectedStudent: STUDENT });

      const scrollContainer = screen.getByTestId('scroll-container');
      const scrollToSpy = vi.spyOn(scrollContainer, 'scrollTo');

      const findButton = await screen.findByRole('button', { name: /find available instructors/i });
      await waitFor(() => expect(findButton).not.toBeDisabled());
      await user.click(findButton);

      const instructorHeader = await screen.findByText('John Smith');
      await user.click(instructorHeader);
      const slotButton = await screen.findByText(/10:00 AM - 12:00 PM/i);
      await user.click(slotButton);

      expect(await screen.findByText('Booking Summary')).toBeInTheDocument();
      await waitFor(() =>
        expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0, behavior: 'auto' }))
      );
    } finally {
      matchMediaSpy.mockRestore();
    }
  });
});

// fix/pickup-zip: when the typed pickup address changes to one with no ZIP,
// the ZIP read from the PREVIOUS address must not stay in use - it falls
// back to the student's saved ZIP, then to none. A 5-digit street number is
// never read as the ZIP.
describe('SmartBookingForm - pickup ZIP follows the typed address', () => {
  const pickupBox = () => screen.getByPlaceholderText(/enter pickup address/i);

  it('falls back to the student\'s saved ZIP when the new address has none, and searches with it', async () => {
    const user = userEvent.setup();
    findRankedAvailableSlots.mockResolvedValue({ slots: [SLOT], failedInstructors: [] });

    renderForm({ preselectedStudent: STUDENT }); // saved zipCode 90008
    expect(await screen.findByText('Zip code detected: 90008')).toBeInTheDocument();

    await user.clear(pickupBox());
    await user.type(pickupBox(), '12345 Poway Rd, Poway, CA 92064');
    expect(await screen.findByText('Zip code detected: 92064')).toBeInTheDocument();

    await user.clear(pickupBox());
    await user.type(pickupBox(), '999 Elm St, Poway');
    expect(await screen.findByText('Zip code detected: 90008')).toBeInTheDocument();
    expect(screen.queryByText('Zip code detected: 92064')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /find available instructors/i }));
    await waitFor(() =>
      expect(findRankedAvailableSlots).toHaveBeenCalledWith(expect.objectContaining({ pickupZip: '90008' }))
    );
  });

  it('shows no ZIP (and blocks the search) when neither the new address nor the student has one', async () => {
    const user = userEvent.setup();
    const studentNoZip = {
      ...STUDENT,
      zipCode: null,
      address: '12345 Poway Rd, Poway, CA 92064',
    } as unknown as Student;

    renderForm({ preselectedStudent: studentNoZip });
    expect(await screen.findByText('Zip code detected: 92064')).toBeInTheDocument();

    await user.clear(pickupBox());
    await user.type(pickupBox(), '10500 Main St, San Diego, CA');

    expect(await screen.findByText(/no zip code detected/i)).toBeInTheDocument();
    expect(screen.queryByText(/zip code detected: /i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /find available instructors/i })).toBeDisabled();
  });
});

describe('SmartBookingForm - pickup ZIP does not stick from the previous address', () => {
  it('drops the old address\'s ZIP when the new address has none (no street-number involved)', async () => {
    const user = userEvent.setup();
    renderForm({ preselectedStudent: STUDENT }); // saved zipCode 90008
    const box = () => screen.getByPlaceholderText(/enter pickup address/i);

    await user.clear(box());
    await user.type(box(), '20 Oak St, Los Angeles, CA 90010');
    expect(await screen.findByText('Zip code detected: 90010')).toBeInTheDocument();

    await user.clear(box());
    await user.type(box(), '20 Oak St, Los Angeles');
    expect(await screen.findByText('Zip code detected: 90008')).toBeInTheDocument();
  });
});
