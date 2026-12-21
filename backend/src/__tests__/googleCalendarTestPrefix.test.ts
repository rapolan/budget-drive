import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

// Staging marks every Google Calendar event it writes with "[TEST] "
// (feat/staging-env); production writes exactly what it always has.

vi.mock('../config/database', () => ({ query: mockQuery }));

const mockGetConnectionRow = vi.fn();
const mockGetAuthenticatedClient = vi.fn();
vi.mock('../services/googleCalendarService', () => ({
  // §93: the sync asks for an ACTIVE instructor's connection.
  getSyncableConnectionRow: mockGetConnectionRow,
  getAuthenticatedClient: mockGetAuthenticatedClient,
  GOOGLE_API_TIMEOUT_MS: 10_000,
}));

const mockEventsInsert = vi.fn();
const mockEventsUpdate = vi.fn();
vi.mock('@googleapis/calendar', () => ({
  calendar: vi.fn(() => ({ events: { insert: mockEventsInsert, update: mockEventsUpdate } })),
}));

const TENANT_ID = 'tenant-abc';
const INSTRUCTOR_ID = 'instructor-1';
const LESSON_ID = 'd290f1ee-6c54-4b01-90e6-d701748f0851';

const connectionRow = {
  id: 'conn-1',
  tenantId: TENANT_ID,
  instructorId: INSTRUCTOR_ID,
  googleCalendarId: 'google-cal-1',
  encryptedAccessToken: 'v1.a.b.c',
  encryptedRefreshToken: 'v1.d.e.f',
  accessTokenExpiresAt: new Date(),
  lastSyncAt: null,
  lastSyncError: null,
  connectedAt: new Date(),
  updatedAt: new Date(),
};

const lessonRow = {
  id: LESSON_ID,
  date: '2026-03-15',
  start_time: '14:00:00',
  end_time: '16:00:00',
  lesson_type: 'behind_wheel',
  status: 'scheduled',
  pickup_address: '123 Main St',
  notes: null,
  duration: 120,
  lesson_number: 3,
  student_id: 'student-1',
  enrollment_id: 'enrollment-1',
  student_name: 'Jane Doe',
  student_phone: '555-0100',
  student_date_of_birth: null,
  emergency_contact_phone: null,
};

async function syncOnce(insertFails409 = false): Promise<{ insertSummary: string; updateSummary?: string }> {
  mockGetConnectionRow.mockResolvedValueOnce(connectionRow);
  // Routed by SQL: the lesson load, the school's settings, and empty
  // results for the extras (guardians, progress, previous note) and writes.
  mockQuery.mockImplementation(async (sql: string) => {
    if (/FROM tenant_settings/.test(sql)) return queryResult([{ timezone: 'America/Los_Angeles' }]);
    if (/JOIN students s/.test(sql)) return queryResult([lessonRow]);
    return queryResult([]);
  });
  if (insertFails409) {
    mockEventsInsert.mockRejectedValueOnce(Object.assign(new Error('exists'), { status: 409 }));
    mockEventsUpdate.mockResolvedValueOnce({ data: {} });
  } else {
    mockEventsInsert.mockResolvedValueOnce({ data: { id: 'ok' } });
  }
  const { syncLessonToGoogle } = await import('../services/googleCalendarSyncService');
  await syncLessonToGoogle(LESSON_ID, INSTRUCTOR_ID, TENANT_ID);
  return {
    insertSummary: mockEventsInsert.mock.calls[0][0].requestBody.summary,
    updateSummary: mockEventsUpdate.mock.calls[0]?.[0].requestBody.summary,
  };
}

describe('Google Calendar events: "[TEST] " title prefix in staging only', () => {
  const original = process.env.APP_ENV;
  beforeEach(() => {
    resetMockQuery();
    mockGetConnectionRow.mockReset();
    mockGetAuthenticatedClient.mockReset().mockResolvedValue({});
    mockEventsInsert.mockReset();
    mockEventsUpdate.mockReset();
  });
  afterEach(() => {
    if (original === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = original;
  });

  it('production (APP_ENV unset): the title is unchanged, no prefix', async () => {
    delete process.env.APP_ENV;
    const { insertSummary } = await syncOnce();
    expect(insertSummary).toContain('Jane Doe');
    expect(insertSummary.startsWith('[TEST]')).toBe(false);
  });

  it('production (APP_ENV=production): no prefix', async () => {
    process.env.APP_ENV = 'production';
    const { insertSummary } = await syncOnce();
    expect(insertSummary.startsWith('[TEST]')).toBe(false);
  });

  it('staging: a new event starts with "[TEST] "', async () => {
    process.env.APP_ENV = 'staging';
    const { insertSummary } = await syncOnce();
    expect(insertSummary.startsWith('[TEST] ')).toBe(true);
    expect(insertSummary).toContain('Jane Doe');
  });

  it('staging: an update of an existing event keeps "[TEST] " (once)', async () => {
    process.env.APP_ENV = 'staging';
    const { updateSummary } = await syncOnce(true);
    expect(updateSummary!.startsWith('[TEST] ')).toBe(true);
    expect(updateSummary!.startsWith('[TEST] [TEST]')).toBe(false);
  });
});
