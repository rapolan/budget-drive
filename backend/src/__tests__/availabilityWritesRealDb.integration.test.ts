import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for fix/health-check-and-small-fixes
 * (docs/ARCHITECTURE.md section 56): the three instructor-hours API calls
 * that wrote `instructor_availability.notes` - a column no migration
 * creates - now succeed on a database built from the migrations.
 *
 *   POST /availability/instructor/:id            (create one slot)
 *   PUT  /availability/:id                        (update a slot)
 *   POST /availability/instructor/:id/schedule    (replace the schedule)
 *
 * Before the fix all three answered 500 (`column "notes" ... does not
 * exist`); the schedule call also deactivated every existing slot first,
 * so it wiped the instructor's hours. A `notes` field a client still sends
 * is ignored.
 *
 * A mocked test cannot see a missing column, so this runs the real app
 * against a real migrated database. Fake names/emails only.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Migrations
 * must already be applied (`npm run migrate`).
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

describe('real-Postgres: instructor-hours API calls succeed on a migrated database', () => {
  let pool: Pool;
  let app: import('express').Express;
  let tenantId: string;
  let userId: string;
  let instructorId: string;
  let token: string;
  const stamp = Date.now();

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });

    const tenant = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Hours Test School', $1, $2, 'active', 'basic') RETURNING id`,
      [`hours-test-${stamp}`, `hours-test-${stamp}@example.com`]
    );
    tenantId = tenant.rows[0].id;
    const user = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Hours Test Owner') RETURNING id`,
      [`hours-owner-${stamp}@example.com`, '$2b$10$' + 'x'.repeat(53)]
    );
    userId = user.rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'owner', 'active')`,
      [userId, tenantId]
    );
    const instructor = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
       VALUES ($1, 'Hours Test Instructor', $2, '555-0100', CURRENT_DATE, 'active', '92101') RETURNING id`,
      [tenantId, `hours-instructor-${stamp}@example.com`]
    );
    instructorId = instructor.rows[0].id;
    token = jwt.sign(
      { userId, tenantId, email: `hours-owner-${stamp}@example.com`, role: 'owner', tv: 0 },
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

  const auth = () => ({ Authorization: `Bearer ${token}` });

  it('POST /availability/instructor/:id creates a slot (201), ignoring a notes field', async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await request(app)
      .post(`/api/v1/availability/instructor/${instructorId}`)
      .set(auth())
      .send({ dayOfWeek: 1, startTime: '09:00', endTime: '17:00', maxStudents: 3, notes: 'ignored' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const stored = await pool.query(
      `SELECT day_of_week, start_time::text, end_time::text, max_students, is_active
       FROM instructor_availability WHERE id = $1 AND tenant_id = $2`,
      [res.body.data.id, tenantId]
    );
    expect(stored.rows[0]).toEqual({
      day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00', max_students: 3, is_active: true,
    });
  });

  it('PUT /availability/:id updates a slot (200), ignoring a notes field; notes alone is a clean 400, not a 500', async () => {
    if (!TEST_DATABASE_URL) return;

    const created = await pool.query(
      `INSERT INTO instructor_availability (tenant_id, instructor_id, day_of_week, start_time, end_time)
       VALUES ($1, $2, 2, '09:00', '12:00') RETURNING id`,
      [tenantId, instructorId]
    );
    const id = created.rows[0].id;

    const res = await request(app)
      .put(`/api/v1/availability/${id}`)
      .set(auth())
      .send({ endTime: '15:00', notes: 'ignored' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const stored = await pool.query('SELECT end_time::text FROM instructor_availability WHERE id = $1', [id]);
    expect(stored.rows[0].end_time).toBe('15:00:00');

    const notesOnly = await request(app).put(`/api/v1/availability/${id}`).set(auth()).send({ notes: 'only notes' });
    expect(notesOnly.status).toBe(400);
    expect(notesOnly.body.error).toBe('No fields to update');
  });

  it('POST /availability/instructor/:id/schedule replaces the schedule (200) and the new hours are stored active', async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await request(app)
      .post(`/api/v1/availability/instructor/${instructorId}/schedule`)
      .set(auth())
      .send({
        schedule: [
          { dayOfWeek: 3, startTime: '08:00', endTime: '12:00', notes: 'ignored' },
          { dayOfWeek: 4, startTime: '13:00', endTime: '18:00' },
        ],
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(2);

    const active = await pool.query(
      `SELECT day_of_week FROM instructor_availability
       WHERE instructor_id = $1 AND tenant_id = $2 AND is_active = true ORDER BY day_of_week`,
      [instructorId, tenantId]
    );
    // Exactly the new schedule - earlier slots were deactivated, the new ones are active.
    expect(active.rows.map((r) => r.day_of_week)).toEqual([3, 4]);
  });
});
