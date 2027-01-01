import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockQuery, resetMockQuery, queryResult, mockGetClient, mockClientQuery, resetMockClient, mockBookingGetClient } from './mocks/database';

/**
 * docs/ARCHITECTURE.md §93: completing, no-showing or cancelling a lesson,
 * and saving an after-lesson note, re-sync that student's upcoming events
 * (their progress and "Last lesson" note changed), fire-and-forget.
 */

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockGetClient }));
vi.mock('../services/extraLessons', () => import('./mocks/noExtraLessons'));

const mockValidateLessonBooking = vi.fn();
vi.mock('../services/schedulingService', () => ({
  validateLessonBooking: (...args: unknown[]) => mockValidateLessonBooking(...args),
}));

vi.mock('../services/lessonInviteService', () => ({
  default: { sendLessonInviteForLesson: vi.fn().mockResolvedValue(false) },
  sendLessonInviteForLesson: vi.fn().mockResolvedValue(false),
}));

const mockQueueStudentCalendarResync = vi.fn();
vi.mock('../services/googleCalendarSyncService', () => ({
  syncLessonToGoogle: vi.fn().mockResolvedValue(undefined),
  removeLessonEventFromInstructorCalendar: vi.fn().mockResolvedValue(undefined),
  queueStudentCalendarResync: (...args: unknown[]) => mockQueueStudentCalendarResync(...args),
}));

const TENANT_ID = 'tenant-1';
const STUDENT_ID = 'student-1';
const INSTRUCTOR_ID = 'instructor-1';
const LESSON_ID = 'lesson-1';

const lessonRow = (status: string) => ({
  id: LESSON_ID,
  tenant_id: TENANT_ID,
  student_id: STUDENT_ID,
  enrollment_id: 'enrollment-1',
  instructor_id: INSTRUCTOR_ID,
  status,
  start_time: '13:00:00',
  end_time: '15:00:00',
});

beforeEach(() => {
  resetMockQuery();
  resetMockClient();
  mockQueueStudentCalendarResync.mockReset().mockResolvedValue(undefined);
  mockValidateLessonBooking.mockReset().mockResolvedValue({ valid: true, conflicts: [] });
  vi.resetModules();
});

describe('student re-sync after a lesson changes status', () => {
  beforeEach(() => { mockGetClient.mockImplementation(mockBookingGetClient as never); });

  it('complete', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([lessonRow('scheduled')])) // the lesson as stored
      .mockResolvedValueOnce(queryResult([lessonRow('completed')])); // UPDATE ... RETURNING
    const { completeLesson } = await import('../services/lessonService');

    await completeLesson(LESSON_ID, TENANT_ID, 'user-1');

    expect(mockQueueStudentCalendarResync).toHaveBeenCalledWith(TENANT_ID, STUDENT_ID);
  });

  it('no-show', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([lessonRow('scheduled')]))
      .mockResolvedValueOnce(queryResult([lessonRow('no_show')]));
    mockQuery.mockResolvedValue(queryResult([]));
    const { noShowLesson } = await import('../services/lessonService');

    await noShowLesson(LESSON_ID, TENANT_ID, undefined);

    expect(mockQueueStudentCalendarResync).toHaveBeenCalledWith(TENANT_ID, STUDENT_ID);
  });

  it('cancel', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([lessonRow('scheduled')]))
      .mockResolvedValueOnce(queryResult([lessonRow('cancelled')]));
    mockQuery.mockResolvedValue(queryResult([]));
    const { cancelLesson } = await import('../services/lessonService');

    await cancelLesson(LESSON_ID, TENANT_ID, 'user-1');

    expect(mockQueueStudentCalendarResync).toHaveBeenCalledWith(TENANT_ID, STUDENT_ID);
  });

  it('a failing re-sync never fails the lesson change', async () => {
    mockQueueStudentCalendarResync.mockRejectedValue(new Error('boom'));
    mockQuery
      .mockResolvedValueOnce(queryResult([lessonRow('scheduled')]))
      .mockResolvedValueOnce(queryResult([lessonRow('completed')]));
    const { completeLesson } = await import('../services/lessonService');

    await expect(completeLesson(LESSON_ID, TENANT_ID, 'user-1')).resolves.toMatchObject({ id: LESSON_ID });
  });
});

/**
 * Moving a lesson (another date, another time, another instructor) changes
 * the order of the student's lessons, so their other events' "Lesson N",
 * progress and "Last lesson" lines may change too. Payloads are the real
 * ones: SmartBookingForm's reschedule (scheduleFields, no studentId) and
 * LessonDetailsPanel's details edit.
 */
