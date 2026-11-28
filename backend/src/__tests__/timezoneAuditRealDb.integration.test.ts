import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof for the timezone-audit's top-3 fixed sites, plus
 * DST coverage - the 24-HOUR CANCELLATION-FEE WINDOW
 * (lessonService.cancelLesson), the SCHEDULING-CONFLICT CHECK
 * (schedulingService's lessonsByInstructorDate/studentLessonsByDate maps,
 * and lessonService.updateLesson's date-merge that feeds the same check),
 * and the ICS/Google CALENDAR EVENT builder
 * (calendarFeedService.buildLessonEventContent, shared by both
 * generateICSFeed and googleCalendarSyncService.ts).
 *
 * Root cause (see docs/ARCHITECTURE.md's timezone-audit section for the
 * full writeup): all three sites used to derive a lesson's calendar date
 * via `row.date instanceof Date ? row.date.toISOString().split('T')[0] :
 * ...`, justified by a comment claiming "a Date instance from pg is
 * always UTC midnight of that calendar date." That premise was disproven
 * by direct probe during payments-dates-and-cards: pg actually parses a
 * plain `date` column at midnight in the NODE PROCESS's own local time,
 * not UTC - under a hostile process TZ, this can shift the derived date
 * by a full day. Fixed by casting `date::text` directly in the SQL
 * itself, so pg never parses the value into a JS Date at all.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file in this repo.
 *
 * To run locally against a real Postgres instance (must already have all
 * migrations applied - run `npm run migrate` against it first):
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
 *     npx vitest run src/__tests__/timezoneAuditRealDb.integration.test.ts
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const TENANT_TIMEZONE = 'America/Los_Angeles';

function parseDbUrl(url: string) {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
}

describe('real-Postgres: timezone-audit top-3 fixes (24h fee window, scheduling conflicts, ICS/Google events)', () => {
  let pool: Pool;
  let lessonService: typeof import('../services/lessonService');
  let schedulingService: typeof import('../services/schedulingService');
  let calendarFeedService: typeof import('../services/calendarFeedService');

  let realTenantId: string;
  let instructorId: string;
  let vehicleId: string;
  let studentId: string;
  let enrollmentId: string;
  let adminUserId: string;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    const dbEnv = parseDbUrl(TEST_DATABASE_URL);
    Object.assign(process.env, dbEnv);

    vi.resetModules();
    lessonService = await import('../services/lessonService');
    schedulingService = await import('../services/schedulingService');
    calendarFeedService = await import('../services/calendarFeedService');

    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const tenantResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Timezone Audit Test School', $1, 'timezone-audit-test@example.com', 'active', 'basic')
       RETURNING id`,
      [`timezone-audit-test-${Date.now()}`]
    );
    realTenantId = tenantResult.rows[0].id;

    // No tenant_settings row is inserted explicitly - resolveTenantTimezone
    // falls back to DEFAULT_TENANT_TIMEZONE ('America/Los_Angeles') when
    // unset, which is deliberately NOT UTC, so these tests prove the
    // TENANT-LOCAL resolution (not just "is it UTC-safe").
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone)
       VALUES ($1, 'Timezone Audit Test School', $2)`,
      [realTenantId, TENANT_TIMEZONE]
    );

    const userResult = await pool.query(
      `INSERT INTO users (email, password_hash, full_name)
       VALUES ($1, $2, 'Test Admin')
       RETURNING id`,
      [`timezone-audit-admin-${Date.now()}@example.com`, '$2b$10$' + 'x'.repeat(53)]
    );
    adminUserId = userResult.rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status)
       VALUES ($1, $2, 'admin', 'active')`,
      [adminUserId, realTenantId]
    );

    const instructorResult = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
       VALUES ($1, 'Timezone Audit Instructor', $2, '555-0100', CURRENT_DATE, 'active', '92101')
       RETURNING id`,
      [realTenantId, `instructor-tz-audit-${Date.now()}@example.com`]
    );
    instructorId = instructorResult.rows[0].id;

    // Every day of the week available, wide open - these tests only
    // check date resolution, never availability-window edge cases.
    for (let day = 0; day <= 6; day++) {
      await pool.query(
        `INSERT INTO instructor_availability (instructor_id, tenant_id, day_of_week, start_time, end_time, is_active, max_students)
         VALUES ($1, $2, $3, '00:00:00', '23:59:00', true, 10)`,
        [instructorId, realTenantId, day]
      );
    }

    const vehicleResult = await pool.query(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, CURRENT_DATE + INTERVAL '1 year', CURRENT_DATE + INTERVAL '1 year', 'active')
       RETURNING id`,
      [realTenantId, `TZA-${Date.now() % 1000000}`]
    );
    vehicleId = vehicleResult.rows[0].id;

    const studentResult = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth, zip_code)
       VALUES ($1, 'Timezone Audit Student', 'Timezone', 'Student', '1995-01-01', '92101')
       RETURNING id`,
      [realTenantId]
    );
    studentId = studentResult.rows[0].id;

    const enrollmentResult = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
       VALUES ($1, $2, 'driver_training', 'active', 30)
       RETURNING id`,
      [realTenantId, studentId]
    );
    enrollmentId = enrollmentResult.rows[0].id;
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    if (realTenantId) {
      await pool.query('DELETE FROM fee_flags WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM students WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM vehicles WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM instructors WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM tenant_settings WHERE tenant_id = $1', [realTenantId]);
    }
    if (adminUserId) {
      await pool.query('DELETE FROM users WHERE id = $1', [adminUserId]);
    }
    if (realTenantId) await pool.query('DELETE FROM tenants WHERE id = $1', [realTenantId]);
    await pool.end();
  });

  afterEach(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM fee_flags WHERE tenant_id = $1', [realTenantId]);
    await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [realTenantId]);
  });

  async function makeLesson(date: string, startTime: string, endTime: string, status = 'scheduled') {
    const result = await pool.query(
      `INSERT INTO lessons (tenant_id, instructor_id, vehicle_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 60, 'behind_wheel', 50, $8, 1)
       RETURNING id`,
      [realTenantId, instructorId, vehicleId, enrollmentId, date, startTime, endTime, status]
    );
    return result.rows[0].id as string;
  }

  // Hours chosen to straddle the UTC-vs-America/Los_Angeles calendar-day
  // boundary - a test that only used hours where both zones agree could
  // pass even with the bug still present.
  const HOSTILE_HOURS: [string, string][] = [
    ['02:00 UTC', '2026-11-27T02:00:00.000Z'],
    ['09:30 UTC', '2026-11-27T09:30:00.000Z'],
    ['10:30 UTC', '2026-11-27T10:30:00.000Z'],
    ['16:50 UTC', '2026-11-27T16:50:00.000Z'],
    ['23:50 UTC', '2026-11-27T23:50:00.000Z'],
  ];

  describe('24-hour cancellation-fee window (lessonService.cancelLesson)', () => {
    it.each(HOSTILE_HOURS)(
      'creates a fee flag for a lesson 5 tenant-local hours from a faked "now", at %s, under a hostile process TZ',
      async (_label, fakeInstant) => {
        if (!TEST_DATABASE_URL) return;
        const originalTZ = process.env.TZ;
        process.env.TZ = 'Pacific/Kiritimati'; // UTC+14 - far ahead of America/Los_Angeles
        vi.useFakeTimers();
        vi.setSystemTime(new Date(fakeInstant));
        try {
          // Lesson starts 5 tenant-local hours from the faked "now" -
          // inside the default 24h window. The lesson's date/time are
          // resolved in the TENANT's own timezone via the same
          // zonedWallClockToUtc the service itself uses, so this is
          // correct regardless of the faked instant's own UTC calendar
          // date.
          const { tenantToday, formatInTenantZone } = await import('../utils/tenantTime');
          const nowPlus5h = new Date(Date.now() + 5 * 60 * 60 * 1000);
          const lessonDate = tenantToday(TENANT_TIMEZONE, nowPlus5h);
          const lessonStartTime = formatInTenantZone(nowPlus5h, TENANT_TIMEZONE, 'HH:mm:ss');
          const lessonEndTime = formatInTenantZone(
            new Date(nowPlus5h.getTime() + 60 * 60 * 1000),
            TENANT_TIMEZONE,
            'HH:mm:ss'
          );

          const lessonId = await makeLesson(lessonDate, lessonStartTime, lessonEndTime);

          await lessonService.cancelLesson(lessonId, realTenantId, adminUserId);

          const flagResult = await pool.query(
            `SELECT * FROM fee_flags WHERE tenant_id = $1 AND lesson_id = $2`,
            [realTenantId, lessonId]
          );
          expect(flagResult.rows).toHaveLength(1);
          expect(flagResult.rows[0].reason).toBe('Late cancellation');
        } finally {
          vi.useRealTimers();
          process.env.TZ = originalTZ;
        }
      }
    );

    it.each(HOSTILE_HOURS)(
      'creates NO fee flag for a lesson 48 tenant-local hours from a faked "now" (outside the window), at %s',
      async (_label, fakeInstant) => {
        if (!TEST_DATABASE_URL) return;
        const originalTZ = process.env.TZ;
        process.env.TZ = 'Pacific/Kiritimati';
        vi.useFakeTimers();
        vi.setSystemTime(new Date(fakeInstant));
        try {
          const { tenantToday, formatInTenantZone } = await import('../utils/tenantTime');
          const nowPlus48h = new Date(Date.now() + 48 * 60 * 60 * 1000);
          const lessonDate = tenantToday(TENANT_TIMEZONE, nowPlus48h);
          const lessonStartTime = formatInTenantZone(nowPlus48h, TENANT_TIMEZONE, 'HH:mm:ss');
          const lessonEndTime = formatInTenantZone(
            new Date(nowPlus48h.getTime() + 60 * 60 * 1000),
            TENANT_TIMEZONE,
            'HH:mm:ss'
          );

          const lessonId = await makeLesson(lessonDate, lessonStartTime, lessonEndTime);

          await lessonService.cancelLesson(lessonId, realTenantId, adminUserId);

          const flagResult = await pool.query(
            `SELECT * FROM fee_flags WHERE tenant_id = $1 AND lesson_id = $2`,
            [realTenantId, lessonId]
          );
          expect(flagResult.rows).toHaveLength(0);
        } finally {
          vi.useRealTimers();
          process.env.TZ = originalTZ;
        }
      }
    );

    // DST: spring-forward (2026-03-08) and fall-back (2026-11-01) in
    // America/Los_Angeles - a lesson at a normal hour (9am) on either
    // transition day sits at a DIFFERENT UTC offset than the day before/
    // after, so the fee-window math must still land correctly inside the
    // 24h boundary.
    it.each([
      ['spring-forward day (2026-03-08)', '2026-03-08'],
      ['fall-back day (2026-11-01)', '2026-11-01'],
    ])('creates a fee flag for a lesson inside the window on the DST transition day: %s', async (_label, dstDate) => {
      if (!TEST_DATABASE_URL) return;
      const originalTZ = process.env.TZ;
      process.env.TZ = 'UTC';
      vi.useFakeTimers();
      // "Now" is 5 hours (tenant-local) before the lesson, in real UTC
      // terms relative to the DST date's own actual offset.
      const { zonedWallClockToUtc } = await import('../utils/tenantTime');
      const lessonStartInstant = zonedWallClockToUtc(dstDate, '09:00', TENANT_TIMEZONE);
      const fakeNow = new Date(lessonStartInstant.getTime() - 5 * 60 * 60 * 1000);
      vi.setSystemTime(fakeNow);
      try {
        const lessonId = await makeLesson(dstDate, '09:00:00', '10:00:00');

        await lessonService.cancelLesson(lessonId, realTenantId, adminUserId);

        const flagResult = await pool.query(
          `SELECT * FROM fee_flags WHERE tenant_id = $1 AND lesson_id = $2`,
          [realTenantId, lessonId]
        );
        expect(flagResult.rows).toHaveLength(1);
      } finally {
        vi.useRealTimers();
        process.env.TZ = originalTZ;
      }
    });
  });

  describe('scheduling-conflict check (schedulingService + lessonService.updateLesson)', () => {
    it.each(HOSTILE_HOURS)(
      'findAvailableSlots correctly treats an existing lesson as occupying its own tenant-local day, at %s, under a hostile process TZ',
      async (_label, fakeInstant) => {
        if (!TEST_DATABASE_URL) return;
        const originalTZ = process.env.TZ;
        process.env.TZ = 'Pacific/Kiritimati';
        vi.useFakeTimers();
        vi.setSystemTime(new Date(fakeInstant));
        try {
          const lessonDate = '2026-12-10';
          await makeLesson(lessonDate, '10:00:00', '11:00:00');

          // Search for a slot that overlaps the existing lesson's own
          // time - must be rejected as a conflict only if the existing
          // lesson's date was resolved correctly; a day-shifted dateKey
          // would file it under the wrong day and silently miss the
          // conflict.
          const { zonedWallClockToUtc } = await import('../utils/tenantTime');
          const startDate = zonedWallClockToUtc(lessonDate, '00:00', TENANT_TIMEZONE);
          const endDate = zonedWallClockToUtc(lessonDate, '00:00', TENANT_TIMEZONE);

          const slots = await schedulingService.findAvailableSlots({
            tenantId: realTenantId,
            instructorId,
            startDate,
            endDate,
            duration: 60,
            timezone: TENANT_TIMEZONE,
          });

          const conflictingSlot = slots.find((s) => s.startTimeLocal === '10:00' && s.endTimeLocal === '11:00');
          expect(conflictingSlot).toBeUndefined();
        } finally {
          vi.useRealTimers();
          process.env.TZ = originalTZ;
        }
      }
    );

    it.each(HOSTILE_HOURS)(
      'updateLesson correctly re-validates a conflict against another lesson on the SAME tenant-local day, at %s',
      async (_label, fakeInstant) => {
        if (!TEST_DATABASE_URL) return;
        const originalTZ = process.env.TZ;
        process.env.TZ = 'Pacific/Kiritimati';
        vi.useFakeTimers();
        vi.setSystemTime(new Date(fakeInstant));
        try {
          const lessonDate = '2026-12-11';
          // An existing lesson occupying 14:00-15:00 that day.
          await makeLesson(lessonDate, '14:00:00', '15:00:00');
          // A second lesson, elsewhere in the day, that we'll try to move
          // into the first lesson's slot via updateLesson.
          const movableLessonId = await makeLesson(lessonDate, '08:00:00', '09:00:00');

          await expect(
            lessonService.updateLesson(movableLessonId, realTenantId, {
              // Lesson.date is typed as Date, but every real caller sends
              // a plain YYYY-MM-DD string in practice (see lessonService.ts's
              // own comments on this exact mismatch) - cast narrowly here
              // rather than casting the whole payload to any.
              date: lessonDate as unknown as Date,
              startTime: '14:00',
              endTime: '15:00',
            })
          ).rejects.toMatchObject({ statusCode: 409 });
        } finally {
          vi.useRealTimers();
          process.env.TZ = originalTZ;
        }
      }
    );

    it.each([
      ['spring-forward day (2026-03-08)', '2026-03-08'],
      ['fall-back day (2026-11-01)', '2026-11-01'],
    ])('detects a same-day conflict correctly on the DST transition day: %s', async (_label, dstDate) => {
      if (!TEST_DATABASE_URL) return;
      await makeLesson(dstDate, '09:00:00', '10:00:00');

      const { zonedWallClockToUtc } = await import('../utils/tenantTime');
      const startDate = zonedWallClockToUtc(dstDate, '00:00', TENANT_TIMEZONE);
      const endDate = zonedWallClockToUtc(dstDate, '00:00', TENANT_TIMEZONE);

      const slots = await schedulingService.findAvailableSlots({
        tenantId: realTenantId,
        instructorId,
        startDate,
        endDate,
        duration: 60,
        timezone: TENANT_TIMEZONE,
      });

      const conflictingSlot = slots.find((s) => s.startTimeLocal === '09:00' && s.endTimeLocal === '10:00');
      expect(conflictingSlot).toBeUndefined();
    });
  });

  describe('ICS/Google Calendar event builder (calendarFeedService.buildLessonEventContent)', () => {
    it.each(HOSTILE_HOURS)(
      'resolves an 8:00 AM tenant-local lesson to the correct UTC instant, at %s, under a hostile process TZ',
      async (_label, fakeInstant) => {
        if (!TEST_DATABASE_URL) return;
        const originalTZ = process.env.TZ;
        process.env.TZ = 'Pacific/Kiritimati';
        vi.useFakeTimers();
        vi.setSystemTime(new Date(fakeInstant));
        try {
          const lessonDate = '2026-12-12';
          const lessonId = await makeLesson(lessonDate, '08:00:00', '09:30:00');

          const row = await calendarFeedService.getLessonForCalendarEvent(lessonId, realTenantId);
          expect(row).not.toBeNull();
          const content = calendarFeedService.buildLessonEventContent(row!, TENANT_TIMEZONE);

          const { zonedWallClockToUtc } = await import('../utils/tenantTime');
          const expectedStart = zonedWallClockToUtc(lessonDate, '08:00', TENANT_TIMEZONE);
          const expectedEnd = zonedWallClockToUtc(lessonDate, '09:30', TENANT_TIMEZONE);
          expect(content.startInstant.toISOString()).toBe(expectedStart.toISOString());
          expect(content.endInstant.toISOString()).toBe(expectedEnd.toISOString());
        } finally {
          vi.useRealTimers();
          process.env.TZ = originalTZ;
        }
      }
    );

    it.each(HOSTILE_HOURS)(
      'resolves an 11:30 PM tenant-local lesson (near the tenant-local midnight boundary) to the correct UTC instant, at %s',
      async (_label, fakeInstant) => {
        if (!TEST_DATABASE_URL) return;
        const originalTZ = process.env.TZ;
        process.env.TZ = 'Pacific/Kiritimati';
        vi.useFakeTimers();
        vi.setSystemTime(new Date(fakeInstant));
        try {
          const lessonDate = '2026-12-13';
          const lessonId = await makeLesson(lessonDate, '23:30:00', '23:59:00');

          const row = await calendarFeedService.getLessonForCalendarEvent(lessonId, realTenantId);
          expect(row).not.toBeNull();
          const content = calendarFeedService.buildLessonEventContent(row!, TENANT_TIMEZONE);

          const { zonedWallClockToUtc } = await import('../utils/tenantTime');
          const expectedStart = zonedWallClockToUtc(lessonDate, '23:30', TENANT_TIMEZONE);
          const expectedEnd = zonedWallClockToUtc(lessonDate, '23:59', TENANT_TIMEZONE);
          expect(content.startInstant.toISOString()).toBe(expectedStart.toISOString());
          expect(content.endInstant.toISOString()).toBe(expectedEnd.toISOString());
        } finally {
          vi.useRealTimers();
          process.env.TZ = originalTZ;
        }
      }
    );

    it.each([
      ['spring-forward day (2026-03-08)', '2026-03-08'],
      ['fall-back day (2026-11-01)', '2026-11-01'],
    ])('resolves a lesson\'s start/end to the correct UTC instant on the DST transition day: %s', async (_label, dstDate) => {
      if (!TEST_DATABASE_URL) return;
      const lessonId = await makeLesson(dstDate, '09:00:00', '10:00:00');

      const row = await calendarFeedService.getLessonForCalendarEvent(lessonId, realTenantId);
      expect(row).not.toBeNull();
      const content = calendarFeedService.buildLessonEventContent(row!, TENANT_TIMEZONE);

      const { zonedWallClockToUtc } = await import('../utils/tenantTime');
      const expectedStart = zonedWallClockToUtc(dstDate, '09:00', TENANT_TIMEZONE);
      const expectedEnd = zonedWallClockToUtc(dstDate, '10:00', TENANT_TIMEZONE);
      expect(content.startInstant.toISOString()).toBe(expectedStart.toISOString());
      expect(content.endInstant.toISOString()).toBe(expectedEnd.toISOString());

      // The DST transition itself shifts the UTC offset by exactly one
      // hour relative to the day before/after - a direct proof this test
      // actually exercises the transition, not just "any day works."
      const dayBeforeOrAfter = dstDate === '2026-03-08' ? '2026-03-07' : '2026-10-31';
      const referenceInstant = zonedWallClockToUtc(dayBeforeOrAfter, '09:00', TENANT_TIMEZONE);
      const hourDiff = Math.abs(expectedStart.getTime() - referenceInstant.getTime()) / (60 * 60 * 1000);
      // 24h apart calendar-wise, offset by the DST shift: either 23h or 25h
      // in real elapsed time, never a clean 24h.
      expect(hourDiff === 23 || hourDiff === 25).toBe(true);
    });
  });
});
