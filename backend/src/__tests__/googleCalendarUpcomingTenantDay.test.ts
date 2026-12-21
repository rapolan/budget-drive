/**
 * "Upcoming lessons" for the Google Calendar backfill/resync
 * (syncAllUpcomingLessonsForInstructor) start at the SCHOOL's today
 * (utils/tenantTime.ts), never the database's UTC CURRENT_DATE
 * (fix/google-sync-tenant-today, docs/ARCHITECTURE.md section 90).
 *
 * The mocked database applies the query's own date filter to a fixed set of
 * lessons: `CURRENT_DATE` is the UTC date of the (fake) clock, exactly what
 * Postgres would use on a UTC server; a date parameter is used as given.
 * Which lessons were synced is read from the lesson ids the per-lesson sync
 * looks up. Run under TZ=UTC and TZ=America/Los_Angeles: the result must not
 * depend on the machine's timezone.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

const mockGetConnectionRow = vi.fn();
vi.mock('../services/googleCalendarService', () => ({
  // §93: the sync asks for an ACTIVE instructor's connection.
  getSyncableConnectionRow: mockGetConnectionRow,
  getAuthenticatedClient: vi.fn(),
  GOOGLE_API_TIMEOUT_MS: 10_000,
}));

const syncedLessonIds: string[] = [];
vi.mock('../services/calendarFeedService', () => ({
  getLessonForCalendarEvent: vi.fn(async (lessonId: string) => {
    syncedLessonIds.push(lessonId);
    return null; // stop the per-lesson sync here: only WHICH lessons matters
  }),
  buildLessonEventContent: vi.fn(),
}));

vi.mock('@googleapis/calendar', () => ({ calendar: vi.fn() }));

const TENANT_ID = 'tenant-abc';
const INSTRUCTOR_ID = 'instructor-1';

interface FakeLesson {
  id: string;
  date: string; // the lesson's calendar date, in the school's timezone
}

let schoolTimezone = 'America/Los_Angeles';
let lessons: FakeLesson[] = [];
const upcomingCutoffs: string[] = [];

function routeQueries() {
  mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (/FROM tenant_settings/.test(sql)) {
      return queryResult([{ tenant_id: TENANT_ID, timezone: schoolTimezone }]);
    }
    if (/FROM lessons/.test(sql) && /status = 'scheduled'/.test(sql)) {
      let cutoff: string;
      if (/CURRENT_DATE/.test(sql)) {
        cutoff = new Date().toISOString().slice(0, 10); // Postgres on a UTC server
      } else {
        const dateParam = params.find((p) => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p));
        if (typeof dateParam !== 'string') throw new Error(`no date cutoff in upcoming-lessons query: ${sql}`);
        cutoff = dateParam;
      }
      upcomingCutoffs.push(cutoff);
      return queryResult(lessons.filter((l) => l.date >= cutoff).sort((a, b) => a.date.localeCompare(b.date)).map((l) => ({ id: l.id })));
    }
    return queryResult([]);
  });
}

async function runBackfill(): Promise<string[]> {
  syncedLessonIds.length = 0;
  upcomingCutoffs.length = 0;
  const { syncAllUpcomingLessonsForInstructor } = await import('../services/googleCalendarSyncService');
  await syncAllUpcomingLessonsForInstructor(INSTRUCTOR_ID, TENANT_ID);
  return [...syncedLessonIds];
}

beforeEach(() => {
  resetMockQuery();
  routeQueries();
  mockGetConnectionRow.mockReset();
  mockGetConnectionRow.mockResolvedValue({ id: 'conn-1', tenantId: TENANT_ID, instructorId: INSTRUCTOR_ID, googleCalendarId: 'cal-1' });
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Google Calendar backfill/resync: "upcoming" starts at the school\'s today', () => {
  it('at 5 pm Pacific (01:00 UTC the next day) a lesson later today in Pacific time is still synced', async () => {
    schoolTimezone = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-12-20T01:00:00Z')); // Sat Dec 19, 17:00 PST
    lessons = [
      { id: 'yesterday', date: '2026-12-18' },
      { id: 'later-today-6pm', date: '2026-12-19' },
      { id: 'tomorrow', date: '2026-12-20' },
    ];

    const synced = await runBackfill();

    expect(synced).toEqual(['later-today-6pm', 'tomorrow']);
  });

  it("at 5 pm Pacific the query's today is the Pacific date (Dec 19), not UTC's (Dec 20)", async () => {
    schoolTimezone = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-12-20T01:00:00Z'));
    lessons = [{ id: 'tomorrow', date: '2026-12-20' }];

    await runBackfill();

    expect(upcomingCutoffs).toEqual(['2026-12-19']);
  });

  it("a school ahead of UTC: just after midnight in Auckland, yesterday's lessons there are not synced as upcoming", async () => {
    schoolTimezone = 'Pacific/Auckland';
    vi.setSystemTime(new Date('2026-12-19T11:30:00Z')); // Sun Dec 20, 00:30 NZDT; UTC is still Dec 19
    lessons = [
      { id: 'yesterday-in-auckland', date: '2026-12-19' },
      { id: 'today-in-auckland', date: '2026-12-20' },
    ];

    const synced = await runBackfill();

    expect(synced).toEqual(['today-in-auckland']);
    expect(upcomingCutoffs).toEqual(['2026-12-20']);
  });

  it('in the morning, when Pacific and UTC agree on the date, today and later are synced as before', async () => {
    schoolTimezone = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-12-19T17:00:00Z')); // Dec 19, 09:00 PST
    lessons = [
      { id: 'yesterday', date: '2026-12-18' },
      { id: 'today', date: '2026-12-19' },
      { id: 'tomorrow', date: '2026-12-20' },
    ];

    expect(await runBackfill()).toEqual(['today', 'tomorrow']);
  });

  it('a school with no timezone set uses the app default (America/Los_Angeles)', async () => {
    schoolTimezone = null as unknown as string;
    vi.setSystemTime(new Date('2026-12-20T01:00:00Z'));
    lessons = [{ id: 'later-today', date: '2026-12-19' }];

    expect(await runBackfill()).toEqual(['later-today']);
  });

  it('reads only this school\'s settings and this instructor\'s lessons', async () => {
    schoolTimezone = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2026-12-20T01:00:00Z'));
    lessons = [];

    await runBackfill();

    const settingsCall = mockQuery.mock.calls.find(([sql]) => /FROM tenant_settings/.test(sql));
    expect(settingsCall?.[1]).toEqual([TENANT_ID]);
    const lessonsCall = mockQuery.mock.calls.find(([sql]) => /FROM lessons/.test(sql));
    expect(lessonsCall?.[0]).toMatch(/instructor_id = \$1 AND tenant_id = \$2/);
    expect(lessonsCall?.[1]).toEqual(expect.arrayContaining([INSTRUCTOR_ID, TENANT_ID]));
  });
});
