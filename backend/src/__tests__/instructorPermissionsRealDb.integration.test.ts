import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { removePayments } from './fixtures/removePayments';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for fix/instructor-permissions (docs/ARCHITECTURE.md
 * §69): instructors see only students assigned to them, never money, and
 * change no student, guardian, enrollment, archive or fee record. Owner,
 * admin and staff unchanged. Fake school, fake names and emails only.
 *
 * Every write is tried by an instructor on THEIR OWN assigned student (the
 * strongest case), with the exact body the frontend sends, and must be 403
 * with nothing changed: a fingerprint of every row of every table that has
 * a tenant_id is taken before and after.
 *
 * The database is never mocked. Gated behind TEST_DATABASE_URL (early
 * return per test). To run:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/instructorPermissionsRealDb.integration.test.ts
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
  'paymentArrangementSetAt', 'paymentArrangementSetBy', 'paymentArrangementSetByName', 'paymentArrangementNote',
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

/** StudentModal's formData as sent on create/update (CreateStudentInput), field for field. */
function studentFormPayload(overrides: Record<string, unknown> = {}) {
  return {
    fullName: 'Pat Probe',
    firstName: 'Pat',
    lastName: 'Probe',
    middleName: '',
    email: 'pat.probe@example.com',
    phone: '555-0142',
    dateOfBirth: '',
    address: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    zipCode: '',
    pickupAddressDifferentFromHome: false,
    pickupAddressLine1: '',
    pickupAddressLine2: '',
    pickupCity: '',
    pickupState: '',
    pickupZipCode: '',
    emergencyContactFirstName: '',
    emergencyContactLastName: '',
    emergencyContactPhone: '',
    emergencyContact2FirstName: '',
    emergencyContact2LastName: '',
    emergencyContact2Phone: '',
    hoursRequired: 6,
    learnerPermitNumber: '',
    learnerPermitIssueDate: '',
    learnerPermitExpiration: '',
    notes: '',
    ...overrides,
  };
}

