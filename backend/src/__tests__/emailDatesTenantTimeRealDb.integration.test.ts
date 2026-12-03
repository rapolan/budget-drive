import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof for email-dates-tenant-time: the lesson reminder
 * emails (notificationProcessor), the lesson invite email
 * (lessonInviteService) and the reminder due times written by
 * lessonService.createLesson all use the SCHOOL's date and time.
 *
 * The school here is Pacific and the lesson is 5:30 PM on 2099-07-15, which
 * is already 2099-07-16 in UTC. createLesson runs under a hostile process
 * TZ (Pacific/Kiritimati, UTC+14) so a bound `Date` or a pg-parsed `date`
 * column would visibly shift the stored/printed value.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file in this repo.
 * Migrations must already be applied (`npm run migrate`). To run:
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
 *     npx vitest run src/__tests__/emailDatesTenantTimeRealDb.integration.test.ts
 */

const sendMail = vi.fn();

vi.mock('../config/email', () => ({
  isEmailConfigured: () => true,
  getEmailConfig: () => ({
    auth: { user: 'smtp-user', pass: 'smtp-pass' },
    from: { name: 'Budget Driving School', email: 'noreply@example.com' },
  }),
  createEmailTransporter: () => ({ sendMail }),
}));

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

describe('real-Postgres: lesson emails and reminder times use the school date/time', () => {
  let pool: Pool;
  let lessonService: typeof import('../services/lessonService');
  let processor: import('../services/notificationProcessor').NotificationProcessor;

  let tenantId: string;
  let otherTenantId: string;
  let instructorId: string;
  let vehicleId: string;
  let studentId: string;
  let adminUserId: string;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL), { NOTIFICATION_BATCH_SIZE: '1000' });

    vi.resetModules();
    lessonService = await import('../services/lessonService');
    const { NotificationProcessor } = await import('../services/notificationProcessor');
    processor = new NotificationProcessor();

    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const stamp = Date.now();
    const tenantResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Email Dates Test School', $1, 'email-dates-test@example.com', 'active', 'basic')
       RETURNING id`,
      [`email-dates-test-${stamp}`]
    );
    tenantId = tenantResult.rows[0].id;
    const otherTenantResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Email Dates Other School', $1, 'email-dates-other@example.com', 'active', 'basic')
       RETURNING id`,
      [`email-dates-other-${stamp}`]
    );
    otherTenantId = otherTenantResult.rows[0].id;

    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, 'Email Dates Test School', $2)`,
      [tenantId, TENANT_TIMEZONE]
    );

    const userResult = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Test Admin') RETURNING id`,
      [`email-dates-admin-${stamp}@example.com`, '$2b$10$' + 'x'.repeat(53)]
    );
    adminUserId = userResult.rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'admin', 'active')`,
      [adminUserId, tenantId]
    );

    const instructorResult = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
       VALUES ($1, 'Email Dates Instructor', $2, '555-0100', CURRENT_DATE, 'active', '92101')
       RETURNING id`,
      [tenantId, `instructor-email-dates-${stamp}@example.com`]
    );
    instructorId = instructorResult.rows[0].id;
    for (let day = 0; day <= 6; day++) {
      await pool.query(
        `INSERT INTO instructor_availability (instructor_id, tenant_id, day_of_week, start_time, end_time, is_active, max_students)
         VALUES ($1, $2, $3, '00:00:00', '23:59:00', true, 10)`,
        [instructorId, tenantId, day]
      );
    }

    const vehicleResult = await pool.query(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, CURRENT_DATE + INTERVAL '1 year', CURRENT_DATE + INTERVAL '1 year', 'active')
       RETURNING id`,
      [tenantId, `EDT-${stamp % 1000000}`]
    );
    vehicleId = vehicleResult.rows[0].id;

    const studentResult = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, email, date_of_birth, zip_code)
       VALUES ($1, 'Email Dates Student', 'Email', 'Student', $2, '1995-01-01', '92101')
       RETURNING id`,
      [tenantId, `student-email-dates-${stamp}@example.com`]
    );
    studentId = studentResult.rows[0].id;

    await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
       VALUES ($1, $2, 'driver_training', 'active', 30)`,
      [tenantId, studentId]
    );
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    if (tenantId) {
      await pool.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM fee_flags WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM students WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM vehicles WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM instructors WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM tenant_settings WHERE tenant_id = $1', [tenantId]);
    }
    if (adminUserId) await pool.query('DELETE FROM users WHERE id = $1', [adminUserId]);
    if (tenantId) await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    if (otherTenantId) await pool.query('DELETE FROM tenants WHERE id = $1', [otherTenantId]);
    await pool.end();
  });

  afterEach(async () => {
    if (!TEST_DATABASE_URL) return;
    sendMail.mockReset();
    sendMail.mockResolvedValue({});
    await pool.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM fee_flags WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [tenantId]);
  });

  async function bookEveningLesson(overrides: { cost?: number; duration?: number } = {}): Promise<string> {
    sendMail.mockReset();
    sendMail.mockResolvedValue({});
    const originalTZ = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati'; // UTC+14 - far ahead of the school
    try {
      const lesson = await lessonService.createLesson(tenantId, {
        studentId,
        instructorId,
        vehicleId,
        date: '2099-07-15',
        startTime: '17:30:00',
        endTime: '19:30:00',
        duration: overrides.duration ?? 120,
        cost: overrides.cost ?? 0,
      } as Parameters<typeof lessonService.createLesson>[1]);
      return lesson.id as string;
    } finally {
      if (originalTZ === undefined) delete process.env.TZ;
      else process.env.TZ = originalTZ;
    }
  }

  it('createLesson stores reminder due times as the real UTC instants, under a hostile process TZ', async () => {
    if (!TEST_DATABASE_URL) return;

    const lessonId = await bookEveningLesson();

    const result = await pool.query(
      `SELECT notification_type, recipient_type, scheduled_send_time::text AS due
       FROM notification_queue WHERE lesson_id = $1 AND tenant_id = $2
       AND notification_type IN ('reminder_24h', 'reminder_1h')
       ORDER BY notification_type, recipient_type`,
      [lessonId, tenantId]
    );

    // 5:30 PM PDT on Jul 15 is 00:30 UTC on Jul 16.
    expect(result.rows).toEqual([
      { notification_type: 'reminder_1h', recipient_type: 'student', due: '2099-07-15 23:30:00' },
      { notification_type: 'reminder_24h', recipient_type: 'instructor', due: '2099-07-15 00:30:00' },
      { notification_type: 'reminder_24h', recipient_type: 'student', due: '2099-07-15 00:30:00' },
    ]);
  });

  it('the invite email sent at booking says Wednesday, July 15, 2099 at 5:30 PM with the correct UTC instant in the .ics', async () => {
    if (!TEST_DATABASE_URL) return;

    await bookEveningLesson();

    const invite = sendMail.mock.calls.map(([mail]) => mail).find((mail) => /New Lesson Scheduled/.test(mail.subject));
    expect(invite).toBeDefined();
    expect(invite.subject).toBe('📅 New Lesson Scheduled - Wednesday, July 15, 2099 at 5:30 PM');
    expect(invite.html).toContain('5:30 PM - 7:30 PM');
    expect(invite.html).toContain('120 minutes');
    expect(invite.text).toContain('Duration: 120 minutes');
    expect(invite.html).not.toContain('120.00');
    expect(invite.text).not.toContain('120.00');
    expect(invite.attachments[0].content).toContain('Duration: 120 minutes');
    expect(invite.attachments[0].content).not.toContain('120.00');
    expect(invite.attachments[0].content).toContain('DTSTART:20990716T003000Z');
    expect(invite.attachments[0].content).toContain('DTEND:20990716T023000Z');
  });

  it('booking_confirmation on a real priced lesson ($70.00, 120 min) formats $70.00 and whole minutes without throwing', async () => {
    if (!TEST_DATABASE_URL) return;

    // Postgres stores lessons.cost as numeric(10,2) -> "70.00" and
    // lessons.duration as numeric(5,2) -> "120.00".
    const lessonId = await bookEveningLesson({ cost: 70, duration: 120 });

    // Confirm the invite email sent during createLesson also formatted whole minutes.
    const invite = sendMail.mock.calls.map(([mail]) => mail).find((mail) => /New Lesson Scheduled/.test(mail.subject));
    expect(invite).toBeDefined();
    expect(invite.html).toContain('120 minutes');
    expect(invite.text).toContain('Duration: 120 minutes');
    expect(invite.html).not.toContain('120.00');
    expect(invite.attachments[0].content).toContain('Duration: 120 minutes');
    expect(invite.attachments[0].content).not.toContain('120.00');

    // Run the real queued booking_confirmation row through NotificationProcessor.
    const queued = await pool.query(
      `SELECT id FROM notification_queue
       WHERE lesson_id = $1 AND tenant_id = $2
       AND notification_type = 'booking_confirmation' AND recipient_type = 'student'
       LIMIT 1`,
      [lessonId, tenantId]
    );
    expect(queued.rows).toHaveLength(1);

    sendMail.mockReset();
    sendMail.mockResolvedValue({});

    const originalTZ = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati';
    try {
      await processor.retryNotification(queued.rows[0].id, tenantId);
    } finally {
      if (originalTZ === undefined) delete process.env.TZ;
      else process.env.TZ = originalTZ;
    }

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.subject).toContain('Wednesday, July 15, 2099');
    expect(mail.subject).toContain('5:30 PM');
    expect(mail.html).toContain('$70.00');
    expect(mail.text).toContain('- Cost: $70.00');
    expect(mail.html).toContain('120 minutes');
    expect(mail.text).toContain('- Duration: 120 minutes');
    expect(mail.html).not.toContain('120.00');
    expect(mail.text).not.toContain('120.00');
    expect(mail.html).not.toContain('NaN');
    expect(mail.text).not.toContain('NaN');
  });

  it('booking_confirmation on a real zero-cost lesson ("0.00" from Postgres) omits the Cost line without throwing', async () => {
    if (!TEST_DATABASE_URL) return;

    const lessonId = await bookEveningLesson({ cost: 0, duration: 120 });
    const queued = await pool.query(
      `SELECT id FROM notification_queue
       WHERE lesson_id = $1 AND tenant_id = $2
       AND notification_type = 'booking_confirmation' AND recipient_type = 'student'
       LIMIT 1`,
      [lessonId, tenantId]
    );
    expect(queued.rows).toHaveLength(1);

    sendMail.mockReset();
    sendMail.mockResolvedValue({});

    await processor.retryNotification(queued.rows[0].id, tenantId);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.html).not.toContain('💰 Cost:');
    expect(mail.text).not.toContain('- Cost:');
    expect(mail.html).toContain('120 minutes');
    expect(mail.html).not.toContain('NaN');
  });

  it.each(['reminder_24h', 'reminder_1h', 'cancellation'])(
    'the %s email read from the real lesson row prints the school date and time, under a hostile process TZ',
    async (type) => {
      if (!TEST_DATABASE_URL) return;

      const lessonId = await bookEveningLesson();
      const queued = await pool.query(
        `INSERT INTO notification_queue (tenant_id, lesson_id, notification_type, recipient_email, recipient_type, scheduled_send_time, status)
         VALUES ($1, $2, $3, 'student@example.com', 'student', NOW() AT TIME ZONE 'UTC', 'pending')
         RETURNING id`,
        [tenantId, lessonId, type]
      );
      sendMail.mockReset();
      sendMail.mockResolvedValue({});

      const originalTZ = process.env.TZ;
      process.env.TZ = 'Pacific/Kiritimati';
      try {
        await processor.retryNotification(queued.rows[0].id, tenantId);
      } finally {
        if (originalTZ === undefined) delete process.env.TZ;
        else process.env.TZ = originalTZ;
      }

      expect(sendMail).toHaveBeenCalledTimes(1);
      const mail = sendMail.mock.calls[0][0];
      expect(mail.html).toContain('Wednesday, July 15, 2099');
      expect(mail.text).toContain('Wednesday, July 15, 2099');
      expect(mail.subject).toContain('5:30 PM');
      expect(mail.html).not.toContain('17:30:00');
      expect(mail.html).not.toContain('July 16');
    }
  );

  it('getLessonDetails never returns another tenant\'s lesson', async () => {
    if (!TEST_DATABASE_URL) return;

    const lessonId = await bookEveningLesson();
    const details = await (processor as unknown as {
      getLessonDetails: (lessonId: string, tenantId: string) => Promise<unknown>;
    }).getLessonDetails(lessonId, otherTenantId);

    expect(details).toBeNull();
  });

  it('the pending-queue query picks up only due, unsent, not-exhausted rows (scheduled_send_time / attempt_count)', async () => {
    if (!TEST_DATABASE_URL) return;

    const lessonId = await bookEveningLesson();
    await pool.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tenantId]);

    const insert = async (label: string, dueSql: string, status: string, attempts: number) => {
      await pool.query(
        `INSERT INTO notification_queue
           (tenant_id, lesson_id, notification_type, recipient_email, recipient_type, scheduled_send_time, status, attempt_count)
         VALUES ($1, $2, 'reminder_24h', $3, 'student', ${dueSql}, $4, $5)`,
        [tenantId, lessonId, `${label}@example.com`, status, attempts]
      );
    };
    await insert('due', `(NOW() AT TIME ZONE 'UTC') - INTERVAL '5 minutes'`, 'pending', 0);
    await insert('future', `(NOW() AT TIME ZONE 'UTC') + INTERVAL '2 hours'`, 'pending', 0);
    await insert('sent', `(NOW() AT TIME ZONE 'UTC') - INTERVAL '5 minutes'`, 'sent', 1);
    await insert('exhausted', `(NOW() AT TIME ZONE 'UTC') - INTERVAL '5 minutes'`, 'pending', 3);

    const pending = await (processor as unknown as {
      getPendingNotifications: (tenantId: string) => Promise<{ tenantId: string; recipientEmail: string }[]>;
    }).getPendingNotifications(tenantId);

    expect(pending.filter((n) => n.tenantId === tenantId).map((n) => n.recipientEmail)).toEqual(['due@example.com']);
  });
});
