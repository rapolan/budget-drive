import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for fix/availability-remaining-gates
 * (docs/ARCHITECTURE.md section 58), against the real app:
 *
 *   - A brand-new school created the way self-service signup creates it
 *     (createTenantWithOwner, onboarding NOT completed) - its owner can
 *     still save scheduling settings exactly as the onboarding wizard's
 *     StepDefaults does (PUT /availability/settings with
 *     bufferTimeBetweenLessons), and the value is stored.
 *   - Staff of the same school get 403 and the stored value is unchanged.
 *   - A time-off request with an invalid time ("25:99") is a 400 and no
 *     row is written (it used to fail inside Postgres as a 500). (reason must
 *     be one of the instructor_time_off_reason_check codes, e.g. 'personal'.)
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

describe('real-Postgres: settings gate, onboarding save, and time validation', () => {
  let pool: Pool;
  let app: import('express').Express;
  let tenantId: string;
  let ownerId: string;
  let staffId: string;
  let instructorId: string;
  const stamp = Date.now();

  const token = (userId: string, role: string) =>
    jwt.sign({ userId, tenantId, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });

  async function storedBuffer(): Promise<number> {
    const r = await pool.query('SELECT buffer_time_between_lessons FROM scheduling_settings WHERE tenant_id = $1', [tenantId]);
    return Number(r.rows[0].buffer_time_between_lessons);
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    const { createTenantWithOwner } = await import('../services/tenantSignupService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });

    // Exactly what self-service signup does: a new school whose owner has
    // not finished the setup wizard yet.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = await createTenantWithOwner(
        {
          tenantName: `Onboarding Gate School ${stamp}`,
          tenantSlugBase: `onboarding-gate-${stamp}`,
          tenantEmail: `office-${stamp}@onboarding-gate.example.com`,
          ownerEmail: `owner-${stamp}@onboarding-gate.example.com`,
          ownerFullName: 'Onboarding Owner',
          ownerPasswordHash: '$2b$10$' + 'x'.repeat(53),
          planTier: 'basic',
        },
        client
      );
      await client.query('COMMIT');
      tenantId = created.tenantId;
      ownerId = created.userId;
    } finally {
      client.release();
    }

    const staff = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Gate Staff') RETURNING id`,
      [`staff-${stamp}@onboarding-gate.example.com`, '$2b$10$' + 'x'.repeat(53)]
    );
    staffId = staff.rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'staff', 'active')`,
      [staffId, tenantId]
    );
    const instructor = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
       VALUES ($1, 'Gate Instructor', $2, '555-0100', CURRENT_DATE, 'active', '92101') RETURNING id`,
      [tenantId, `instructor-${stamp}@onboarding-gate.example.com`]
    );
    instructorId = instructor.rows[0].id;
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    if (tenantId) {
      for (const table of ['instructor_time_off', 'instructors', 'scheduling_settings', 'user_tenant_memberships', 'tenant_settings']) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
      }
    }
    for (const id of [ownerId, staffId]) if (id) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    if (tenantId) await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await pool.end();
  });

  it('the new school\'s owner, mid-onboarding, saves the wizard\'s scheduling defaults (200, stored)', async () => {
    if (!TEST_DATABASE_URL) return;
    const onboarding = await pool.query('SELECT onboarding_completed_at FROM tenant_settings WHERE tenant_id = $1', [tenantId]);
    expect(onboarding.rows[0].onboarding_completed_at).toBeNull(); // really mid-onboarding

    const res = await request(app)
      .put('/api/v1/availability/settings')
      .set('Authorization', `Bearer ${token(ownerId, 'owner')}`)
      .send({ bufferTimeBetweenLessons: 45 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(await storedBuffer()).toBe(45);
  });

  it('staff of the same school get 403 on saving settings and the stored value is unchanged; reading still works', async () => {
    if (!TEST_DATABASE_URL) return;
    const before = await storedBuffer();

    const res = await request(app)
      .put('/api/v1/availability/settings')
      .set('Authorization', `Bearer ${token(staffId, 'staff')}`)
      .send({ bufferTimeBetweenLessons: 5 });
    expect(res.status).toBe(403);
    expect(await storedBuffer()).toBe(before);

    const read = await request(app).get('/api/v1/availability/settings').set('Authorization', `Bearer ${token(staffId, 'staff')}`);
    expect(read.status).toBe(200);
  });

  it('time off with an invalid time is a 400 and writes nothing; a valid one is saved', async () => {
    if (!TEST_DATABASE_URL) return;
    const path = `/api/v1/availability/instructor/${instructorId}/time-off`;

    const bad = await request(app)
      .post(path)
      .set('Authorization', `Bearer ${token(staffId, 'staff')}`)
      .send({ startDate: '2099-07-01', endDate: '2099-07-01', reason: 'personal', startTime: '25:99', endTime: '12:00' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Invalid time for startTime. Use 24-hour HH:MM, for example 09:30.');
    const none = await pool.query('SELECT count(*)::int AS n FROM instructor_time_off WHERE tenant_id = $1', [tenantId]);
    expect(none.rows[0].n).toBe(0);

    const good = await request(app)
      .post(path)
      .set('Authorization', `Bearer ${token(staffId, 'staff')}`)
      .send({ startDate: '2099-07-01', endDate: '2099-07-01', reason: 'personal', startTime: '10:00', endTime: '12:00' });
    expect(good.status).toBe(201);
    const saved = await pool.query('SELECT start_time::text, end_time::text FROM instructor_time_off WHERE tenant_id = $1', [tenantId]);
    expect(saved.rows).toEqual([{ start_time: '10:00:00', end_time: '12:00:00' }]);
  });
});
