import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof for fix/email-off-safe (docs/ARCHITECTURE.md
 * section 65). Fake school, fake names/emails only. Only the SMTP library
 * (nodemailer) is mocked; config/email runs for real off SMTP_* variables,
 * and the database is never mocked.
 *
 *   1. Treasury: with BSV off, booking a priced lesson and sending a
 *      notification never touch treasury_transactions (which no migration
 *      creates), so no "Treasury split recording failed" / treasury-fee
 *      error. With BSV on, a failing fee write never un-sends a notification.
 *   2. Stale: a queued reminder/confirmation is never sent once its lesson
 *      has started (school timezone) or once it is over an hour late; it is
 *      marked 'cancelled' with an "Expired: ..." reason instead.
 *   3. Email off: processQueue and retryNotification send nothing and leave
 *      every row exactly as it was ('pending', no attempt counted).
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Migrations
 * must already be applied (`npm run migrate`). To run:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/emailOffSafeRealDb.integration.test.ts
 */

const sendMail = vi.fn();
const mockCreateTransport = vi.fn(() => ({ sendMail }));
vi.mock('nodemailer', () => ({
  default: { createTransport: (...args: unknown[]) => mockCreateTransport(...(args as [])) },
}));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const SCHOOL_TZ = 'America/Los_Angeles';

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

function emailOn() {
  vi.stubEnv('SMTP_HOST', 'smtp.example.com');
  vi.stubEnv('SMTP_USER', 'smtp-user@example.com');
  vi.stubEnv('SMTP_PASS', 'smtp-pass');
}

function emailOff() {
  vi.stubEnv('SMTP_HOST', '');
  vi.stubEnv('SMTP_USER', '');
  vi.stubEnv('SMTP_PASS', '');
  vi.stubEnv('SMTP_PASSWORD', '');
}

type Processor = import('../services/notificationProcessor').NotificationProcessor;

