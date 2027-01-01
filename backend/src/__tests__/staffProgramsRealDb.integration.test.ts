import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §135 "Staff complete and withdraw"
 * (fix/staff-programs): staff do it as an admin does, with the same checks and
 * the same record; certificates, money and reopening stay what they were.
 * Fake data only. Gated behind TEST_DATABASE_URL, like every other *RealDb test.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const ROLES = ['owner', 'admin', 'staff', 'instructor', 'viewer'] as const;
type Role = (typeof ROLES)[number];
interface Seeded { studentId: string; enrollmentId: string }
// Rows and answers as they come.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const REASON = 'Moved out of state, call 555-0142';

describe.runIf(TEST_DATABASE_URL)('real-Postgres: staff complete and withdraw a program', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let school: BookingSchool;
  let other: BookingSchool;
  let instructorId: string;
  const people = new Map<string, Record<Role, string>>();

  async function insert(table: string, values: Record<string, unknown>): Promise<string> {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  }
  async function makeSchool(): Promise<BookingSchool> {
    const made = await createBookingSchool(pool);
    const users = {} as Record<Role, string>;
    for (const role of ROLES) {
      users[role] = await insert('users', { email: `${role}-${crypto.randomUUID()}@example.com`, password_hash: 'x'.repeat(60), full_name: `Fake ${role}` });
      await insert('user_tenant_memberships', { user_id: users[role], tenant_id: made.tenantId, role, status: 'active' });
    }
    people.set(made.tenantId, users);
    return made;
  }
  async function seed(program: Record<string, unknown> = {}, student: Record<string, unknown> = {}): Promise<Seeded> {
    const studentId = await insert('students', { tenant_id: school.tenantId, full_name: 'Mia Fake', first_name: 'Mia', last_name: 'Fake', date_of_birth: '1990-03-15', ...student });
    const enrollmentId = await insert('enrollments', { tenant_id: school.tenantId, student_id: studentId, program_type: 'driver_training', hours_required: 6, status: 'active', track_override: 'hours', ...program });
    return { studentId, enrollmentId };
  }
  /** Driver education in class, all four days attended. */
  async function inClass(): Promise<Seeded> {
    const s = await seed({ program_type: 'driver_education', hours_required: 30, total_cost: 0, de_delivery_mode: 'classroom', track_override: null });
    const cohortId = await insert('de_cohorts', { tenant_id: school.tenantId, name: 'Heron class', teacher_instructor_id: instructorId, capacity: 10 });
    await insert('de_cohort_enrollments', { tenant_id: school.tenantId, cohort_id: cohortId, enrollment_id: s.enrollmentId });
    for (const day of [1, 2, 3, 4]) {
      const session = await insert('de_cohort_sessions', { tenant_id: school.tenantId, cohort_id: cohortId, curriculum_day: day, session_date: `2026-01-0${day + 4}` });
      await insert('de_attendance', { tenant_id: school.tenantId, enrollment_id: s.enrollmentId, session_id: session, present: true });
    }
    return s;
  }
  const drive = async (s: Seeded, hours: number) =>
    insert('lessons', {
      tenant_id: school.tenantId, enrollment_id: s.enrollmentId, instructor_id: instructorId, lesson_type: 'behind_wheel',
      date: '2026-01-05', start_time: '09:00', end_time: `${9 + hours}:00`, duration: hours * 60, cost: 80, status: 'completed',
    });

  const call = (method: 'post' | 'get', url: string, body: object | undefined, role: Role, at = school) => {
    const req = request(app)[method](`/api/v1${url}`).set('Authorization',
      `Bearer ${jwt.sign({ userId: people.get(at.tenantId)![role], tenantId: at.tenantId, email: 'o@example.com', role, tv: 0, ...(role === 'instructor' && { instructorId }) }, JWT_SECRET, { expiresIn: '1h' })}`);
    return body === undefined ? req : req.send(body);
  };
  // ---- The bodies as frontend/src/api sends them --------------------------
  const complete = (s: Seeded, role: Role, at = school) => call('post', `/enrollments/${s.enrollmentId}/complete`, {}, role, at);
  const withdraw = (s: Seeded, role: Role, body: object = { reason: REASON }, at = school) => call('post', `/enrollments/${s.enrollmentId}/withdraw`, body, role, at);
  const reopen = (s: Seeded, role: Role) => call('post', `/enrollments/${s.enrollmentId}/reopen`, { reason: 'By mistake' }, role);
  let serial = 0;
  const form = () => ({ serialNumber: `SP${String((serial += 1)).padStart(7, '0')}`, issueDate: '2026-11-21', issuedByInstructorId: null });
  const completeAndIssue = (s: Seeded, role: Role) => call('post', `/enrollments/${s.enrollmentId}/complete-and-issue-de-certificate`, form(), role);
  const issue = (s: Seeded, role: Role) => call('post', `/enrollments/${s.enrollmentId}/certificate`, form(), role);
  const staffMayIssue = (on: boolean) => pool.query('UPDATE tenant_settings SET staff_can_issue_certificates = $2 WHERE tenant_id = $1', [school.tenantId, on]);

  const program = async (s: Seeded): Promise<Any> => (await pool.query('SELECT * FROM enrollments WHERE id = $1', [s.enrollmentId])).rows[0];
  const lines = async (s: Seeded): Promise<Any[]> =>
    (await pool.query('SELECT actor_user_id, action, subject_type, old_value, new_value FROM audit_log WHERE subject_id = $1 ORDER BY created_at, id', [s.enrollmentId])).rows;
  const certificates = async (s: Seeded) => (await pool.query('SELECT id FROM certificates WHERE enrollment_id = $1', [s.enrollmentId])).rowCount;
  const everything = async () => JSON.stringify(await Promise.all(
    ['enrollments', 'students', 'lessons', 'payments', 'payment_adjustments', 'balance_write_offs', 'fee_flags', 'certificates', 'approval_requests', 'audit_log'].map(async (table) =>
      (await pool.query(`SELECT row_to_json(t)::text AS r FROM ${table} t WHERE tenant_id = $1 ORDER BY 1`, [school.tenantId])).rows)));
  async function refused(act: () => PromiseLike<request.Response>, status: number) {
    const before = await everything();
    const res = await act();
    expect(res.status, res.text).toBe(status);
    expect(await everything()).toBe(before);
    return res.body;
  }
  /** What is saved, without what is another one's by its nature: ids, moments and the hash over them. */
  const facts = async (s: Seeded, who: Role) => {
    const row = { ...(await program(s)) };
    for (const own_ of ['id', 'student_id', 'created_at', 'updated_at', 'completed_at', 'withdrawn_at', 'completion_hash']) {
      if (row[own_] !== null) row[own_] = 'set';
    }
    const me = people.get(school.tenantId)![who];
    const text = JSON.stringify({ row, lines: await lines(s) })
      .replaceAll(me, 'WHO').replaceAll(s.enrollmentId, 'PROGRAM')
      .replace(/"completionHash":"[0-9a-f]{64}"/g, '"completionHash":"HASH"').replace(/"completedAt":"[^"]+"/g, '"completedAt":"WHEN"');
    expect(text).toContain('WHO');
    return JSON.parse(text);
  };

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
    [school, other] = [await makeSchool(), await makeSchool()];
    instructorId = await insert('instructors', { tenant_id: school.tenantId, full_name: 'Ivy Instructor', email: `i-${crypto.randomUUID()}@example.com`, phone: '555-0199', hire_date: '2026-01-01' });
    await pool.query(`UPDATE user_tenant_memberships SET instructor_id = $1 WHERE user_id = $2`, [instructorId, people.get(school.tenantId)!.instructor]);
  });
  afterAll(async () => {
    await pool?.end();
    await appPool?.end();
    await own?.drop();
  });

  describe('who may', () => {
    it.each([['owner', 200], ['admin', 200], ['staff', 200], ['instructor', 403], ['viewer', 403]] as const)('%s completes and withdraws: %i', async (role, status) => {
      for (const act of [complete, withdraw]) {
        const s = await seed();
        if (status === 403) await refused(() => act(s, role), 403);
        else expect((await act(s, role)).status).toBe(200);
      }
    });
    it.each([['owner', 200], ['admin', 200], ['staff', 403], ['instructor', 403], ['viewer', 403]] as const)('%s reopens: %i', async (role, status) => {
      for (const over of [{ status: 'completed', completed: true, completed_at: '2026-11-01' }, { status: 'withdrawn', withdrawn_at: '2026-11-01' }]) {
        const s = await seed(over);
        if (status === 403) await refused(() => reopen(s, role), 403);
        else expect((await reopen(s, role)).status).toBe(200);
      }
    });
    it('staff of another school: 404, and nothing is saved', async () => {
      const s = await seed();
      await refused(() => complete(s, 'staff', other), 404);
      await refused(() => withdraw(s, 'staff', { reason: REASON }, other), 404);
    });
  });

  describe('what staff save is what an admin saves, with their own name', () => {
    it.each([['enough hours', 6], ['too few hours', 2], ['no hours', 0]])('completing with %s', async (_what, hours) => {
      const saved: Any[] = [];
      for (const role of ['admin', 'staff'] as const) {
        const s = await seed();
        if (hours) await drive(s, hours);
        const res = await complete(s, role);
        expect(res.status, res.text).toBe(200);
        expect(res.body.message).toBe('Enrollment marked complete');
        expect((await program(s)).completed_by).toBe(people.get(school.tenantId)![role]);
        expect((await lines(s))[0]).toMatchObject({ action: 'enrollment.completed', new_value: { facts: { hoursRequired: '6.00', hoursTotal: `${hours}.00` } } });
        saved.push(await facts(s, role));
      }
      expect(saved[1]).toEqual(saved[0]);
    });

    it('withdrawing, with one line in the logbook that has no reason in it', async () => {
      const saved: Any[] = [];
      for (const role of ['admin', 'staff'] as const) {
        const s = await seed();
        expect((await withdraw(s, role)).status).toBe(200);
        expect(await program(s)).toMatchObject({ status: 'withdrawn', withdrawn_by: people.get(school.tenantId)![role], withdrawn_reason: REASON });
        const logged = await lines(s);
        expect(logged).toEqual([{
          actor_user_id: people.get(school.tenantId)![role], action: 'enrollment.withdrawn', subject_type: 'enrollment',
          old_value: { status: 'active' }, new_value: { status: 'withdrawn', closeOutId: null },
        }]);
        expect(JSON.stringify(logged)).not.toMatch(/555|Moved/);
        saved.push(await facts(s, role));
      }
      expect(saved[1]).toEqual(saved[0]);
    });

    it('dropping a student writes the line too, with the drop', async () => {
      const s = await seed();
      const res = await call('post', `/students/${s.studentId}/close-out`, {
        reasonCode: 'moved_away', note: null, expectedOutstanding: 0, expectedCredit: 0, expectedFutureLessonIds: [], lateFeeLessonIds: [], notifyStudent: false,
      }, 'admin');
      expect(res.status, res.text).toBeLessThan(300);
      expect(await lines(s)).toMatchObject([{ action: 'enrollment.withdrawn', new_value: { status: 'withdrawn', closeOutId: res.body.data.closeOutId } }]);
    });

    it('the line and the withdrawal are saved together or not at all', async () => {
      const s = await seed();
      await pool.query(`CREATE FUNCTION no_lines() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no lines now'; END $$`);
      await pool.query(`CREATE TRIGGER no_lines BEFORE INSERT ON audit_log FOR EACH ROW WHEN (NEW.action = 'enrollment.withdrawn') EXECUTE FUNCTION no_lines()`);
      try {
        await refused(() => withdraw(s, 'staff'), 500);
      } finally {
        await pool.query('DROP FUNCTION no_lines() CASCADE');
      }
      expect((await withdraw(s, 'staff')).status).toBe(200);
    });

    it('the same refusals: no reason, no birth date, a minor without a guardian, not active any more', async () => {
      const cases: [() => Promise<Seeded>, (s: Seeded, role: Role) => PromiseLike<request.Response>, number][] = [
        [() => seed(), (s, role) => withdraw(s, role, {}), 400],
        [() => seed({}, { date_of_birth: null }), complete, 400],
        [() => seed({}, { date_of_birth: '2011-03-15' }), complete, 400],
        [() => seed({ status: 'withdrawn' }), complete, 409],
        [() => seed({ status: 'completed', completed: true }), withdraw, 409],
      ];
      for (const [make, act, status] of cases) {
        const s = await make();
        const admin = await refused(() => act(s, 'admin'), status);
        const staff = await refused(() => act(s, 'staff'), status);
        expect(staff.error).toBe(admin.error);
        expect(staff.code).toBe(admin.code);
      }
    });
  });

  describe('certificates still go by the setting', () => {
    it('off: staff complete, and no certificate comes with it; completing with a certificate is refused whole', async () => {
      await staffMayIssue(false);
      const s = await inClass();
      await refused(() => completeAndIssue(s, 'staff'), 403);
      expect((await complete(s, 'staff')).status).toBe(200);
      expect(await certificates(s)).toBe(0);
      await refused(() => issue(s, 'staff'), 403);
      expect((await issue(s, 'admin')).status).toBe(201);
    });
    it('on: staff do both, in one step or in two', async () => {
      await staffMayIssue(true);
      const one = await inClass();
      expect((await completeAndIssue(one, 'staff')).status).toBe(201);
      expect(await program(one)).toMatchObject({ completed: true, completed_by: people.get(school.tenantId)!.staff });
      expect(await certificates(one)).toBe(1);
      const two = await inClass();
      expect((await complete(two, 'staff')).status).toBe(200);
      expect(await certificates(two)).toBe(0);
      expect((await issue(two, 'staff')).status).toBe(201);
      await staffMayIssue(false);
    });
  });

  it('the money after a withdrawal is not for staff to settle', async () => {
    const s = await seed({ total_cost: 300 });
    expect((await withdraw(s, 'staff')).status).toBe(200);
    await refused(() => call('post', `/students/${s.studentId}/write-off`, { reasonCode: 'goodwill', note: null, expectedOutstanding: 300 }, 'staff'), 403);
    await refused(() => call('post', `/students/${s.studentId}/refund-credit`, { reasonCode: 'other', note: 'x', refunds: [] }, 'staff'), 403);
  });
});
