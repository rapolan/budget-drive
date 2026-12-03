import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for fix/instructor-earnings-no-treasury
 * (docs/ARCHITECTURE.md section 65). GET /instructors/:id/earnings used to
 * LEFT JOIN treasury_transactions, a table no migration creates, so on a
 * freshly migrated database the Instructor Earnings page failed with
 * `relation "treasury_transactions" does not exist`.
 *
 *   - totals count completed lessons only (not scheduled/cancelled/no_show)
 *   - the date range is respected (inclusive on both ends)
 *   - an instructor with no lessons gets zeros (numbers, not strings)
 *   - another school's instructor id, or an unknown one, is a 404
 *   - totalFees is 0 and netEarnings equals grossEarnings (BSV off)
 *
 * Two fake schools, fake names/emails only. Nothing is mocked: the real
 * app, auth middleware and database. Gated behind TEST_DATABASE_URL via an
 * early return per test, same convention as every other
 * *RealDb.integration.test.ts file. Migrations must already be applied
 * (`npm run migrate`). To run:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/instructorEarningsRealDb.integration.test.ts
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';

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
  userId: string;
  token: string;
  instructorId: string;
  idleInstructorId: string;
  enrollmentId: string;
}

describe('real-Postgres: instructor earnings work without the treasury table', () => {
  let pool: Pool;
  let app: import('express').Express;
  let a: School;
  let b: School;
  const stamp = Date.now();

  async function createSchool(label: string): Promise<School> {
    const tenant = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
      [`Earnings ${label} School`, `earnings-${label}-${stamp}`, `earnings-${label}-${stamp}@example.com`]
    );
    const tenantId = tenant.rows[0].id as string;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, 'America/Los_Angeles')`,
      [tenantId, `Earnings ${label} School`]
    );
    const user = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Earnings Admin') RETURNING id`,
      [`earnings-admin-${label}-${stamp}@example.com`, '$2b$10$' + 'x'.repeat(53)]
    );
    const userId = user.rows[0].id as string;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'admin', 'active')`,
      [userId, tenantId]
    );
    const token = jwt.sign(
      { userId, tenantId, email: `earnings-admin-${label}-${stamp}@example.com`, role: 'admin', tv: 0 },
      JWT_SECRET,
      { expiresIn: '1h' }
    );
    const instructor = async (name: string) =>
      (
        await pool.query(
          `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
           VALUES ($1, $2, $3, '555-0100', CURRENT_DATE, 'active', '92101') RETURNING id`,
          [tenantId, name, `${name.replace(/\W/g, '').toLowerCase()}-${label}-${stamp}@example.com`]
        )
      ).rows[0].id as string;
    const instructorId = await instructor(`Busy Instructor ${label}`);
    const idleInstructorId = await instructor(`Idle Instructor ${label}`);
    const student = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, email, date_of_birth, zip_code)
       VALUES ($1, $2, 'Test', 'Student', $3, '1995-01-01', '92101') RETURNING id`,
      [tenantId, `Earnings Student ${label}`, `earnings-student-${label}-${stamp}@example.com`]
    );
    const enrollment = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
       VALUES ($1, $2, 'driver_training', 'active', 6) RETURNING id`,
      [tenantId, student.rows[0].id]
    );
    return { tenantId, userId, token, instructorId, idleInstructorId, enrollmentId: enrollment.rows[0].id as string };
  }

  async function lesson(school: School, date: string, status: string, cost: number) {
    await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, date, start_time, end_time, duration, cost, lesson_type, status)
       VALUES ($1, $2, $3, $4, '10:00:00', '12:00:00', 120, $5, 'behind_wheel', $6)`,
      [school.tenantId, school.enrollmentId, school.instructorId, date, cost, status]
    );
  }

  function earnings(school: School, instructorId: string, query = '') {
    return request(app)
      .get(`/api/v1/instructors/${instructorId}/earnings${query}`)
      .set('Authorization', `Bearer ${school.token}`);
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    a = await createSchool('a');
    b = await createSchool('b');

    // School A's busy instructor. Completed lessons: $75.00 + $120.50 in
    // March, $60.00 in May. Non-completed lessons must never count.
    await lesson(a, '2026-03-01', 'completed', 75);
    await lesson(a, '2026-03-31', 'completed', 120.5);
    await lesson(a, '2026-05-10', 'completed', 60);
    await lesson(a, '2026-03-15', 'scheduled', 1000);
    await lesson(a, '2026-03-16', 'cancelled', 2000);
    await lesson(a, '2026-03-17', 'no_show', 4000);
    // School B's instructor has a big completed lesson that must never leak.
    await lesson(b, '2026-03-10', 'completed', 999);
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const school of [a, b]) {
      if (!school) continue;
      for (const table of ['lessons', 'enrollments', 'students', 'instructors', 'user_tenant_memberships', 'tenant_settings']) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [school.tenantId]);
      }
      await pool.query('DELETE FROM users WHERE id = $1', [school.userId]);
      await pool.query('DELETE FROM tenants WHERE id = $1', [school.tenantId]);
    }
    await pool.end();
  });

  it('totals completed lessons only, as numbers, with no fees (BSV off)', async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await earnings(a, a.instructorId);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { totalLessons: 3, grossEarnings: 255.5, totalFees: 0, netEarnings: 255.5 },
    });
  });

  it('respects the date range, inclusive on both ends', async () => {
    if (!TEST_DATABASE_URL) return;

    const march = await earnings(a, a.instructorId, '?startDate=2026-03-01&endDate=2026-03-31');
    expect(march.status).toBe(200);
    expect(march.body.data).toEqual({ totalLessons: 2, grossEarnings: 195.5, totalFees: 0, netEarnings: 195.5 });

    const fromApril = await earnings(a, a.instructorId, '?startDate=2026-04-01');
    expect(fromApril.body.data).toEqual({ totalLessons: 1, grossEarnings: 60, totalFees: 0, netEarnings: 60 });

    const untilMarch2 = await earnings(a, a.instructorId, '?endDate=2026-03-02');
    expect(untilMarch2.body.data).toEqual({ totalLessons: 1, grossEarnings: 75, totalFees: 0, netEarnings: 75 });

    const empty = await earnings(a, a.instructorId, '?startDate=2026-06-01&endDate=2026-06-30');
    expect(empty.body.data).toEqual({ totalLessons: 0, grossEarnings: 0, totalFees: 0, netEarnings: 0 });
  });

  it('an instructor with no lessons gets zeros (numbers, not strings or null)', async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await earnings(a, a.idleInstructorId);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ totalLessons: 0, grossEarnings: 0, totalFees: 0, netEarnings: 0 });
  });

  it("another school's instructor id is a 404 and reveals nothing", async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await earnings(a, b.instructorId);

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: 'Instructor not found' });
    expect(res.body.data).toBeUndefined();
  });

  it('an unknown instructor id is the same 404', async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await earnings(a, '550e8400-e29b-41d4-a716-446655440077');

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: 'Instructor not found' });
  });

  it("school B's own request sees only school B's lesson", async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await earnings(b, b.instructorId);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ totalLessons: 1, grossEarnings: 999, totalFees: 0, netEarnings: 999 });
  });
});
