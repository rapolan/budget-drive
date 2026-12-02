import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { TIME_OFF_REASONS } from '../utils/timeOffReasons';

/**
 * Real-Postgres proof for fix/time-off-reason-dropdown (docs/ARCHITECTURE.md
 * section 59), through the real app:
 *   - every value in TIME_OFF_REASONS actually saves (201) and is stored
 *     exactly as sent - so the list can never contain a value the
 *     database's CHECK constraint would reject;
 *   - the constraint itself allows exactly this set (read from
 *     pg_constraint), so a value the database accepts can't be missing
 *     from the list either;
 *   - the free-text values the old form produced ("Vacation", "Sick leave")
 *     are a 400 and store nothing (they used to be a 500).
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

describe('real-Postgres: every allowed time-off reason saves; free text is a 400', () => {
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
       VALUES ('Time Off Reasons School', $1, $2, 'active', 'basic') RETURNING id`,
      [`time-off-reasons-${stamp}`, `time-off-reasons-${stamp}@example.com`]
    );
    tenantId = tenant.rows[0].id;
    const user = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Reasons Staff') RETURNING id`,
      [`reasons-staff-${stamp}@example.com`, '$2b$10$' + 'x'.repeat(53)]
    );
    userId = user.rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'staff', 'active')`,
      [userId, tenantId]
    );
    const instructor = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
       VALUES ($1, 'Reasons Instructor', $2, '555-0100', CURRENT_DATE, 'active', '92101') RETURNING id`,
      [tenantId, `reasons-instructor-${stamp}@example.com`]
    );
    instructorId = instructor.rows[0].id;
    token = jwt.sign({ userId, tenantId, email: `reasons-staff-${stamp}@example.com`, role: 'staff', tv: 0 }, JWT_SECRET, {
      expiresIn: '1h',
    });
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    if (tenantId) {
      for (const table of ['instructor_time_off', 'instructors', 'user_tenant_memberships']) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
      }
    }
    if (userId) await pool.query('DELETE FROM users WHERE id = $1', [userId]);
    if (tenantId) await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await pool.end();
  });

  const createTimeOff = (reason: unknown) =>
    request(app)
      .post(`/api/v1/availability/instructor/${instructorId}/time-off`)
      .set('Authorization', `Bearer ${token}`)
      .send({ startDate: '2099-08-03', endDate: '2099-08-04', reason });

  it('every allowed reason saves (201) and is stored exactly as sent', async () => {
    if (!TEST_DATABASE_URL) return;

    for (const reason of TIME_OFF_REASONS) {
      const res = await createTimeOff(reason);
      expect(res.status, `reason "${reason}"`).toBe(201);
      const stored = await pool.query('SELECT reason FROM instructor_time_off WHERE id = $1 AND tenant_id = $2', [
        res.body.data.id,
        tenantId,
      ]);
      expect(stored.rows[0].reason).toBe(reason);
    }

    const count = await pool.query('SELECT count(*)::int AS n FROM instructor_time_off WHERE tenant_id = $1', [tenantId]);
    expect(count.rows[0].n).toBe(TIME_OFF_REASONS.length);
  });

  it('the database CHECK constraint allows exactly the shared list - no more, no less', async () => {
    if (!TEST_DATABASE_URL) return;

    const def = await pool.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'instructor_time_off_reason_check'`
    );
    const inConstraint = [...String(def.rows[0].def).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(inConstraint).toEqual([...TIME_OFF_REASONS].sort());
  });

  it.each([['Vacation'], ['Sick leave'], ['']])('reason %j is a 400 that lists the choices, and nothing is stored', async (reason) => {
    if (!TEST_DATABASE_URL) return;
    const before = await pool.query('SELECT count(*)::int AS n FROM instructor_time_off WHERE tenant_id = $1', [tenantId]);

    const res = await createTimeOff(reason);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid reason. Choose one of: vacation, sick, personal, training, maintenance, holiday, other.');
    const after = await pool.query('SELECT count(*)::int AS n FROM instructor_time_off WHERE tenant_id = $1', [tenantId]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});