describe('real-Postgres: email off is safe (treasury, stale reminders, no sending)', () => {
  let pool: Pool;
  let processor: Processor;
  let tenantId: string;
  let instructorId: string;
  let studentId: string;
  let enrollmentId: string;
  let vehicleId: string;
  const stamp = Date.now();

  /** A lesson whose school-local start is NOW (in the school's zone) + offset. */
  async function lessonStartingIn(offset: string): Promise<string> {
    const result = await pool.query(
      `WITH s AS (SELECT (NOW() AT TIME ZONE $4) + $5::interval AS local_start)
       INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, date, start_time, end_time, duration, cost, lesson_type, status)
       SELECT $1, $2, $3, local_start::date, local_start::time, (local_start + INTERVAL '1 hour')::time, 60, 0, 'behind_wheel', 'scheduled'
       FROM s RETURNING id`,
      [tenantId, enrollmentId, instructorId, SCHOOL_TZ, offset]
    );
    return result.rows[0].id as string;
  }

  /** A pending row due at NOW + dueOffset (scheduled_send_time is UTC wall-clock). */
  async function queue(lessonId: string, type: string, dueOffset: string): Promise<string> {
    const result = await pool.query(
      `INSERT INTO notification_queue
         (tenant_id, lesson_id, notification_type, recipient_email, recipient_type, scheduled_send_time, status, attempt_count)
       VALUES ($1, $2, $3, $4, 'student', (NOW() AT TIME ZONE 'UTC') + $5::interval, 'pending', 0)
       RETURNING id`,
      [tenantId, lessonId, type, `family-${type}-${dueOffset.replace(/\W/g, '')}@example.com`, dueOffset]
    );
    return result.rows[0].id as string;
  }

  async function row(id: string) {
    const result = await pool.query(
      `SELECT status, attempt_count, error_message, sent_at FROM notification_queue WHERE id = $1`,
      [id]
    );
    return result.rows[0] as { status: string; attempt_count: number; error_message: string | null; sent_at: Date | null };
  }

  async function snapshot(id: string): Promise<string> {
    const result = await pool.query(`SELECT row_to_json(q)::text AS row FROM notification_queue q WHERE id = $1`, [id]);
    return result.rows[0].row as string;
  }

  async function freshProcessor(): Promise<Processor> {
    const { NotificationProcessor } = await import('../services/notificationProcessor');
    return new NotificationProcessor();
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL), { NOTIFICATION_BATCH_SIZE: '1000' });
    vi.resetModules();
    processor = await freshProcessor();

    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const tenant = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Email Off Test School', $1, $2, 'active', 'basic') RETURNING id`,
      [`email-off-${stamp}`, `email-off-${stamp}@example.com`]
    );
    tenantId = tenant.rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, 'Email Off Test School', $2)`,
      [tenantId, SCHOOL_TZ]
    );
    const instructor = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
       VALUES ($1, 'Email Off Instructor', $2, '555-0100', CURRENT_DATE, 'active', '92101') RETURNING id`,
      [tenantId, `instructor-email-off-${stamp}@example.com`]
    );
    instructorId = instructor.rows[0].id;
    for (let day = 0; day <= 6; day++) {
      await pool.query(
        `INSERT INTO instructor_availability (instructor_id, tenant_id, day_of_week, start_time, end_time, is_active, max_students)
         VALUES ($1, $2, $3, '00:00:00', '23:59:00', true, 10)`,
        [instructorId, tenantId, day]
      );
    }
    const vehicle = await pool.query(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, CURRENT_DATE + INTERVAL '1 year', CURRENT_DATE + INTERVAL '1 year', 'active')
       RETURNING id`,
      [tenantId, `EOS-${stamp % 1000000}`]
    );
    vehicleId = vehicle.rows[0].id;
    const student = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, email, date_of_birth, zip_code)
       VALUES ($1, 'Email Off Student', 'Email', 'Student', $2, '1995-01-01', '92101') RETURNING id`,
      [tenantId, `student-email-off-${stamp}@example.com`]
    );
    studentId = student.rows[0].id;
    const enrollment = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
       VALUES ($1, $2, 'driver_training', 'active', 30) RETURNING id`,
      [tenantId, studentId]
    );
    enrollmentId = enrollment.rows[0].id;
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    if (tenantId) {
      for (const table of [
        'notification_queue',
        'fee_flags',
        'lessons',
        'enrollments',
        'students',
        'vehicles',
        'instructor_availability',
        'instructors',
        'tenant_settings',
      ]) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
      }
      await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    }
    await pool.end();
  });

  beforeEach(async () => {
    if (!TEST_DATABASE_URL) return;
    sendMail.mockReset();
    sendMail.mockResolvedValue({});
    mockCreateTransport.mockClear();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    await pool.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM fee_flags WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [tenantId]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  // ---------------------------------------------------------------- 3. email off

  describe('email off (no SMTP_* variables)', () => {
    it('processQueue sends nothing and leaves every due row exactly as it was (still pending, no attempt)', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOff();

      const lessonId = await lessonStartingIn('3 days');
      const ids = [
        await queue(lessonId, 'booking_confirmation', '-5 minutes'),
        await queue(lessonId, 'reminder_24h', '-10 minutes'),
      ];
      const before = await Promise.all(ids.map(snapshot));

      const result = await processor.processQueue(tenantId);

      expect(sendMail).not.toHaveBeenCalled();
      expect(mockCreateTransport).not.toHaveBeenCalled();
      expect(await Promise.all(ids.map(snapshot))).toEqual(before);
      for (const id of ids) {
        expect(await row(id)).toMatchObject({ status: 'pending', attempt_count: 0, sent_at: null });
      }
      expect(result).toEqual({ emailEnabled: false, sent: 0, expired: 0, failed: 0 });
    });

    it('processQueue run many times never wears a row down to failed', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOff();

      const id = await queue(await lessonStartingIn('3 days'), 'booking_confirmation', '-5 minutes');
      for (let i = 0; i < 4; i++) await processor.processQueue(tenantId);

      expect(await row(id)).toMatchObject({ status: 'pending', attempt_count: 0 });
      expect(sendMail).not.toHaveBeenCalled();
    });

    it('retryNotification sends nothing, changes nothing, and says email is off', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOff();

      const id = await queue(await lessonStartingIn('3 days'), 'booking_confirmation', '-5 minutes');
      const before = await snapshot(id);

      const outcome = await processor.retryNotification(id, tenantId);

      expect(sendMail).not.toHaveBeenCalled();
      expect(await snapshot(id)).toBe(before);
      expect(outcome).toBe('email_off');
    });

    it('SMTP user and password without SMTP_HOST is still OFF (no smtp.gmail.com fallback)', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOff();
      vi.stubEnv('SMTP_USER', 'someone@example.com');
      vi.stubEnv('SMTP_PASS', 'app-password');

      const id = await queue(await lessonStartingIn('3 days'), 'booking_confirmation', '-5 minutes');
      const before = await snapshot(id);

      await processor.processQueue(tenantId);

      expect(mockCreateTransport).not.toHaveBeenCalled();
      expect(sendMail).not.toHaveBeenCalled();
      expect(await snapshot(id)).toBe(before);
    });
  });

  // ------------------------------------------------------------ 2. stale reminders

  describe('stale reminders are never sent (email on)', () => {
    it('a pending 24h reminder for a lesson yesterday is never sent: it is expired', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOn();

      const lessonId = await lessonStartingIn('-1 day');
      const id = await queue(lessonId, 'reminder_24h', '-2 days');

      const result = await processor.processQueue(tenantId);

      expect(sendMail).not.toHaveBeenCalled();
      expect(result).toMatchObject({ emailEnabled: true, sent: 0, expired: 1, failed: 0 });
      const after = await row(id);
      expect(after.status).toBe('cancelled');
      expect(after.error_message).toMatch(/^Expired: /);
      expect(after.sent_at).toBeNull();
      expect(after.attempt_count).toBe(0);
    });

    it('a booking confirmation only 10 minutes late is still not sent once the lesson has started', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOn();

      const id = await queue(await lessonStartingIn('-5 minutes'), 'booking_confirmation', '-10 minutes');

      await processor.processQueue(tenantId);

      expect(sendMail).not.toHaveBeenCalled();
      expect(await row(id)).toMatchObject({ status: 'cancelled', error_message: 'Expired: the lesson had already started' });
    });

    it('a reminder more than an hour past its send time is expired even though the lesson is still ahead', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOn();

      // 24h reminder for a lesson 22 hours away: it was due 2 hours ago.
      const id = await queue(await lessonStartingIn('22 hours'), 'reminder_24h', '-2 hours');

      await processor.processQueue(tenantId);

      expect(sendMail).not.toHaveBeenCalled();
      expect(await row(id)).toMatchObject({ status: 'cancelled' });
      expect((await row(id)).error_message).toMatch(/more than 1 hour past its scheduled send time/);
    });

    it('a current reminder is still sent; the lesson start is read in the SCHOOL timezone, not UTC', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOn();

      // Lesson 2 hours from now in Pacific time. Read as a UTC wall-clock
      // it would look ~5-6 hours in the past and wrongly be expired.
      const id = await queue(await lessonStartingIn('2 hours'), 'reminder_1h', '-5 minutes');

      const result = await processor.processQueue(tenantId);

      expect(result).toMatchObject({ sent: 1, expired: 0, failed: 0 });
      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(await row(id)).toMatchObject({ status: 'sent', attempt_count: 1 });
    });

    it('a cancellation notice is not tied to the lesson start: a fresh one is sent, a 2-hour-late one is expired', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOn();

      const lessonId = await lessonStartingIn('-5 minutes');
      const fresh = await queue(lessonId, 'cancellation', '-10 minutes');
      const late = await queue(lessonId, 'cancellation', '-2 hours');

      await processor.processQueue(tenantId);

      expect(await row(fresh)).toMatchObject({ status: 'sent' });
      expect(await row(late)).toMatchObject({ status: 'cancelled' });
      expect(sendMail).toHaveBeenCalledTimes(1);
    });

    it('a manual retry of a stale reminder does not send it either', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOn();

      const id = await queue(await lessonStartingIn('-1 day'), 'reminder_24h', '-2 days');

      const outcome = await processor.retryNotification(id, tenantId);

      expect(sendMail).not.toHaveBeenCalled();
      expect((await row(id)).status).toBe('cancelled');
      expect(outcome).toBe('expired');
    });
  });

  // ---------------------------------------------------------------- 1. treasury

  describe('treasury writes are skipped unless BSV_ENABLED', () => {
    function treasuryErrorsLogged(spies: ReturnType<typeof vi.spyOn>[]): string[] {
      return spies
        .flatMap((spy) => spy.mock.calls)
        .map((args) => args.map((a: unknown) => (a instanceof Error ? a.message : String(a))).join(' '))
        .filter((text) => /treasury/i.test(text));
    }

    it('booking a priced lesson with BSV off logs no "Treasury split recording failed" and the booking succeeds', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOff();
      vi.stubEnv('BSV_ENABLED', 'false');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      vi.resetModules();
      const lessonService = await import('../services/lessonService');
      const lesson = await lessonService.createLesson(tenantId, {
        studentId,
        instructorId,
        vehicleId,
        date: '2099-07-15',
        startTime: '10:00:00',
        endTime: '12:00:00',
        duration: 120,
        cost: 75,
      } as Parameters<typeof lessonService.createLesson>[1]);

      expect(lesson.id).toBeDefined();
      expect(treasuryErrorsLogged([warn, error])).toEqual([]);
    });

    it('sending a notification with BSV off never touches treasury_transactions (no treasury-fee error)', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOn();
      vi.stubEnv('BSV_ENABLED', 'false');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const id = await queue(await lessonStartingIn('3 days'), 'booking_confirmation', '-5 minutes');
      await processor.processQueue(tenantId);

      expect(await row(id)).toMatchObject({ status: 'sent' });
      expect(treasuryErrorsLogged([warn, error])).toEqual([]);
    });

    it('with BSV on, a failing fee write (the table does not exist) never changes a sent notification', async () => {
      if (!TEST_DATABASE_URL) return;
      emailOn();
      vi.stubEnv('BSV_ENABLED', 'true');
      vi.stubEnv('BSV_PROTOCOL_WALLET_WIF', 'test-only-not-a-real-key');
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);

      vi.resetModules();
      const bsvOnProcessor = await freshProcessor();
      const id = await queue(await lessonStartingIn('3 days'), 'booking_confirmation', '-5 minutes');

      const result = await bsvOnProcessor.processQueue(tenantId);

      expect(result).toMatchObject({ sent: 1, failed: 0 });
      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(await row(id)).toMatchObject({ status: 'sent', attempt_count: 1, error_message: null });
    });
  });
});
