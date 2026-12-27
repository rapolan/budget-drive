import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, PoolClient } from 'pg';
import { snapshotHash } from '../utils/canonicalJson';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof of fix/complete-once (docs/ARCHITECTURE.md §109,
 * docs/TESTING.md §2.150): POST /enrollments/:id/complete writes a completion
 * once. Certificates use its date, so a second request changes nothing.
 *
 * Fake data only. Gated behind TEST_DATABASE_URL (early return per test),
 * same convention as every other *RealDb.integration.test.ts file.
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

describe('real-Postgres: a program is completed once (fix/complete-once)', () => {
  let pool: Pool;
  let app: import('express').Express;
  const stamp = Date.now();
  const tenants: string[] = [];
  const users: Record<string, string> = {};
  let school: string;
  let otherSchool: string;

  async function makeTenant(label: string): Promise<string> {
    const { rows } = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
      [`Complete Once ${label}`, `complete-once-${label}-${stamp}`, `complete-once-${label}-${stamp}@example.com`]
    );
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number)
       VALUES ($1, 'Complete Once School', 'America/Los_Angeles', 'E0000')`,
      [rows[0].id]
    );
    tenants.push(rows[0].id);
    return rows[0].id;
  }

  async function makeUser(key: string, tid: string, role: string) {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`,
      [`${key}-${stamp}@complete-once.example.com`, '$2b$10$' + 'x'.repeat(53), `Complete Once ${key}`]
    );
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`,
      [rows[0].id, tid, role]
    );
    users[key] = rows[0].id;
  }

  async function makeEnrollment(opts: { status?: string; dob?: string | null } = {}): Promise<string> {
    const { status = 'active', dob = '1990-03-15' } = opts;
    const student = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
       VALUES ($1, 'Fern Fake', 'Fern', 'Fake', $2) RETURNING id`,
      [school, dob]
    );
    const { rows } = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, status)
       VALUES ($1, $2, 'driver_training', 6, $3) RETURNING id`,
      [school, student.rows[0].id, status]
    );
    return rows[0].id;
  }

  const post = (path: string, role: string, body: object = {}, tid = school, user = role) =>
    request(app)
      .post(`/api/v1/enrollments/${path}`)
      .set(
        'Authorization',
        `Bearer ${jwt.sign({ userId: users[user], tenantId: tid, email: `${user}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`
      )
      .send(body);
  // What the page sends: { completionReason: undefined }, which is {} on the wire.
  const complete = (id: string, role = 'owner', body: object = {}) => post(`${id}/complete`, role, body);

  const stored = async (id: string) =>
    (await pool.query(`SELECT *, completed_at::text AS completed_at_text FROM enrollments WHERE id = $1`, [id])).rows[0];

  const setDate = (id: string, utc: string) =>
    pool.query(`UPDATE enrollments SET completed_at = $2 WHERE id = $1`, [id, utc]);

  /** Runs `act` while the row is locked, and lets go once `waiting` requests wait for it. */
  async function whileLocked<T>(id: string, waiting: number, act: () => Promise<T>, before?: (c: PoolClient) => Promise<unknown>) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT 1 FROM enrollments WHERE id = $1 FOR UPDATE', [id]);
      const { pid } = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0];
      const result = act();
      const waiters = async () =>
        (
          await pool.query(
            `WITH RECURSIVE w AS (
               SELECT a.pid FROM pg_stat_activity a WHERE $1::int = ANY(pg_blocking_pids(a.pid))
               UNION SELECT a.pid FROM pg_stat_activity a JOIN w ON w.pid = ANY(pg_blocking_pids(a.pid)))
             SELECT count(*)::int AS n FROM w`,
            [pid]
          )
        ).rows[0].n as number;
      const until = Date.now() + 5000;
      while ((await waiters()) < waiting && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
      expect(await waiters()).toBe(waiting);
      await before?.(client);
      await client.query('COMMIT');
      return await result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    const { vi } = await import('vitest');
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    school = await makeTenant('a');
    otherSchool = await makeTenant('b');
    for (const role of ['owner', 'admin', 'staff', 'instructor', 'viewer']) await makeUser(role, school, role);
    await makeUser('other-owner', otherSchool, 'owner');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) {
      for (const table of ['enrollments', 'students', 'user_tenant_memberships', 'scheduling_settings', 'tenant_settings']) {
        await pool.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
      }
      await pool.query('DELETE FROM tenants WHERE id = $1', [tid]);
    }
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [Object.values(users)]);
    await pool.end();
  });

  it('completing again changes nothing: same date, person, reason and hash', async () => {
    if (!TEST_DATABASE_URL) return;
    const id = await makeEnrollment();
    const first = await complete(id, 'owner', { completionReason: 'All hours driven' });
    expect(first.status).toBe(200);
    expect(first.body.message).toBe('Enrollment marked complete');
    expect(first.body.data.completionHash).toMatch(/^[0-9a-f]{64}$/);
    await setDate(id, '2026-11-01 18:00:00');
    const before = await stored(id);

    const again = await complete(id, 'admin', { completionReason: 'Another reason' });
    expect(again.status).toBe(200);
    expect(await stored(id)).toEqual(before);
    expect(again.body.message).toBe('Already marked complete');
    expect(before.completed_by).toBe(users.owner);
    expect(again.body.data).toEqual({ ...first.body.data, completedAt: '2026-11-01T18:00:00.000Z' });
  });

  it('answers with the record even if the birth date is gone by now: nothing is being completed', async () => {
    if (!TEST_DATABASE_URL) return;
    const id = await makeEnrollment();
    await complete(id);
    await pool.query('UPDATE students SET date_of_birth = NULL WHERE id = (SELECT student_id FROM enrollments WHERE id = $1)', [id]);
    const again = await complete(id);
    expect(again.status).toBe(200);
    expect(again.body.message).toBe('Already marked complete');
  });

  it('two requests at the same moment: one writes, both answer what it saved', async () => {
    if (!TEST_DATABASE_URL) return;
    const id = await makeEnrollment();
    const [a, b] = await whileLocked(id, 2, () =>
      Promise.all([
        complete(id, 'owner', { completionReason: 'From the owner' }),
        complete(id, 'admin', { completionReason: 'From the admin' }),
      ])
    );
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.data).toEqual(b.body.data);
    expect([a.body.message, b.body.message].sort()).toEqual(['Already marked complete', 'Enrollment marked complete']);
    const row = await stored(id);
    expect(new Date(a.body.data.completedAt).toISOString()).toBe(`${row.completed_at_text.replace(' ', 'T').padEnd(23, '0')}Z`);
    expect(row.completion_hash).toBe(a.body.data.completionHash);
  });

  it('withdrawn while a completion waits: it stays withdrawn', async () => {
    if (!TEST_DATABASE_URL) return;
    const id = await makeEnrollment();
    const res = await whileLocked(
      id,
      1,
      () => Promise.all([complete(id)]).then(([r]) => r),
      (client) => client.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [id])
    );
    expect(res.status).toBe(409);
    expect(await stored(id)).toMatchObject({ status: 'withdrawn', completed: false, completed_at: null, completion_hash: null });
  });

  it('after a reopen, completing is a new completion with a new date', async () => {
    if (!TEST_DATABASE_URL) return;
    const id = await makeEnrollment();
    await complete(id, 'owner');
    await setDate(id, '2026-11-01 18:00:00');
    const old = await stored(id);
    expect((await post(`${id}/reopen`, 'owner', { reason: 'One lesson was missing' })).status).toBe(200);

    const since = Date.now();
    const again = await complete(id, 'admin');
    expect(again.body.message).toBe('Enrollment marked complete');
    const row = await stored(id);
    expect(row).toMatchObject({ completed: true, status: 'completed', completed_by: users.admin });
    expect(new Date(again.body.data.completedAt).getTime()).toBeGreaterThan(since - 5000);
    expect(row.completion_hash).not.toBe(old.completion_hash);
    // The hash is of the agreed fields (§125), with the date that was saved.
    expect(row.completion_hash).toBe(
      snapshotHash({
        v: 'bdp.completion.v2', enrollmentId: id, programType: 'driver_training', completedAt: again.body.data.completedAt,
        hoursRequired: '6.00', hoursTaught: '0.00', hoursElsewhere: '0.00', hoursTotal: '0.00',
      })
    );
  });

  it.each([
    ['withdrawn', 'This program was withdrawn, so it can\'t be marked complete.'],
    ['suspended', 'This program is not active, so it can\'t be marked complete.'],
    ['inactive', 'This program is not active, so it can\'t be marked complete.'],
  ])('a %s program is refused in plain words, and nothing changes', async (status, words) => {
    if (!TEST_DATABASE_URL) return;
    const id = await makeEnrollment({ status });
    const before = await stored(id);
    const res = await complete(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(words);
    expect(await stored(id)).toEqual(before);
  });

  it('the birth date and guardian checks still apply', async () => {
    if (!TEST_DATABASE_URL) return;
    const unknown = await complete(await makeEnrollment({ dob: null }));
    expect([unknown.status, unknown.body.code]).toEqual([400, 'DOB_REQUIRED']);
    const minor = await complete(await makeEnrollment({ dob: '2011-03-15' }));
    expect(minor.status).toBe(400);
    expect(minor.body.error).toMatch(/no linked guardian/);
  });

  it('another school gets a 404, complete or not', async () => {
    if (!TEST_DATABASE_URL) return;
    const done = await makeEnrollment();
    await complete(done);
    for (const id of [done, await makeEnrollment()]) {
      const before = await stored(id);
      expect((await post(`${id}/complete`, 'owner', {}, otherSchool, 'other-owner')).status).toBe(404);
      expect(await stored(id)).toEqual(before);
    }
  });

  it.each(['staff', 'instructor', 'viewer'])('%s is refused, complete or not', async (role) => {
    if (!TEST_DATABASE_URL) return;
    const id = await makeEnrollment();
    expect((await complete(id, role)).status).toBe(403);
    expect((await stored(id)).completed).toBe(false);
    await complete(id);
    expect((await complete(id, role)).status).toBe(403);
  });
});