describe('real-Postgres: instructor permissions (fix/instructor-permissions)', () => {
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
        [`Perm ${label} School`, `perm-${label}-${stamp}`, `perm-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number)
       VALUES ($1, $2, 'America/Los_Angeles', 'E0000')`,
      [tid, `Perm ${label} School`]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string, instructorId: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@perm.example.com`,
        PASSWORD_HASH,
        `Perm ${role}`,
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
        [tid, name, `instructor-${crypto.randomUUID()}@perm.example.com`]
      )
    ).rows[0].id;
  }

  /**
   * A student assigned to `instructorId` with money and records on
   * everything: a priced BTW enrollment with a lesson, a payment and a
   * payment arrangement; a linked primary guardian; an outstanding fee flag.
   */
  async function makeStudent(tid: string, instructorId: string, setBy: string, name: string) {
    const [firstName, lastName] = name.split(' ');
    const student = await studentService.createStudent(tid, {
      fullName: name,
      firstName,
      lastName,
      phone: '555-0100',
      email: `${firstName.toLowerCase()}-${crypto.randomUUID()}@example.com`,
    } as Parameters<typeof studentService.createStudent>[1]);
    const enrollmentId = (
      await pool.query('SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2', [student.id, tid])
    ).rows[0].id as string;
    await pool.query(
      `UPDATE enrollments SET total_cost = 300, assigned_instructor_id = $2,
              payment_arrangement_set_at = now(), payment_arrangement_set_by = $3, payment_arrangement_note = 'Pays monthly'
       WHERE id = $1`,
      [enrollmentId, instructorId, setBy]
    );
    const lessonId = (
      await pool.query(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
         VALUES ($1, $2, $3, 'behind_wheel', '2026-11-01', '09:00:00', '10:00:00', 1, 100, 'cancelled') RETURNING id`,
        [tid, enrollmentId, instructorId]
      )
    ).rows[0].id as string;
    await pool.query(
      `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
       VALUES ($1, $2, '2026-11-01', 120, 'cash', 'lesson_payment', 'confirmed')`,
      [tid, enrollmentId]
    );
    // Taught by them lately, so one of their students (§28).
    await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
       VALUES ($1, $2, $3, 'behind_wheel', CURRENT_DATE - 10, '09:00', '10:00', 60, 0, 'completed')`,
      [tid, enrollmentId, instructorId]
    );
    const guardianId = (
      await pool.query(
        `INSERT INTO guardians (tenant_id, first_name, last_name, phone) VALUES ($1, 'Gail', $2, '555-0111') RETURNING id`,
        [tid, lastName]
      )
    ).rows[0].id as string;
    await pool.query(
      `INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary) VALUES ($1, $2, $3, 'mother', true)`,
      [tid, student.id, guardianId]
    );
    const feeFlagId = (
      await pool.query(
        `INSERT INTO fee_flags (tenant_id, student_id, lesson_id, enrollment_id, amount, reason, payee)
         VALUES ($1, $2, $3, $4, 40, 'late_cancellation', 'instructor') RETURNING id`,
        [tid, student.id, lessonId, enrollmentId]
      )
    ).rows[0].id as string;
    return { studentId: student.id as string, enrollmentId, guardianId, feeFlagId };
  }

  async function makeSchool(label: string) {
    const tid = await makeTenant(label);
    const mine = await makeInstructor(tid, 'Ivy Instructor');
    const theirs = await makeInstructor(tid, 'Ian Instructor');
    const owner = await makeUser(tid, 'owner');
    const school = {
      tid,
      mine,
      owner,
      staff: await makeUser(tid, 'staff'),
      instructorUser: await makeUser(tid, 'instructor', mine),
      assigned: await makeStudent(tid, mine, owner, 'Amy Assigned'),
      unassigned: await makeStudent(tid, theirs, owner, 'Uma Unassigned'),
      archived: await makeStudent(tid, mine, owner, 'Arlo Archived'),
      held: await makeStudent(tid, mine, owner, 'Hal Held'),
    };
    await pool.query(`UPDATE students SET archived_at = now() WHERE id = $1`, [school.archived.studentId]);
    await pool.query(
      `UPDATE enrollments SET status = 'completed', completed = true, completed_at = now() - interval '400 days' WHERE student_id = $1`,
      [school.held.studentId]
    );
    const hold = await request(app)
      .post(`/api/v1/students/${school.held.studentId}/archive-hold`)
      .set('Authorization', `Bearer ${token(owner, 'owner', tid)}`)
      .send({ reason: 'Waiting on paperwork' });
    expect(hold.status).toBe(200);
    return school;
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;
  let s: School;
  let other: School;

  /** A fingerprint of every row of every table with a tenant_id column, for this school. */
  async function snapshot(tid: string): Promise<Record<string, string>> {
    const tables = (
      await pool.query(
        `SELECT DISTINCT c.table_name FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
         WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
         ORDER BY c.table_name`
      )
    ).rows.map((r) => r.table_name as string);
    const out: Record<string, string> = {};
    for (const table of tables) {
      const r = await pool.query(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(row_to_json(x)::text, '|' ORDER BY row_to_json(x)::text), '')) AS h
         FROM "${table}" x WHERE tenant_id = $1`,
        [tid]
      );
      out[table] = `${r.rows[0].n}:${r.rows[0].h}`;
    }
    // guardians/users rows reachable from this school without a tenant_id are covered by the tables above
    return out;
  }

  async function cleanTenant(tid: string) {
    await removePayments(pool, tid);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM fee_flags WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM students WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM guardians WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM instructors WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM user_tenant_memberships WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM tenant_settings WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM tenants WHERE id = $1', [tid]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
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

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = (method: Method, path: string, userId: string, role: string, body?: object, tid = s.tid) => {
    const r = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token(userId, role, tid)}`);
    return body === undefined ? r : r.send(body);
  };

  /** Every write an instructor must not make, each with the exact body the frontend sends. */
  const writes = (): [string, Method, string, object | undefined][] => {
    const a = s.assigned;
    return [
      ['PUT /students/:id (StudentModal edit)', 'put', `/students/${a.studentId}`, studentFormPayload({ fullName: 'Amy Changed', firstName: 'Amy', lastName: 'Changed', notes: 'changed by an instructor' })],
      ['POST /students (StudentModal create)', 'post', '/students', studentFormPayload({ initialEnrollment: { programType: 'driver_training' } })],
      ['POST /students/with-guardian (StudentModal create with staged guardian)', 'post', '/students/with-guardian', {
        student: studentFormPayload({ initialEnrollment: { programType: 'driver_training' } }),
        guardians: [{ mode: 'new', firstName: 'Gina', lastName: 'Probe', phone: '555-0143', relationship: 'mother', isPrimary: true }],
      }],
      ['POST /students/:id/enrollments (add DE enrollment)', 'post', `/students/${a.studentId}/enrollments`, { programType: 'driver_education', deDeliveryMode: 'online' }],
      ['POST /students/:id/enroll-in-btw', 'post', `/students/${a.studentId}/enroll-in-btw`, { hoursRequired: 6, licenseType: 'car', permit: { number: 'P123', issueDate: '2026-11-01', expiration: '2027-11-01' } }],
      ['POST /students/:id/archive', 'post', `/students/${s.held.studentId}/archive`, undefined],
      ['POST /students/:id/archive-hold', 'post', `/students/${a.studentId}/archive-hold`, { reason: 'Instructor hold' }],
      ['POST /students/:id/archive-hold/clear', 'post', `/students/${s.held.studentId}/archive-hold/clear`, undefined],
      ['POST /students/:id/restore', 'post', `/students/${s.archived.studentId}/restore`, undefined],
      ['POST /students/:id/guardians (link)', 'post', `/students/${a.studentId}/guardians`, { guardianId: s.unassigned.guardianId, relationship: 'father' }],
      ['DELETE /students/:id/guardians/:guardianId (unlink)', 'delete', `/students/${a.studentId}/guardians/${a.guardianId}`, undefined],
      ['PUT /students/:id/guardians/:guardianId/primary', 'put', `/students/${a.studentId}/guardians/${a.guardianId}/primary`, {}],
      ['PUT /students/:id/guardians/:guardianId (relationship)', 'put', `/students/${a.studentId}/guardians/${a.guardianId}`, { relationship: 'grandparent' }],
      ['POST /guardians (create)', 'post', '/guardians', { firstName: 'Gus', lastName: 'Probe', email: 'gus.probe@example.com', phone: '555-0144' }],
      ['PUT /guardians/:id (edit)', 'put', `/guardians/${a.guardianId}`, { phone: '555-0199' }],
      ['DELETE /guardians/:id', 'delete', `/guardians/${a.guardianId}`, undefined],
      ['PATCH /enrollments/:id (track override)', 'patch', `/enrollments/${a.enrollmentId}`, { trackOverride: 'hours' }],
      ['POST /students/:studentId/fee-flags/mark-paid', 'post', `/students/${a.studentId}/fee-flags/mark-paid`, {}],
      ['POST /fee-flags/:id/waive', 'post', `/fee-flags/${a.feeFlagId}/waive`, { reason: 'Instructor waived' }],
      ['POST /fee-flags/:id/record-payment', 'post', `/fee-flags/${a.feeFlagId}/record-payment`, {}],
    ];
  };

  it('every write by an instructor, on their own assigned student, is 403 and changes nothing in the database', async () => {
    if (!TEST_DATABASE_URL) return;
    const before = await snapshot(s.tid);
    const results: string[] = [];
    for (const [name, method, path, body] of writes()) {
      const res = await call(method, path, s.instructorUser, 'instructor', body);
      if (res.status !== 403) results.push(`${name} -> ${res.status}`);
      const after = await snapshot(s.tid);
      const changed = Object.keys(before).filter((t) => before[t] !== after[t]);
      if (changed.length > 0) {
        results.push(`${name} changed: ${changed.join(', ')}`);
        break; // later comparisons would be against a changed baseline
      }
    }
    expect(results.join('\n')).toBe('');
  });

  it('instructor reads: archive lists and fee flags 403; guardians of an unassigned student 403, of another school 404', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const path of ['/students/archive', '/students/archive-held', '/students/archive-worklist', `/students/${s.assigned.studentId}/fee-flags`]) {
      const res = await call('get', path, s.instructorUser, 'instructor');
      expect(res.status, path).toBe(403);
      expect(res.body.data, path).toBeUndefined();
    }
    const unassigned = await call('get', `/students/${s.unassigned.studentId}/guardians`, s.instructorUser, 'instructor');
    expect(unassigned.status).toBe(403);
    expect(unassigned.body.data).toBeUndefined();
    const otherSchool = await call('get', `/students/${other.assigned.studentId}/guardians`, s.instructorUser, 'instructor');
    expect(otherSchool.status).toBe(404);
    expect(otherSchool.body.data).toBeUndefined();
    // Their own student's guardians still load (My Students shows the primary guardian).
    const own = await call('get', `/students/${s.assigned.studentId}/guardians`, s.instructorUser, 'instructor');
    expect(own.status).toBe(200);
    expect(own.body.data.map((g: { guardianId?: string; id?: string }) => g.guardianId ?? g.id)).toContain(s.assigned.guardianId);
  });

  it('instructor student reads carry no money at any depth: no price, balance or payment arrangement (when, by whom, note)', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const path of ['/students', `/students/${s.assigned.studentId}`, `/students/instructor/${s.mine}`, `/students/${s.assigned.studentId}/enrollments`]) {
      const res = await call('get', path, s.instructorUser, 'instructor');
      expect(res.status, path).toBe(200);
      expect(JSON.stringify(res.body.data), path).toContain(s.assigned.studentId);
      expect(moneyKeysIn(res.body.data).join(', '), path).toBe('');
    }
  });

  it('owner and staff: unchanged - archive lists, fee flags, guardians and money all still there', async () => {
    if (!TEST_DATABASE_URL) return;
    for (const [userId, role] of [[s.owner, 'owner'], [s.staff, 'staff']]) {
      const archived = await call('get', '/students/archive', userId, role);
      expect(archived.status, role).toBe(200);
      expect(JSON.stringify(archived.body.data), role).toContain('Arlo');
      const held = await call('get', '/students/archive-held', userId, role);
      expect(JSON.stringify(held.body.data), role).toContain('Hal');
      expect((await call('get', '/students/archive-worklist', userId, role)).status, role).toBe(200);
      const fees = await call('get', `/students/${s.unassigned.studentId}/fee-flags`, userId, role);
      expect(fees.status, role).toBe(200);
      expect(Number(fees.body.data[0].amount), role).toBe(40);
      const guardians = await call('get', `/students/${s.unassigned.studentId}/guardians`, userId, role);
      expect(guardians.status, role).toBe(200);
      const record = await call('get', `/students/${s.unassigned.studentId}`, userId, role);
      expect(record.body.data.activeEnrollment.paymentArrangementNote, role).toBe('Pays monthly');
      expect(Number(record.body.data.enrollments[0].totalCost), role).toBe(300);
      expect(record.body.data.balance, role).toBeDefined();
    }
  });

  it('staff pass the role gate on every one of those writes except fee waivers (owner/admin only since §72)', async () => {
    if (!TEST_DATABASE_URL) return;
    // A service may still refuse for its own business reason (e.g.
    // record-payment is 403 when the fee is owed to the instructor) - only
    // the ROLE GATE's refusal counts here.
    const ROLE_GATE = 'You do not have permission to perform this action';
    const STAFF_REFUSED = ['POST /fee-flags/:id/waive'];
    const refused: string[] = [];
    for (const [name, method, path, body] of writes()) {
      const res = await call(method, path, s.staff, 'staff', body);
      if (res.status === 401 || res.body?.error === ROLE_GATE) refused.push(name);
    }
    expect(refused).toEqual(STAFF_REFUSED);
  });
});
