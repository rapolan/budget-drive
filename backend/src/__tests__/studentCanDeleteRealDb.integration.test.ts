import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof that `canDelete` (docs/ARCHITECTURE.md §126) is what
 * deleteStudent does: for every kind of record that blocks a delete, on its
 * own, the answer in the list, the answer on the student's page and the real
 * delete agree. Fake schools and people only. Nothing is mocked.
 *
 * Gated behind TEST_DATABASE_URL; all migrations must already be applied.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const API = '/api/v1/students';
const ROLES = ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const;
type Role = (typeof ROLES)[number];
type Values = Record<string, unknown>;

interface Facts {
  student: string;
  enrollment: string;
  /** A lesson of another student: a record that needs one stays on its own. */
  otherLesson: string;
}

describe.skipIf(!TEST_DATABASE_URL)('real-Postgres: canDelete is what deleteStudent does (§126)', () => {
  let pool: Pool;
  let appPool: { end: () => Promise<void> };
  let app: import('express').Express;
  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];
  let tid: string;
  let instructor: string;
  let otherLesson: string;
  const user = {} as Record<Role, string>;

  const insert = async (table: string, values: Values): Promise<string> => {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  };
  const add = (table: string, values: Values) => insert(table, { tenant_id: tid, ...values });

  const school = async (label: string) => {
    const id = await insert('tenants', {
      name: `Delete ${label}`, slug: `can-delete-${label}-${stamp}`, email: `${label}-${stamp}@delete.example.com`, status: 'active', plan_tier: 'basic',
    });
    tenants.push(id);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, 'America/Los_Angeles')`, [id, `Delete ${label}`]);
    return id;
  };

  /** As the app creates one: a student and one empty enrollment. */
  const newStudent = async (name: string, tenant = tid): Promise<Facts> => {
    const student = await insert('students', { tenant_id: tenant, full_name: name, first_name: name, last_name: 'Test', phone: '555-0100', date_of_birth: '1990-05-05' });
    const enrollment = await insert('enrollments', {
      tenant_id: tenant, student_id: student, program_type: 'driver_training', status: 'active', enrollment_date: '2026-11-01', hours_required: 6, total_cost: 0,
    });
    return { student, enrollment, otherLesson };
  };

  const lesson = (enrollment: string, status: string) =>
    add('lessons', {
      enrollment_id: enrollment, instructor_id: instructor, lesson_type: 'behind_wheel', date: '2026-11-10', start_time: '10:00', end_time: '12:00', duration: 120, cost: 0, status,
    });
  const setEnrollment = (set: string) => (s: Facts) => pool.query(`UPDATE enrollments SET ${set} WHERE id = $1`, [s.enrollment]);
  const setStudent = (set: string) => (s: Facts) => pool.query(`UPDATE students SET ${set} WHERE id = $1`, [s.student]);
  const elsewhere = (more: Values = {}) => (s: Facts) =>
    add('other_school_hours', { enrollment_id: s.enrollment, school_name: 'Harbor', minutes: 60, proof_date: '2026-01-01', proof_kind: 'letter', added_by: user.owner, ...more });

  /** [what, the kind deleteStudent names, how it gets there]. Each on its own. */
  const BLOCKERS: [string, string, (s: Facts) => Promise<unknown>][] = [
    ...['completed', 'scheduled', 'cancelled', 'no_show'].map(
      (status): [string, string, (s: Facts) => Promise<unknown>] => [`a ${status} lesson`, 'lessons', (s) => lesson(s.enrollment, status)]
    ),
    ['a payment', 'payments', (s) => add('payments', { enrollment_id: s.enrollment, date: '2026-11-10', amount: 100, payment_method: 'cash', payment_type: 'lesson_payment', status: 'confirmed' })],
    ['a written-off balance', 'write_offs', (s) => add('balance_write_offs', { enrollment_id: s.enrollment, entry_type: 'write_off', amount: 10, reason_code: 'goodwill' })],
    ...['issued', 'void'].map((status): [string, string, (s: Facts) => Promise<unknown>] => [
      `a certificate (${status})`, 'certificates',
      (s) => add('certificates', { enrollment_id: s.enrollment, serial_number: `S-${crypto.randomUUID().slice(0, 12)}`, form_type: 'DL 400C', issue_date: '2026-11-21', status }),
    ]),
    ['a day in class', 'attendance', async (s) => {
      const cohort = await add('de_cohorts', { name: 'Class A', capacity: 20 });
      const session = await add('de_cohort_sessions', { cohort_id: cohort, curriculum_day: 1, session_date: '2026-11-10' });
      await add('de_attendance', { enrollment_id: s.enrollment, session_id: session });
    }],
    ['a place in a class', 'cohort', async (s) => add('de_cohort_enrollments', { cohort_id: await add('de_cohorts', { name: 'Class B', capacity: 20 }), enrollment_id: s.enrollment })],
    ['hours from another school', 'other_school_hours', elsewhere()],
    ['removed hours from another school', 'other_school_hours', (s) => elsewhere({ removed_by: user.owner, removed_at: '2026-11-12T10:00:00Z' })(s)],
    ...['outstanding', 'waived', 'paid'].map((status): [string, string, (s: Facts) => Promise<unknown>] => [
      `a fee (${status})`, 'fee_flags', (s) => add('fee_flags', { student_id: s.student, enrollment_id: s.enrollment, lesson_id: s.otherLesson, reason: 'no_show', amount: 50, payee: 'instructor', status }),
    ]),
    ['an invoice', 'invoices', (s) => add('invoices', { student_id: s.student, invoice_number: `INV-${stamp}`, issue_date: '2026-11-01', due_date: '2026-11-15', subtotal: 100, total_amount: 100, balance_due: 100 })],
    ['a payment plan', 'payment_plans', (s) => add('payment_plans', { student_id: s.student, total_amount: 300, installment_amount: 100, num_installments: 3, frequency: 'monthly', start_date: '2026-11-01' })],
    ['a lesson invite', 'lesson_invites', (s) => add('lesson_invites', { student_id: s.student, lesson_id: s.otherLesson, token: crypto.randomUUID(), expires_at: '2026-12-31' })],
    ['a follow-up', 'follow_ups', (s) => add('follow_ups', { student_id: s.student, entity_type: 'student', scheduled_date: '2026-12-10' })],
    ['a recurring pattern', 'recurring_patterns', (s) => add('recurring_lesson_patterns', { student_id: s.student, instructor_id: instructor, frequency: 'weekly', day_of_week: 2, start_time: '10:00', pattern_start_date: '2026-11-01' })],
    ['a converted lead', 'converted_lead', (s) => add('leads', { full_name: 'Lead Person', phone: '555-0122', converted_to_student_id: s.student })],
    ['a drop record', 'close_outs', (s) => add('student_close_outs', { student_id: s.student, reason_code: 'moved_away' })],
    ['a completed enrollment', 'completed_enrollments', setEnrollment(`status = 'completed', completed = true, completed_at = '2026-11-20'`)],
    ['a withdrawn enrollment', 'withdrawn_enrollments', setEnrollment(`status = 'withdrawn', withdrawn_at = '2026-11-01'`)],
    ['a suspended enrollment', 'other_enrollments', setEnrollment(`status = 'suspended'`)],
    ['a reopened enrollment', 'other_enrollments', setEnrollment(`reopened_at = '2026-11-02'`)],
    ['a completion hash', 'other_enrollments', setEnrollment(`completion_hash = 'abc'`)],
    ['hours typed in by hand', 'other_enrollments', setEnrollment('manual_completed_hours = 2')],
    ['driver education done elsewhere', 'other_enrollments', setEnrollment(`external_de_completed = true, external_de_completed_date = '2026-10-01'`)],
    ['a payment arrangement', 'other_enrollments', setEnrollment(`payment_arrangement_set_at = '2026-11-01'`)],
    ['archived', 'archive_history', setStudent(`archived_at = now()`)],
    ['archived once, seal kept', 'archive_history', setStudent(`archive_hash = 'deadbeef'`)],
    ['held out of the archive', 'archive_history', setStudent(`archive_held = true, archive_hold_reason = 'x'`)],
    ['held before', 'archive_history', setStudent(`archive_held_at = now()`)],
  ];

  const call = (role: Role, method: 'get' | 'delete', path: string) =>
    request(app)[method](`${API}${path}`).set(
      'Authorization',
      `Bearer ${jwt.sign(
        { userId: user[role], tenantId: tid, email: `${role}@example.com`, role, tv: 0, ...(role === 'instructor' && { instructorId: instructor }) },
        JWT_SECRET,
        { expiresIn: '1h' }
      )}`
    );

  /** Every student of the school in all four lists, by id. */
  const listed = async (role: Role) => {
    const found = new Map<string, Record<string, unknown>>();
    for (const status of ['active', 'dropped', 'completed', 'archived']) {
      const res = await call(role, 'get', `/overview?status=${status}&limit=100`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      for (const row of res.body.data) found.set(row.id, row);
    }
    return found;
  };

  beforeAll(async () => {
    const u = new URL(TEST_DATABASE_URL!);
    Object.assign(process.env, {
      DB_HOST: u.hostname, DB_PORT: u.port || '5432', DB_NAME: u.pathname.slice(1), DB_USER: decodeURIComponent(u.username), DB_PASSWORD: decodeURIComponent(u.password),
      RATE_LIMIT_MAX_REQUESTS: '100000',
    });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    tid = await school('one');
    await school('two');
    instructor = await add('instructors', { full_name: 'Ivy Instructor', email: `ivy-${stamp}@delete.example.com`, phone: '555-0199', hire_date: '2026-01-01' });
    for (const role of ROLES) {
      user[role] = await insert('users', { email: `${role}-${stamp}@delete.example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: role });
      users.push(user[role]);
      await add('user_tenant_memberships', { user_id: user[role], role, status: 'active', instructor_id: role === 'instructor' ? instructor : null });
    }
    otherLesson = await lesson((await newStudent('Lesson owner')).enrollment, 'scheduled');
  });

  afterAll(async () => {
    // Test teardown only: some of these tables refuse deletes, so triggers
    // and foreign keys are off for THIS transaction only.
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    const { rows } = await client.query(
      `SELECT c.table_name FROM information_schema.columns c
       JOIN information_schema.tables t USING (table_schema, table_name)
       WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'`
    );
    for (const { table_name } of rows) await client.query(`DELETE FROM ${table_name} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await client.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [tenants]);
    await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await client.query('COMMIT');
    client.release();
    await pool.end();
    await appPool.end();
  });

  it('for each thing that blocks it, the list, the page and the real delete agree', async () => {
    const cases: { what: string; kind: string | null; student: string }[] = [];
    for (const [what, kind, put] of BLOCKERS) {
      const s = await newStudent(what);
      await put(s);
      cases.push({ what, kind, student: s.student });
    }
    const empty = await newStudent('Nothing on record');
    const withGuardian = await newStudent('Only a guardian');
    await add('student_guardians', { student_id: withGuardian.student, guardian_id: await add('guardians', { first_name: 'Rosa', last_name: 'P', phone: '555-0111' }) });
    cases.push({ what: 'nothing', kind: null, student: empty.student }, { what: 'only a guardian', kind: null, student: withGuardian.student });

    const list = await listed('owner');
    for (const { what, kind, student } of cases) {
      const page = await call('admin', 'get', `/${student}/overview`);
      expect({ what, list: list.get(student)?.canDelete, page: page.body.data.canDelete }).toEqual({ what, list: kind === null, page: kind === null });

      const res = await call('owner', 'delete', `/${student}`);
      expect({ what, status: res.status }).toEqual({ what, status: kind === null ? 200 : 409 });
      if (kind) expect(res.body.meta.blockers, what).toEqual([{ kind, count: 1 }]);
    }

    // And no kind of record is left out of this test.
    const { loadDeleteBlockers } = await import('../services/studentDeleteRule');
    const source = vi.fn(async () => ({ rows: [] }));
    await loadDeleteBlockers({ query: source } as never, tid, [empty.student]);
    const sql = (source.mock.calls as unknown as string[][])[0][0];
    const kinds = [...sql.matchAll(/SELECT '(\w+)' AS kind/g)].map((m) => m[1]);
    expect(kinds.length).toBeGreaterThan(15);
    expect(new Set(BLOCKERS.map(([, kind]) => kind))).toEqual(new Set(kinds));
  });

  it('only owner and admin get the answer', async () => {
    const { student, enrollment } = await newStudent('Asked about');
    await lesson(enrollment, 'scheduled'); // the instructor's student by this lesson (§28)
    for (const role of ROLES) {
      const heard = role === 'owner' || role === 'admin';
      expect({ role, list: 'canDelete' in (await listed(role)).get(student)! }).toEqual({ role, list: heard });
      expect({ role, page: 'canDelete' in (await call(role, 'get', `/${student}/overview`)).body.data }).toEqual({ role, page: heard });
    }
  });

  it('is one query for a whole page, however many students', async () => {
    const { loadDeleteBlockers } = await import('../services/studentDeleteRule');
    const spy = vi.fn((text: string, params?: unknown[]) => pool.query(text, params));
    const ids = (await pool.query('SELECT id FROM students WHERE tenant_id = $1', [tid])).rows.map((r) => r.id);
    expect(ids.length).toBeGreaterThan(30);
    await loadDeleteBlockers({ query: spy } as never, tid, ids);
    expect(spy).toHaveBeenCalledTimes(1);
    await loadDeleteBlockers({ query: spy } as never, tid, []);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("another school's records say nothing, and its students are not answered for", async () => {
    const theirs = await newStudent('Elsewhere', tenants[1]);
    expect((await listed('owner')).has(theirs.student)).toBe(false);
    expect((await call('owner', 'get', `/${theirs.student}/overview`)).status).toBe(404);
  });

  // A table that points at a student or an enrollment and isn't in the rule
  // would let a delete take its rows along (ON DELETE CASCADE).
  it('every table that points at a student is in the rule, or on the short list that goes along', async () => {
    const { rows } = await pool.query(
      `SELECT DISTINCT conrelid::regclass::text AS name FROM pg_constraint
       WHERE contype = 'f' AND confrelid IN ('students'::regclass, 'enrollments'::regclass)`
    );
    const { loadDeleteBlockers } = await import('../services/studentDeleteRule');
    const source = vi.fn(async () => ({ rows: [] }));
    await loadDeleteBlockers({ query: source } as never, tid, [tid]);
    const sql = (source.mock.calls as unknown as string[][])[0][0];
    const missing = rows.map((r) => r.name as string).filter((name) => !new RegExp(`\\b${name}\\b`).test(sql));
    expect(missing).toEqual(['student_guardians']);
  });
});
