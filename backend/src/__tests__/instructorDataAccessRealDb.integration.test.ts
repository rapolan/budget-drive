import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { removePayments } from './fixtures/removePayments';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for fix/instructor-data-leaks (docs/ARCHITECTURE.md
 * "Instructor data access"). Fake school, fake names and emails only.
 *
 * Covers:
 *   - GET /students/:id/enrollments: an instructor sees only students they
 *     are assigned to (403 otherwise, like GET /students/:id), and never any
 *     money (no price, balance or payment arrangement, at any depth);
 *     owner/admin/staff unchanged; another school's student id is 404 with
 *     no data for every role;
 *   - GET /students/status/:status is gone (404 for every role).
 *
 * The database is never mocked. Gated behind TEST_DATABASE_URL (early
 * return per test). To run:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/instructorDataAccessRealDb.integration.test.ts
 */

vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: vi.fn(async () => {}) };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);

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

/** Every money field name a response could carry, at any depth. */
const MONEY_KEYS = new Set([
  'balance', 'paymentSummary', 'hasOutstandingFee', 'outstandingFeeAmount',
  'credit', 'creditBalance', 'owed', 'outstandingBalance', 'totalPaid', 'amountPaid',
  'totalCost', 'cost', 'price', 'amount',
  'paymentArrangementSetAt', 'paymentArrangementSetBy', 'paymentArrangementNote',
]);
function moneyKeysIn(value: unknown, path = '$', found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v, i) => moneyKeysIn(v, `${path}[${i}]`, found));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (MONEY_KEYS.has(k)) found.push(`${path}.${k}`);
      moneyKeysIn(v, `${path}.${k}`, found);
    }
  }
  return found;
}

