import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * docs/ARCHITECTURE.md §93:
 *  - a student's upcoming events are re-synced for every instructor who
 *    teaches them (each lesson to its own instructor's calendar);
 *  - Google Calendar is never written for an instructor who is not active
 *    (instructor not active, or no active login).
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

const mockGetConnectionRow = vi.fn();
const mockGetSyncableConnectionRow = vi.fn();
const mockGetAuthenticatedClient = vi.fn();
vi.mock('../services/googleCalendarService', () => ({
  getConnectionRow: (...a: unknown[]) => mockGetConnectionRow(...a),
  getSyncableConnectionRow: (...a: unknown[]) => mockGetSyncableConnectionRow(...a),
  getAuthenticatedClient: (...a: unknown[]) => mockGetAuthenticatedClient(...a),
  GOOGLE_API_TIMEOUT_MS: 10_000,
}));

const mockEventsInsert = vi.fn();
const mockEventsUpdate = vi.fn();
const mockEventsDelete = vi.fn();
vi.mock('@googleapis/calendar', () => ({
  calendar: vi.fn(() => ({ events: { insert: mockEventsInsert, update: mockEventsUpdate, delete: mockEventsDelete } })),
}));

const TENANT_ID = 'tenant-1';
const STUDENT_ID = 'student-1';

function connection(instructorId: string) {
  return {
    id: `conn-${instructorId}`,
    tenantId: TENANT_ID,
    instructorId,
    googleCalendarId: `cal-${instructorId}`,
    encryptedAccessToken: 'x',
    encryptedRefreshToken: 'y',
    accessTokenExpiresAt: new Date(),
    lastSyncAt: null,
    lastSyncError: null,
    connectedAt: new Date(),
    updatedAt: new Date(),
  };
}

beforeEach(() => {
  resetMockQuery();
  mockGetConnectionRow.mockReset();
  mockGetSyncableConnectionRow.mockReset();
  mockGetAuthenticatedClient.mockReset().mockResolvedValue({});
  mockEventsInsert.mockReset();
  mockEventsUpdate.mockReset();
  mockEventsDelete.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('never writes to a non-active instructor\'s calendar', () => {
  it('a connection exists but the instructor is not active: no Google write, no lesson lookup', async () => {
    // The plain connection row exists (e.g. a disconnect that failed), but
    // the active-instructor lookup finds nothing.
    mockGetConnectionRow.mockResolvedValue(connection('instructor-a'));
    mockGetSyncableConnectionRow.mockResolvedValue(null);
    mockQuery.mockResolvedValue(queryResult([]));

    const { syncLessonToGoogle, removeLessonEventFromInstructorCalendar } = await import('../services/googleCalendarSyncService');
    await syncLessonToGoogle('lesson-1', 'instructor-a', TENANT_ID);
    await removeLessonEventFromInstructorCalendar('lesson-1', 'instructor-a', TENANT_ID);

    expect(mockGetSyncableConnectionRow).toHaveBeenCalledWith('instructor-a', TENANT_ID);
    expect(mockEventsInsert).not.toHaveBeenCalled();
    expect(mockEventsUpdate).not.toHaveBeenCalled();
    expect(mockEventsDelete).not.toHaveBeenCalled();
    expect(mockGetAuthenticatedClient).not.toHaveBeenCalled();
  });
});

describe('resyncStudentUpcomingLessons', () => {
  it('syncs each upcoming scheduled lesson of the student to its own instructor, from the school\'s today', async () => {
    vi.useFakeTimers();
    // 5 pm Pacific on Dec 21 = 01:00 UTC Dec 22.
    vi.setSystemTime(new Date('2026-12-22T01:00:00Z'));
    mockQuery
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // school settings
      .mockResolvedValueOnce(
        queryResult([
          { id: 'lesson-a', instructor_id: 'instructor-a' },
          { id: 'lesson-b', instructor_id: 'instructor-b' },
        ])
      ); // upcoming lessons
    mockGetSyncableConnectionRow.mockResolvedValue(null); // short-circuit each per-lesson sync

    const { resyncStudentUpcomingLessons } = await import('../services/googleCalendarSyncService');
    await resyncStudentUpcomingLessons(TENANT_ID, STUDENT_ID);

    const [sql, params] = mockQuery.mock.calls[1];
    expect(String(sql)).toMatch(/status = 'scheduled'/);
    expect(String(sql)).toMatch(/tenant_id = \$1/);
    expect(params).toEqual([TENANT_ID, STUDENT_ID, '2026-12-21']);
    expect(mockGetSyncableConnectionRow).toHaveBeenCalledWith('instructor-a', TENANT_ID);
    expect(mockGetSyncableConnectionRow).toHaveBeenCalledWith('instructor-b', TENANT_ID);
  });

  it('queued re-syncs for one student run one after another, never overlapping', async () => {
    let running = 0;
    let maxRunning = 0;
    mockQuery.mockImplementation(async (sql: string) => {
      if (/FROM tenant_settings/i.test(sql)) return queryResult([{ timezone: 'America/Los_Angeles' }]);
      return queryResult([{ id: 'lesson-a', instructor_id: 'instructor-a' }]);
    });
    mockGetSyncableConnectionRow.mockImplementation(async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return null;
    });

    const { queueStudentCalendarResync } = await import('../services/googleCalendarSyncService');
    await Promise.all([
      queueStudentCalendarResync(TENANT_ID, STUDENT_ID),
      queueStudentCalendarResync(TENANT_ID, STUDENT_ID),
      queueStudentCalendarResync(TENANT_ID, STUDENT_ID),
    ]);

    expect(mockGetSyncableConnectionRow).toHaveBeenCalledTimes(3);
    expect(maxRunning).toBe(1);
  });

  it('a failure is logged, never thrown', async () => {
    mockQuery.mockRejectedValue(new Error('db down'));
    const { queueStudentCalendarResync } = await import('../services/googleCalendarSyncService');
    await expect(queueStudentCalendarResync(TENANT_ID, STUDENT_ID)).resolves.toBeUndefined();
  });
});
