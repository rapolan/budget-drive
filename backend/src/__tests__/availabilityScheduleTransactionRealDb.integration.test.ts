import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for fix/availability-roles-and-transaction
 * (docs/ARCHITECTURE.md section 57): replacing an instructor's schedule
 * (`setInstructorSchedule`, POST /availability/instructor/:id/schedule) is
 * all-or-nothing.
 *
 * It deactivates every current slot and then inserts the new ones. Before
 * the fix those were separate auto-committed statements, so an insert that
 * failed part-way left the instructor with the old hours switched off and
 * only some (or none) of the new ones. Now they run in one transaction: a
 * failure anywhere rolls everything back and the old hours stay exactly as
 * they were. A failed call also always returns its connection to the pool.
 *
 * The part-way failure is a real Postgres error: the second entry's start
 * time ('25:99') is not a valid time, so its INSERT fails AFTER the
 * deactivation and the first INSERT have already run.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Migrations
 * must already be applied (`npm run migrate`). Fake names/emails only.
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

const ORIGINAL_HOURS = [
  { day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00' },
  { day_of_week: 3, start_time: '10:00:00', end_time: '15:00:00' },
];

describe('real-Postgres: replacing an instructor\'s schedule is all-or-nothing', () => {
  let pool: Pool;
  let app: import('express').Express;
  let availabilityService: typeof import('../services/availabilityService');
  let tenantId: string;
  let userId: string;
  let instructorId: string;
  let adminToken: string;
  const stamp = Date.now();

  async function activeHours() {
    const result = await pool.query(
      `SELECT day_of_week, start_time::text, end_time::text FROM instructor_availability
       WHERE instructor_id = $1 AND tenant_id = $2 AND is_active = true
       ORDER BY day_of_week, start_time`,
      [instructorId, tenantId]
    );
    return result.rows;
  }

  async function totalRows(): Promise<number> {
    const result = await pool.query(
      'SELECT count(*)::int AS n FROM instructor_availability WHERE instructor_id = $1 AND tenant_id = $2',
      [instructorId, tenantId]
    );
    return result.rows[0].n;
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    availabilityService = await import('../services/availabilityService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });

    const tenant = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Schedule Tx School', $1, $2, 'active', 'basic') RETURNING id`,
      [`schedule-tx-${stamp}`, `schedule-tx-${stamp}@example.com`]
    );
    tenantId = tenant.rows[0].id;
    const user = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Schedule Tx Admin') RETURNING id`,
      [`schedule-tx-admin-${stamp}@example.com`, '$2b$10$' + 'x'.repeat(53)]
    );
    userId = user.rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'admin', 'active')`,
      [userId, tenantId]
    );
    const instructor = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
       VALUES ($1, 'Schedule Tx Instructor', $2, '555-0100', CURRENT_DATE, 'active', '92101') RETURNING id`,
      [tenantId, `schedule-tx-instructor-${stamp}@example.com`]
    );
    instructorId = instructor.rows[0].id;
    adminToken = jwt.sign(
      { userId, tenantId, email: `schedule-tx-admin-${stamp}@example.com`, role: 'admin' },
      JWT_SECRET,
      { expiresIn: '1h' }
    );
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    if (tenantId) {
      await pool.query('DELETE FROM instructor_availability WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM instructors WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = $1', [tenantId]);
    }
    if (userId) await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    if (tenantId) await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await pool.end();
  });

  beforeEach(async () => {
    if (!TEST_DATABASE_URL) return;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await pool.query('DELETE FROM instructor_availability WHERE tenant_id = $1', [tenantId]);
    for (const h of ORIGINAL_HOURS) {
      await pool.query(
        `INSERT INTO instructor_availability (tenant_id, instructor_id, day_of_week, start_time, end_time)
         VALUES ($1, $2, $3, $4, $5)`,
        [tenantId, instructorId, h.day_of_week, h.start_time, h.end_time]
      );
    }
  });

  it('a failure part-way (2nd insert) leaves the old hours exactly as they were and adds nothing', async () => {
    if (!TEST_DATABASE_URL) return;
    const rowsBefore = await totalRows();

    await expect(
      availabilityService.setInstructorSchedule(tenantId, instructorId, [
        { dayOfWeek: 2, startTime: '08:00', endTime: '12:00' }, // inserts fine...
        { dayOfWeek: 4, startTime: '25:99', endTime: '26:00' }, // ...then this fails in Postgres
      ])
    ).rejects.toThrow();

    expect(await activeHours()).toEqual(ORIGINAL_HOURS); // still active, unchanged
    expect(await totalRows()).toBe(rowsBefore); // the 1st new row was rolled back too
  });

  it('the same failure through the real HTTP route also keeps the old hours', async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await request(app)
      .post(`/api/v1/availability/instructor/${instructorId}/schedule`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        schedule: [
          { dayOfWeek: 2, startTime: '08:00', endTime: '12:00' },
          { dayOfWeek: 4, startTime: '25:99', endTime: '26:00' },
        ],
      });

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.success).toBe(false);
    expect(await activeHours()).toEqual(ORIGINAL_HOURS);
  });

  it('a successful replace swaps the old hours for exactly the new ones', async () => {
    if (!TEST_DATABASE_URL) return;

    const saved = await availabilityService.setInstructorSchedule(tenantId, instructorId, [
      { dayOfWeek: 2, startTime: '08:00', endTime: '12:00' },
      { dayOfWeek: 5, startTime: '13:00', endTime: '18:00' },
    ]);

    expect(saved).toHaveLength(2);
    expect(await activeHours()).toEqual([
      { day_of_week: 2, start_time: '08:00:00', end_time: '12:00:00' },
      { day_of_week: 5, start_time: '13:00:00', end_time: '18:00:00' },
    ]);
  });

  it('failed calls always give their connection back: more failures than the pool size (20), then a normal query still works', async () => {
    if (!TEST_DATABASE_URL) return;

    for (let i = 0; i < 25; i++) {
      await expect(
        availabilityService.setInstructorSchedule(tenantId, instructorId, [
          { dayOfWeek: 4, startTime: '25:99', endTime: '26:00' },
        ])
      ).rejects.toThrow();
    }

    // If any client had leaked, the app pool (max 20) would be exhausted and
    // this would time out instead of answering.
    const hours = await availabilityService.getInstructorAvailability(instructorId, tenantId);
    expect(hours.map((h) => h.dayOfWeek)).toEqual([1, 3]);
  }, 60000);
});