describe('real-Postgres: instructor data access (fix/instructor-data-leaks)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');

  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];

  const token = (userId: string, role: string, tid: string) =>
    jwt.sign({ userId, tenantId: tid, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, {
      expiresIn: '1h',
    });

  async function makeTenant(label: string): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier)
         VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Access ${label} School`, `access-${label}-${stamp}`, `access-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number)
       VALUES ($1, $2, 'America/Los_Angeles', 'E0000')`,
      [tid, `Access ${label} School`]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string, instructorId: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@access.example.com`,
        PASSWORD_HASH,
        `Access ${role}`,
      ])
    ).rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
      [id, tid, role, instructorId]
    );
    users.push(id);
    return id;
  }

  async function makeInstructor(tid: string, name: string): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date)
         VALUES ($1, $2, $3, '555-0199', '2026-01-01') RETURNING id`,
        [tid, name, `instructor-${crypto.randomUUID()}@access.example.com`]
      )
    ).rows[0].id;
  }

  /**
   * A student with money on every enrollment: a BTW enrollment with a price,
   * a lesson, a payment and a payment arrangement, plus a priced DE one -
   * both assigned to `instructorId`.
   */
  async function makeStudentWithMoney(tid: string, instructorId: string, setBy: string, name: string) {
    const [firstName, lastName] = name.split(' ');
    const student = await studentService.createStudent(tid, {
      fullName: name,
      firstName,
      lastName,
      phone: '555-0100',
      email: `${firstName.toLowerCase()}-${crypto.randomUUID()}@example.com`,
    } as Parameters<typeof studentService.createStudent>[1]);
    const btw = (
      await pool.query('SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2', [student.id, tid])
    ).rows[0].id as string;
    await pool.query(
      `UPDATE enrollments SET total_cost = 300, assigned_instructor_id = $2,
              payment_arrangement_set_at = now(), payment_arrangement_set_by = $3, payment_arrangement_note = 'Pays monthly'
       WHERE id = $1`,
      [btw, instructorId, setBy]
    );
    await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
       VALUES ($1, $2, $3, 'behind_wheel', CURRENT_DATE - 10, '09:00:00', '10:00:00', 1, 100, 'completed')`,
      [tid, btw, instructorId]
    );
    await pool.query(
      `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
       VALUES ($1, $2, '2026-11-01', 120, 'cash', 'lesson_payment', 'confirmed')`,
      [tid, btw]
    );
    await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, total_cost, de_delivery_mode, hours_required, assigned_instructor_id)
       VALUES ($1, $2, 'driver_education', 'active', 75, 'online', 30, $3)`,
      [tid, student.id, instructorId]
    );
    return student.id as string;
  }

  async function makeSchool(label: string) {
    const tid = await makeTenant(label);
    const mine = await makeInstructor(tid, 'Ivy Instructor');
    const theirs = await makeInstructor(tid, 'Ian Instructor');
    const owner = await makeUser(tid, 'owner');
    return {
      tid,
      owner,
      admin: await makeUser(tid, 'admin'),
      staff: await makeUser(tid, 'staff'),
      instructorUser: await makeUser(tid, 'instructor', mine),
      unlinkedInstructorUser: await makeUser(tid, 'instructor', null),
      assigned: await makeStudentWithMoney(tid, mine, owner, 'Amy Assigned'),
      unassigned: await makeStudentWithMoney(tid, theirs, owner, 'Uma Unassigned'),
    };
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;
  let s: School;
  let other: School;

  async function cleanTenant(tid: string) {
    await removePayments(pool, tid);
    await pool.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM students WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM instructors WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM tenant_settings WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM tenants WHERE id = $1', [tid]);
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    studentService = await import('../services/studentService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    s = await makeSchool('a');
    other = await makeSchool('b');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) await cleanTenant(tid);
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
  });

  const enrollmentsOf = (studentId: string, userId: string, role: string, tid = s.tid) =>
    request(app).get(`/api/v1/students/${studentId}/enrollments`).set('Authorization', `Bearer ${token(userId, role, tid)}`);

  it('instructor, assigned student: 200 with both enrollments and no money field at any depth', async () => {
    if (!TEST_DATABASE_URL) return;
    const res = await enrollmentsOf(s.assigned, s.instructorUser, 'instructor');
    expect(res.status).toBe(200);
    expect(res.body.data.map((e: { programType: string }) => e.programType).sort()).toEqual([
      'driver_education',
      'driver_training',
    ]);
    // What the instructor's screens use is still there.
    const btw = res.body.data.find((e: { programType: string }) => e.programType === 'driver_training');
    expect(btw).toMatchObject({ status: 'active', studentId: s.assigned });
    expect(btw.progress).toBeDefined();
    expect(moneyKeysIn(res.body.data).join(', ')).toBe('');
  });

  it('instructor, unassigned student: 403 with no data; an instructor login with no linked instructor: 403', async () => {
    if (!TEST_DATABASE_URL) return;
    const res = await enrollmentsOf(s.unassigned, s.instructorUser, 'instructor');
    expect(res.status).toBe(403);
    expect(res.body.data).toBeUndefined();
    const unlinked = await enrollmentsOf(s.assigned, s.unlinkedInstructorUser, 'instructor');
    expect(unlinked.status).toBe(403);
    expect(unlinked.body.data).toBeUndefined();
  });

  it('another school\'s student id: 404 with no data for owner, admin, staff and instructor', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const [userId, role] of [
      [s.owner, 'owner'],
      [s.admin, 'admin'],
      [s.staff, 'staff'],
      [s.instructorUser, 'instructor'],
    ]) {
      const res = await enrollmentsOf(other.assigned, userId, role);
      expect(res.status, role).toBe(404);
      expect(res.body.data, role).toBeUndefined();
    }
  });

  it('owner, admin and staff: unchanged - price, balance and payment arrangement are all still there', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const [userId, role] of [
      [s.owner, 'owner'],
      [s.admin, 'admin'],
      [s.staff, 'staff'],
    ]) {
      const res = await enrollmentsOf(s.unassigned, userId, role);
      expect(res.status, role).toBe(200);
      const btw = res.body.data.find((e: { programType: string }) => e.programType === 'driver_training');
      const de = res.body.data.find((e: { programType: string }) => e.programType === 'driver_education');
      expect(Number(btw.totalCost), role).toBe(300);
      expect(btw.paymentArrangementNote, role).toBe('Pays monthly');
      expect(btw.paymentArrangementSetBy, role).toBe(s.owner);
      expect(btw.paymentSummary, role).toMatchObject({ totalPaid: 120 });
      expect(Number(de.totalCost), role).toBe(75);
      expect(de.paymentSummary, role).toBeDefined();
    }
  });

  it('GET /students/status/:status is gone: 404 for every role, never a student list', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const [userId, role] of [
      [s.owner, 'owner'],
      [s.staff, 'staff'],
      [s.instructorUser, 'instructor'],
    ]) {
      const res = await request(app)
        .get('/api/v1/students/status/active')
        .set('Authorization', `Bearer ${token(userId, role, s.tid)}`);
      expect(res.status, role).toBe(404);
      expect(res.body.data, role).toBeUndefined();
    }
  });
});
