import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockQuery, resetMockQuery, queryResult, mockGetClient, mockClientQuery, resetMockClient } from './mocks/database';

/**
 * docs/ARCHITECTURE.md §93: completing, no-showing or cancelling a lesson,
 * and saving an after-lesson note, re-sync that student's upcoming events
 * (their progress and "Last lesson" note changed), fire-and-forget.
 */

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockGetClient }));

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
  vi.resetModules();
});

describe('student re-sync after a lesson changes status', () => {
  it('complete', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([lessonRow('scheduled')])) // getLessonById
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
      .mockResolvedValueOnce(queryResult([{ id: LESSON_ID, instructor_note: 'Lane changes next', instructor_note_updated_at: new Date() }])) // UPDATE
      .mockResolvedValueOnce(queryResult([])) // audit_log
      .mockResolvedValueOnce(queryResult([])); // COMMIT
    const { writeInstructorNote } = await import('../services/lessonService');

    await writeInstructorNote(LESSON_ID, TENANT_ID, { userId: 'user-1', instructorId: INSTRUCTOR_ID }, 'Lane changes next');

    expect(mockQueueStudentCalendarResync).toHaveBeenCalledWith(TENANT_ID, STUDENT_ID);
    const commitOrder = mockClientQuery.mock.invocationCallOrder[4];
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
