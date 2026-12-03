import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof for fix/notifications-tenant-scoping-and-roles
 * (docs/ARCHITECTURE.md section 54): the notification processor never reads
 * or writes another school's notification_queue rows.
 *
 *   - processQueue(A) sends and marks only school A's due rows
 *   - retryNotification(B's id, A) is a 404 and leaves B's row untouched
 *   - markNotificationSent/markNotificationFailed with the wrong tenant
 *     change nothing (and with the right tenant they do - so the negative
 *     case isn't passing vacuously)
 *
 * Two fake schools, fake names/emails only. SMTP is mocked
 * (config/email); the database is never mocked.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file in this repo.
 * Migrations must already be applied (`npm run migrate`). To run:
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/notificationTenantScopingRealDb.integration.test.ts
 */

const sendMail = vi.fn();

vi.mock('../config/email', () => ({
  isEmailConfigured: () => true,
  getEmailConfig: () => ({
    auth: { user: 'smtp-user', pass: 'smtp-pass' },
    from: { name: 'Test School', email: 'noreply@example.com' },
  }),
  createEmailTransporter: () => ({ sendMail }),
}));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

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

interface School {
  tenantId: string;
  lessonId: string;
}

type PrivateProcessor = {
  markNotificationSent: (id: string, tenantId: string) => Promise<void>;
  markNotificationFailed: (id: string, tenantId: string, errorMessage: string) => Promise<void>;
};

describe('real-Postgres: notification processing never crosses schools', () => {
  let pool: Pool;
  let processor: import('../services/notificationProcessor').NotificationProcessor;
  let schoolA: School;
  let schoolB: School;
  const stamp = Date.now();

  async function createSchool(label: string): Promise<School> {
    const tenant = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
      [`Notif Scoping ${label} School`, `notif-scoping-${label}-${stamp}`, `notif-scoping-${label}-${stamp}@example.com`]
    );
    const tenantId = tenant.rows[0].id as string;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, 'America/Los_Angeles')`,
      [tenantId, `Notif Scoping ${label} School`]
    );
    const instructor = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
       VALUES ($1, $2, $3, '555-0100', CURRENT_DATE, 'active', '92101') RETURNING id`,
      [tenantId, `Instructor ${label}`, `instructor-${label}-${stamp}@example.com`]
    );
    const student = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, email, date_of_birth, zip_code)
       VALUES ($1, $2, 'Test', $3, $4, '1995-01-01', '92101') RETURNING id`,
      [tenantId, `Test Student ${label}`, `Student${label}`, `student-${label}-${stamp}@example.com`]
    );
    const enrollment = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
       VALUES ($1, $2, 'driver_training', 'active', 6) RETURNING id`,
      [tenantId, student.rows[0].id]
    );
    const lesson = await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, date, start_time, end_time, duration, cost, lesson_type, status)
       VALUES ($1, $2, $3, '2099-07-15', '10:00:00', '12:00:00', 120, 0, 'behind_wheel', 'scheduled') RETURNING id`,
      [tenantId, enrollment.rows[0].id, instructor.rows[0].id]
    );
    return { tenantId, lessonId: lesson.rows[0].id as string };
  }

  async function queueDueRow(school: School, recipient: string): Promise<string> {
    const result = await pool.query(
      `INSERT INTO notification_queue
         (tenant_id, lesson_id, notification_type, recipient_email, recipient_type, scheduled_send_time, status, attempt_count)
       VALUES ($1, $2, 'reminder_24h', $3, 'student', (NOW() AT TIME ZONE 'UTC') - INTERVAL '5 minutes', 'pending', 0)
       RETURNING id`,
      [school.tenantId, school.lessonId, recipient]
    );
    return result.rows[0].id as string;
  }

  // The whole row as text, so "unchanged" means every column, updated_at included.
  async function snapshot(id: string): Promise<string> {
    const result = await pool.query(`SELECT row_to_json(q)::text AS row FROM notification_queue q WHERE id = $1`, [id]);
    return result.rows[0].row as string;
  }

  async function statusOf(id: string): Promise<{ status: string; attempt_count: number }> {
    const result = await pool.query(`SELECT status, attempt_count FROM notification_queue WHERE id = $1`, [id]);
    return result.rows[0];
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL), { NOTIFICATION_BATCH_SIZE: '1000' });
    vi.resetModules();
    const { NotificationProcessor } = await import('../services/notificationProcessor');
    processor = new NotificationProcessor();

    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    schoolA = await createSchool('a');
    schoolB = await createSchool('b');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const school of [schoolA, schoolB]) {
      if (!school) continue;
      for (const table of ['notification_queue', 'lessons', 'enrollments', 'students', 'instructors', 'tenant_settings']) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [school.tenantId]);
      }
      await pool.query('DELETE FROM tenants WHERE id = $1', [school.tenantId]);
    }
    await pool.end();
  });

  beforeEach(async () => {
    if (!TEST_DATABASE_URL) return;
    sendMail.mockReset();
    sendMail.mockResolvedValue({});
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await pool.query('DELETE FROM notification_queue WHERE tenant_id = ANY($1::uuid[])', [
      [schoolA.tenantId, schoolB.tenantId],
    ]);
  });

  it('processQueue(A) sends and marks only school A\'s due rows; school B\'s row is untouched', async () => {
    if (!TEST_DATABASE_URL) return;

    const aId = await queueDueRow(schoolA, 'family-a@example.com');
    const bId = await queueDueRow(schoolB, 'family-b@example.com');
    const bBefore = await snapshot(bId);

    await processor.processQueue(schoolA.tenantId);

    expect(await statusOf(aId)).toEqual({ status: 'sent', attempt_count: 1 });
    expect(await snapshot(bId)).toBe(bBefore);

    const recipients = sendMail.mock.calls.map(([mail]) => mail.to);
    expect(recipients).toEqual(['family-a@example.com']);
  });

  it('retrying school B\'s notification as school A is a 404 and leaves B\'s row unchanged', async () => {
    if (!TEST_DATABASE_URL) return;

    const bId = await queueDueRow(schoolB, 'family-b@example.com');
    const bBefore = await snapshot(bId);

    await expect(processor.retryNotification(bId, schoolA.tenantId)).rejects.toMatchObject({
      statusCode: 404,
      message: 'Notification not found',
    });

    expect(await snapshot(bId)).toBe(bBefore);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('markNotificationSent/markNotificationFailed with the wrong tenant change nothing (and with the right tenant they do)', async () => {
    if (!TEST_DATABASE_URL) return;

    const bId = await queueDueRow(schoolB, 'family-b@example.com');
    const bBefore = await snapshot(bId);
    const priv = processor as unknown as PrivateProcessor;

    await priv.markNotificationSent(bId, schoolA.tenantId);
    await priv.markNotificationFailed(bId, schoolA.tenantId, 'should never be written');
    expect(await snapshot(bId)).toBe(bBefore);

    // Control: the same calls with B's own tenant do write.
    await priv.markNotificationFailed(bId, schoolB.tenantId, 'smtp down');
    expect(await statusOf(bId)).toEqual({ status: 'pending', attempt_count: 1 });
    await priv.markNotificationSent(bId, schoolB.tenantId);
    expect(await statusOf(bId)).toEqual({ status: 'sent', attempt_count: 2 });
  });
});
