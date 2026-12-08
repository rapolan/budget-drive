import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for the instructor cancel reason (fix/permissions-pr-b,
 * docs/ARCHITECTURE.md §71):
 *   - an instructor cancelling their own lesson must say why;
 *   - "Student asked to cancel" keeps today's rule: a late-cancellation fee
 *     flag when the start is inside the fee window;
 *   - "Instructor / school cancelled" never creates a fee flag;
 *   - outside the window there is no flag either way;
 *   - the reason is stored on the lesson (Lesson History shows it);
 *   - another instructor's lesson is 403 and a viewer is 403, nothing changes;
 *   - the office's cancel (no reason sent) is unchanged.
 * Each request sends exactly what the frontend sends: the instructor's
 * CancelLessonDialog -> lessonsApi.cancel(id, false, reason) posts
 * { allowCorrection: false, cancelReason }; the office's confirm posts
 * { allowCorrection: false }.
 *
 * Lesson times are set relative to the real clock in the school's
 * timezone (in SQL), so "inside the window" is 3 hours from now and
 * "outside" is 5 days from now. Fake school only. Gated behind
 * TEST_DATABASE_URL (early return per test); migration 012 must be applied.
 */

vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: vi.fn(async () => {}) };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);
const TZ = 'America/Los_Angeles';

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