describe('student re-sync after a lesson is moved (updateLesson)', () => {
  beforeEach(() => { mockGetClient.mockImplementation(mockBookingGetClient as never); });
  afterEach(() => { mockGetClient.mockReset(); });

  const existingRow = {
    ...lessonRow('scheduled'),
    vehicle_id: 'vehicle-1',
    existing_date_text: '2027-01-12',
    date: new Date('2027-01-12T00:00:00.000Z'),
  };

  /** SmartBookingForm/index.tsx handleConfirmBooking, reschedule branch. */
  const reschedulePayload = (over: Partial<Record<string, unknown>> = {}) => ({
    instructorId: INSTRUCTOR_ID,
    vehicleId: 'vehicle-1',
    date: '2027-01-12',
    startTime: '13:00:00',
    endTime: '15:00:00',
    duration: 120,
    pickupAddress: null,
    notes: undefined,
    ...over,
  });

  /** existing row, instructor check, vehicle check, timezone, UPDATE. */
  const queueReschedule = (updated: Record<string, unknown>) => {
    mockQuery
      .mockResolvedValueOnce(queryResult([existingRow]))
      .mockResolvedValueOnce(queryResult([{ id: updated.instructor_id ?? INSTRUCTOR_ID }]))
      .mockResolvedValueOnce(queryResult([{ id: 'vehicle-1' }]))
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]))
      .mockResolvedValueOnce(queryResult([{ ...existingRow, ...updated }]));
  };

  it('moved to another date: the student\'s upcoming events are re-synced', async () => {
    queueReschedule({ date: new Date('2027-01-19T00:00:00.000Z') });
    const { updateLesson } = await import('../services/lessonService');

    await updateLesson(LESSON_ID, TENANT_ID, reschedulePayload({ date: '2027-01-19' }) as never, 'user-1');

    expect(mockQueueStudentCalendarResync).toHaveBeenCalledWith(TENANT_ID, STUDENT_ID);
  });

  it('moved to another time on the same day: re-synced', async () => {
    queueReschedule({ start_time: '09:00:00', end_time: '11:00:00' });
    const { updateLesson } = await import('../services/lessonService');

    await updateLesson(LESSON_ID, TENANT_ID, reschedulePayload({ startTime: '09:00:00', endTime: '11:00:00' }) as never, 'user-1');

    expect(mockQueueStudentCalendarResync).toHaveBeenCalledWith(TENANT_ID, STUDENT_ID);
  });

  it('given to another instructor: re-synced', async () => {
    queueReschedule({ instructor_id: 'instructor-2' });
    const { updateLesson } = await import('../services/lessonService');

    await updateLesson(LESSON_ID, TENANT_ID, reschedulePayload({ instructorId: 'instructor-2' }) as never, 'user-1');

    expect(mockQueueStudentCalendarResync).toHaveBeenCalledWith(TENANT_ID, STUDENT_ID);
  });

  it('the same slot confirmed again (nothing moved): no re-sync', async () => {
    queueReschedule({});
    const { updateLesson } = await import('../services/lessonService');

    await updateLesson(LESSON_ID, TENANT_ID, reschedulePayload() as never, 'user-1');

    expect(mockQueueStudentCalendarResync).not.toHaveBeenCalled();
  });

  it('details edit (LessonDetailsPanel: cost, pickup, vehicle, note, lesson number): no re-sync', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([existingRow]))
      .mockResolvedValueOnce(queryResult([{ id: 'vehicle-1' }])) // vehicle check
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]))
      .mockResolvedValueOnce(queryResult([{ ...existingRow, notes: 'Bring glasses' }]));
    const { updateLesson } = await import('../services/lessonService');

    await updateLesson(
      LESSON_ID,
      TENANT_ID,
      { cost: 75, pickupAddress: null, vehicleId: 'vehicle-1', notes: 'Bring glasses', lessonNumber: 3 } as never,
      'user-1'
    );

    expect(mockQueueStudentCalendarResync).not.toHaveBeenCalled();
  });

  it('a failing re-sync never fails the move', async () => {
    mockQueueStudentCalendarResync.mockRejectedValue(new Error('boom'));
    queueReschedule({ date: new Date('2027-01-19T00:00:00.000Z') });
    const { updateLesson } = await import('../services/lessonService');

    await expect(
      updateLesson(LESSON_ID, TENANT_ID, reschedulePayload({ date: '2027-01-19' }) as never, 'user-1')
    ).resolves.toMatchObject({ id: LESSON_ID });
  });
});

describe('student re-sync after the after-lesson note is saved', () => {
  it('re-syncs the lesson\'s student after the note commits (not before, not on a refusal)', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // resolveTimezone
    mockClientQuery
      .mockResolvedValueOnce(queryResult([])) // BEGIN
      .mockResolvedValueOnce(
        queryResult([
          { instructor_id: INSTRUCTOR_ID, status: 'completed', instructor_note: null, within_window: true, student_id: STUDENT_ID },
        ])
      ) // SELECT ... FOR UPDATE
      .mockResolvedValueOnce(queryResult([])) // a version the table missed: none
      .mockResolvedValueOnce(queryResult([{ version: 1 }])) // INSERT the version
      .mockResolvedValueOnce(queryResult([])) // audit_log
      .mockResolvedValueOnce(queryResult([{ id: LESSON_ID, instructor_note: 'Lane changes next', instructor_note_updated_at: new Date() }])) // UPDATE
      .mockResolvedValueOnce(queryResult([])); // COMMIT
    const { writeInstructorNote } = await import('../services/lessonService');

    await writeInstructorNote(LESSON_ID, TENANT_ID, { userId: 'user-1', instructorId: INSTRUCTOR_ID }, 'Lane changes next');

    expect(mockQueueStudentCalendarResync).toHaveBeenCalledWith(TENANT_ID, STUDENT_ID);
    const commitOrder = mockClientQuery.mock.invocationCallOrder[6];
    expect(mockQueueStudentCalendarResync.mock.invocationCallOrder[0]).toBeGreaterThan(commitOrder);
  });

  it('a refused note (another instructor) re-syncs nothing', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));
    mockClientQuery
      .mockResolvedValueOnce(queryResult([])) // BEGIN
      .mockResolvedValueOnce(
        queryResult([{ instructor_id: 'someone-else', status: 'completed', instructor_note: null, within_window: true, student_id: STUDENT_ID }])
      )
      .mockResolvedValueOnce(queryResult([])); // ROLLBACK
    const { writeInstructorNote } = await import('../services/lessonService');

    await expect(
      writeInstructorNote(LESSON_ID, TENANT_ID, { userId: 'user-1', instructorId: INSTRUCTOR_ID }, 'x')
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mockQueueStudentCalendarResync).not.toHaveBeenCalled();
  });
});