describe('real-Postgres: instructor cancel reason and the late-cancellation fee (fix/permissions-pr-b)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');

  const stamp = Date.now();
  let tid: string;
  let mine: string;
  let theirs: string;
  let enrollmentId: string;
  let studentId: string;
  const users: Record<'instructor' | 'viewer' | 'staff', string> = { instructor: '', viewer: '', staff: '' };

  const token = (userId: string, role: string) =>
    jwt.sign({ userId, tenantId: tid, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });

  const cancel = (lessonId: string, role: keyof typeof users, body: object) =>
    request(app)
      .post(`/api/v1/lessons/${lessonId}/cancel`)
      .set('Authorization', `Bearer ${token(users[role], role)}`)
      .send(body);

  async function makeUser(role: string, instructorId: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@cancel.example.com`,
        PASSWORD_HASH,
        `Cancel ${role}`,
      ])
    ).rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
      [id, tid, role, instructorId]
    );
    return id;
  }

  /** A scheduled lesson starting `offset` from now, on the school's own clock. */
  async function lessonStartingIn(offset: string, instructorId = mine): Promise<string> {
    return (
      await pool.query(
        `WITH t AS (SELECT (now() AT TIME ZONE $4) + $5::interval AS local)
         INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
         SELECT $1, $2, $3, 'behind_wheel', t.local::date, date_trunc('minute', t.local)::time,
                (date_trunc('minute', t.local) + interval '1 hour')::time, 1, 100, 'scheduled'
         FROM t RETURNING id`,
        [tid, enrollmentId, instructorId, TZ, offset]
      )
    ).rows[0].id;
  }

  const flagsFor = async (lessonId: string) =>
    (await pool.query(`SELECT amount, reason, status FROM fee_flags WHERE lesson_id = $1 AND tenant_id = $2`, [lessonId, tid])).rows;
  const lessonRow = async (lessonId: string) =>
    (await pool.query(`SELECT status, cancel_reason FROM lessons WHERE id = $1 AND tenant_id = $2`, [lessonId, tid])).rows[0];
  async function fingerprint(): Promise<string> {
    const rows = await pool.query(
      `SELECT md5(coalesce((SELECT string_agg(row_to_json(l)::text, '|' ORDER BY l.id) FROM lessons l WHERE l.tenant_id = $1), '')
        || coalesce((SELECT string_agg(row_to_json(f)::text, '|' ORDER BY f.id) FROM fee_flags f WHERE f.tenant_id = $1), '')
        || coalesce((SELECT string_agg(row_to_json(n)::text, '|' ORDER BY n.id) FROM notification_queue n WHERE n.tenant_id = $1), '')) AS h`,
      [tid]
    );
    return rows.rows[0].h;
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    studentService = await import('../services/studentService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        ['Cancel Reason School', `cancel-reason-${stamp}`, `cancel-reason-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number, cancellation_fee_window_hours, cancellation_fee_amount)
       VALUES ($1, 'Cancel Reason School', $2, 'E0000', 24, 50)`,
      [tid, TZ]
    );
    const makeInstructor = async (name: string) =>
      (
        await pool.query(
          `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date) VALUES ($1, $2, $3, '555-0199', '2026-01-01') RETURNING id`,
          [tid, name, `i-${crypto.randomUUID()}@cancel.example.com`]
        )
      ).rows[0].id as string;
    mine = await makeInstructor('Ivy Instructor');
    theirs = await makeInstructor('Ian Instructor');
    users.instructor = await makeUser('instructor', mine);
    users.viewer = await makeUser('viewer');
    users.staff = await makeUser('staff');

    const student = await studentService.createStudent(tid, {
      fullName: 'Casey Cancel',
      firstName: 'Casey',
      lastName: 'Cancel',
      phone: '555-0100',
      email: `casey-${crypto.randomUUID()}@example.com`,
    } as Parameters<typeof studentService.createStudent>[1]);
    studentId = student.id;
    enrollmentId = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2', [studentId, tid])).rows[0].id;
    await pool.query(`UPDATE enrollments SET assigned_instructor_id = $2 WHERE id = $1`, [enrollmentId, mine]);
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const table of ['notification_queue', 'fee_flags', 'students', 'instructors', 'user_tenant_memberships', 'tenant_settings']) {
        await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
      }
      await client.query('DELETE FROM tenants WHERE id = $1', [tid]);
      await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [Object.values(users)]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    await pool.end();
  });

  it('instructor + "Student asked to cancel" inside the fee window -> late-cancellation flag; reason stored', async () => {
    if (!TEST_DATABASE_URL) return;
    const lessonId = await lessonStartingIn('3 hours');
    const res = await cancel(lessonId, 'instructor', { allowCorrection: false, cancelReason: 'student_requested' });
    expect(res.status).toBe(200);
    expect(res.body.data.cancelReason).toBe('student_requested');
    expect(res.body.data).not.toHaveProperty('cost'); // still no price for an instructor (§70)
    expect(await lessonRow(lessonId)).toEqual({ status: 'cancelled', cancel_reason: 'student_requested' });
    const flags = await flagsFor(lessonId);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ reason: 'Late cancellation', status: 'outstanding' });
    expect(Number(flags[0].amount)).toBe(50);
  });

  it('instructor + "Instructor / school cancelled" inside the fee window -> no flag; reason stored', async () => {
    if (!TEST_DATABASE_URL) return;
    const lessonId = await lessonStartingIn('3 hours');
    const res = await cancel(lessonId, 'instructor', { allowCorrection: false, cancelReason: 'instructor_or_school' });
    expect(res.status).toBe(200);
    expect(await lessonRow(lessonId)).toEqual({ status: 'cancelled', cancel_reason: 'instructor_or_school' });
    expect(await flagsFor(lessonId)).toEqual([]);
  });

  it.each(['student_requested', 'instructor_or_school'])('outside the fee window (5 days ahead) -> no flag for "%s"', async (cancelReason) => {
    if (!TEST_DATABASE_URL) return;
    const lessonId = await lessonStartingIn('5 days');
    const res = await cancel(lessonId, 'instructor', { allowCorrection: false, cancelReason });
    expect(res.status).toBe(200);
    expect((await lessonRow(lessonId)).cancel_reason).toBe(cancelReason);
    expect(await flagsFor(lessonId)).toEqual([]);
  });

  it('instructor with no reason, or a made-up one -> 400 and nothing changes', async () => {
    if (!TEST_DATABASE_URL) return;
    const lessonId = await lessonStartingIn('3 hours');
    const before = await fingerprint();
    for (const body of [{ allowCorrection: false }, { allowCorrection: false, cancelReason: null }, { allowCorrection: false, cancelReason: 'weather' }]) {
      expect((await cancel(lessonId, 'instructor', body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await fingerprint()).toBe(before);
    expect((await lessonRow(lessonId)).status).toBe('scheduled');
  });

  it("another instructor's lesson -> 403 and nothing changes (even with a reason)", async () => {
    if (!TEST_DATABASE_URL) return;
    const theirLesson = await lessonStartingIn('3 hours', theirs);
    const before = await fingerprint();
    const res = await cancel(theirLesson, 'instructor', { allowCorrection: false, cancelReason: 'student_requested' });
    expect(res.status).toBe(403);
    expect(await fingerprint()).toBe(before);
    expect(await flagsFor(theirLesson)).toEqual([]);
  });

  it('viewer -> 403 (read-only) and nothing changes', async () => {
    if (!TEST_DATABASE_URL) return;
    const lessonId = await lessonStartingIn('3 hours');
    const before = await fingerprint();
    for (const body of [{ allowCorrection: false }, { allowCorrection: false, cancelReason: 'student_requested' }]) {
      expect((await cancel(lessonId, 'viewer', body)).status).toBe(403);
    }
    expect(await fingerprint()).toBe(before);
  });

  it('office cancel is unchanged: no reason asked, late-cancellation flag inside the window, cancel_reason stays NULL', async () => {
    if (!TEST_DATABASE_URL) return;
    const lessonId = await lessonStartingIn('3 hours');
    const res = await cancel(lessonId, 'staff', { allowCorrection: false });
    expect(res.status).toBe(200);
    expect(await lessonRow(lessonId)).toEqual({ status: 'cancelled', cancel_reason: null });
    expect(await flagsFor(lessonId)).toHaveLength(1);
  });

  it('correcting a cancelled lesson to completed clears its cancel reason', async () => {
    if (!TEST_DATABASE_URL) return;
    const lessonId = await lessonStartingIn('5 days');
    expect((await cancel(lessonId, 'instructor', { allowCorrection: false, cancelReason: 'instructor_or_school' })).status).toBe(200);
    const corrected = await request(app)
      .post(`/api/v1/lessons/${lessonId}/complete`)
      .set('Authorization', `Bearer ${token(users.instructor, 'instructor')}`)
      .send({ allowCorrection: true });
    expect(corrected.status).toBe(200);
    expect(await lessonRow(lessonId)).toEqual({ status: 'completed', cancel_reason: null });
  });
});
