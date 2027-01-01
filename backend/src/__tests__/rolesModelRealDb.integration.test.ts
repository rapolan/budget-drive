import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { removePayments } from './fixtures/removePayments';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof of feat/roles-model (docs/ARCHITECTURE.md §72),
 * through the real HTTP routes with the payloads the frontend sends:
 *
 *   - Owner-only: school settings, finishing onboarding, adding/changing/
 *     removing owners and admins. Admin keeps availability settings and
 *     notification retry.
 *   - Staff: no users, settings, instructor pay/earnings/create/delete/
 *     service areas, waivers, certificate issue/void, payment edits or
 *     treasury - each 403 with nothing changed - but still records payments
 *     and edits an instructor's contact details (never their pay).
 *   - Instructor: a whitelisted view of assigned students only; their own
 *     earnings without prices; "Paid to me" on their own instructor-payee
 *     flag (logged, no undo); the after-lesson note on their own completed
 *     lesson for 7 days.
 *   - Fee flags keep the payee they were created with; completing a lesson
 *     no longer clears anything.
 *
 * "Nothing changed" is a fingerprint of every row of every table with a
 * tenant_id (audit_log and role_history included). Fake data only.
 * Gated behind TEST_DATABASE_URL (early return per test).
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

/** Every key in a response, at any depth. */
function keysIn(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysIn(v, found));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      found.add(k);
      keysIn(v, found);
    }
  }
  return found;
}

describe('real-Postgres: roles model (feat/roles-model, §72)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');
  let feeFlagService: typeof import('../services/feeFlagService');

  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];

  const token = (userId: string, role: string, tid: string) =>
    jwt.sign({ userId, tenantId: tid, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });

  async function makeTenant(label: string): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Roles ${label} School`, `roles-${label}-${stamp}`, `roles-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number, cancellation_fee_payee, cancellation_fee_amount)
       VALUES ($1, $2, 'America/Los_Angeles', 'E0000', 'instructor', 50)`,
      [tid, `Roles ${label} School`]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string, instructorId: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@roles.example.com`,
        PASSWORD_HASH,
        `Roles ${role}`,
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
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, hourly_rate)
         VALUES ($1, $2, $3, '555-0199', '2026-01-01', 30) RETURNING id`,
        [tid, name, `instructor-${crypto.randomUUID()}@roles.example.com`]
      )
    ).rows[0].id;
  }

  /** A minor with every HIDE field filled in, assigned to `instructorId`, with a guardian and one scheduled lesson. */
  async function makeStudent(tid: string, instructorId: string, name: string, pickupElsewhere: boolean) {
    const [firstName, lastName] = name.split(' ');
    const student = await studentService.createStudent(tid, {
      fullName: name,
      firstName,
      lastName,
      phone: '555-0100',
      email: `${firstName.toLowerCase()}-${crypto.randomUUID()}@example.com`,
    } as Parameters<typeof studentService.createStudent>[1]);
    await pool.query(
      `UPDATE students SET date_of_birth = '2010-05-05', address_line1 = '12 Home St', city = 'Homeville', state = 'CA', zip_code = '90001',
              learner_permit_number = 'PERMIT-SECRET-1', learner_permit_expiration = '2028-01-01', notes = 'OFFICE-ONLY NOTE',
              emergency_contact_first_name = 'Ema', emergency_contact_phone = '555-0177',
              pickup_address_different_from_home = $2, pickup_address_line1 = $3, pickup_city = $4
        WHERE id = $1`,
      [student.id, pickupElsewhere, pickupElsewhere ? '99 Pickup Ave' : null, pickupElsewhere ? 'Pickupton' : null]
    );
    const enrollmentId = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2', [student.id, tid])).rows[0]
      .id as string;
    await pool.query(`UPDATE enrollments SET total_cost = 300, assigned_instructor_id = $2 WHERE id = $1`, [enrollmentId, instructorId]);
    const guardianId = (
      await pool.query(
        `INSERT INTO guardians (tenant_id, first_name, last_name, phone, email) VALUES ($1, 'Gail', $2, '555-0111', $3) RETURNING id`,
        [tid, lastName, `gail-${crypto.randomUUID()}@example.com`]
      )
    ).rows[0].id as string;
    await pool.query(
      `INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary) VALUES ($1, $2, $3, 'mother', true)`,
      [tid, student.id, guardianId]
    );
    const lessonId = await makeLesson(tid, enrollmentId, instructorId, '2027-03-01');
    return { studentId: student.id as string, enrollmentId, lessonId, guardianId };
  }

  async function makeLesson(tid: string, enrollmentId: string, instructorId: string, date: string, status = 'scheduled'): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status, notes)
         VALUES ($1, $2, $3, 'behind_wheel', $4, '09:00:00', '11:00:00', 120, 100, $5, 'BOOKING NOTE from the office') RETURNING id`,
        [tid, enrollmentId, instructorId, date, status]
      )
    ).rows[0].id as string;
  }

  async function makeSchool(label: string) {
    const tid = await makeTenant(label);
    const mine = await makeInstructor(tid, 'Ivy Instructor');
    const theirs = await makeInstructor(tid, 'Ian Instructor');
    return {
      tid,
      mine,
      theirs,
      owner: await makeUser(tid, 'owner'),
      owner2: await makeUser(tid, 'owner'),
      admin: await makeUser(tid, 'admin'),
      admin2: await makeUser(tid, 'admin'),
      staff: await makeUser(tid, 'staff'),
      viewer: await makeUser(tid, 'viewer'),
      instructorUser: await makeUser(tid, 'instructor', mine),
      otherInstructorUser: await makeUser(tid, 'instructor', theirs),
      assigned: await makeStudent(tid, mine, 'Amy Assigned', true),
      assignedHome: await makeStudent(tid, mine, 'Hal Home', false),
      unassigned: await makeStudent(tid, theirs, 'Uma Unassigned', false),
    };
  }
  let s: Awaited<ReturnType<typeof makeSchool>>;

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
    return out;
  }
  const school = () => snapshot(s.tid);

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = (method: Method, path: string, userId: string, role: string, body?: object) => {
    const req = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token(userId, role, s.tid)}`);
    return body === undefined ? req : req.send(body);
  };

  async function newFlag(lessonId: string, studentId: string, enrollmentId: string, amount = 50): Promise<string> {
    const flagOn = (lesson: string) => feeFlagService.createFeeFlag(s.tid, studentId, enrollmentId, lesson, amount, 'Late cancellation');
    const flag = await flagOn(lessonId);
    if (flag) return flag.id;
    // A lesson never gets a second fee (§107): use a cancelled one of the same day and instructor.
    const { rows } = await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
       SELECT tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, 'cancelled'
         FROM lessons WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [lessonId, s.tid]
    );
    return (await flagOn(rows[0].id))!.id;
  }
  const flagRow = async (id: string) => (await pool.query(`SELECT * FROM fee_flags WHERE id = $1`, [id])).rows[0];
  const auditFor = async (subjectId: string) =>
    (await pool.query(`SELECT * FROM audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY created_at, id`, [s.tid, subjectId])).rows;

  const savedRateLimit = process.env.RATE_LIMIT_MAX_REQUESTS;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    process.env.RATE_LIMIT_MAX_REQUESTS = '100000';
    vi.resetModules();
    app = (await import('../app')).default;
    studentService = await import('../services/studentService');
    feeFlagService = await import('../services/feeFlagService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    s = await makeSchool('a');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) {
      await removePayments(pool, tid);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const table of ['notification_queue', 'fee_flags', 'students', 'guardians', 'instructors', 'user_tenant_memberships', 'scheduling_settings', 'tenant_settings']) {
          await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
        }
        await client.query('DELETE FROM tenants WHERE id = $1', [tid]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
    if (savedRateLimit === undefined) delete process.env.RATE_LIMIT_MAX_REQUESTS;
    else process.env.RATE_LIMIT_MAX_REQUESTS = savedRateLimit;
  });

  // ---------------------------------------------------------------------
  describe('owner-only: managing owners and admins', () => {
    it('an admin cannot change, suspend, remove, reset, invite or create an owner or admin - 403, nothing changes', async () => {
      if (!TEST_DATABASE_URL) return;
      const before = await school();
      const attempts: [string, Method, string, object | undefined][] = [
        ['demote an owner', 'patch', `/users/${s.owner}`, { role: 'staff' }],
        ['demote another admin', 'patch', `/users/${s.admin2}`, { role: 'staff' }],
        ['suspend another admin', 'patch', `/users/${s.admin2}`, { status: 'suspended' }],
        ['promote staff to admin', 'patch', `/users/${s.staff}`, { role: 'admin' }],
        ['remove an owner', 'delete', `/users/${s.owner}`, undefined],
        ['remove another admin', 'delete', `/users/${s.admin2}`, undefined],
        ['reset an owner password', 'post', `/users/${s.owner}/reset-password`, {}],
        ['reset another admin password', 'post', `/users/${s.admin2}/reset-password`, {}],
        ['invite an admin', 'post', '/users/invite', { email: `new-admin-${stamp}@example.com`, role: 'admin', fullName: 'New Admin' }],
        ['invite an owner', 'post', '/users/invite', { email: `new-owner-${stamp}@example.com`, role: 'owner', fullName: 'New Owner' }],
        ['create an admin', 'post', '/users', { email: `made-admin-${stamp}@example.com`, role: 'admin', password: 'Temporary123!', fullName: 'Made Admin' }],
      ];
      const wrong: string[] = [];
      for (const [name, method, path, body] of attempts) {
        const res = await call(method, path, s.admin, 'admin', body);
        if (res.status !== 403) wrong.push(`${name} -> ${res.status} ${JSON.stringify(res.body).slice(0, 100)}`);
      }
      expect(wrong).toEqual([]);
      expect(await school()).toEqual(before);
    });

    it('an admin still manages staff, instructors and viewers (staff -> viewer and back: 200)', async () => {
      if (!TEST_DATABASE_URL) return;
      const extra = await makeUser(s.tid, 'staff');
      expect((await call('patch', `/users/${extra}`, s.admin, 'admin', { role: 'viewer' })).status).toBe(200);
      expect((await call('patch', `/users/${extra}`, s.admin, 'admin', { role: 'staff' })).status).toBe(200);
    });

    it('the owner changes an admin to staff: role_history closes one row and opens another granted by the owner, logged old -> new', async () => {
      if (!TEST_DATABASE_URL) return;
      const target = await makeUser(s.tid, 'admin');
      const res = await call('patch', `/users/${target}`, s.owner, 'owner', { role: 'staff' });
      expect(res.status).toBe(200);
      const history = (
        await pool.query(`SELECT role, ended_at, granted_by FROM role_history WHERE tenant_id = $1 AND user_id = $2 ORDER BY started_at, ended_at NULLS LAST`, [s.tid, target])
      ).rows;
      expect(history.map((h) => [h.role, h.ended_at === null])).toEqual([['admin', false], ['staff', true]]);
      expect(history[1].granted_by).toBe(s.owner);
      const audit = (await auditFor(target)).filter((a) => a.action === 'role.change').at(-1);
      expect(audit).toMatchObject({ actor_user_id: s.owner, old_value: { role: 'admin' }, new_value: { role: 'staff' } });
      // The membership itself (what sign-in reads) is the new role.
      expect((await pool.query(`SELECT role FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`, [target, s.tid])).rows[0].role).toBe('staff');
    });
  });

  // ---------------------------------------------------------------------
  describe('owner-only settings; admin keeps availability settings and notification retry', () => {
    it('admin -> 403 on PUT /tenant/settings and POST /onboarding/complete, nothing changes; owner -> 200', async () => {
      if (!TEST_DATABASE_URL) return;
      const before = await school();
      const settings = await call('put', '/tenant/settings', s.admin, 'admin', { cancellationFeeAmount: 75, cancellationFeeWindowHours: 48, cancellationFeePayee: 'school' });
      expect(settings.status).toBe(403);
      const onboarding = await call('post', '/onboarding/complete', s.admin, 'admin', {});
      expect(onboarding.status).toBe(403);
      expect(await school()).toEqual(before);

      const owner = await call('put', '/tenant/settings', s.owner, 'owner', { cancellationFeeAmount: 50 });
      expect(owner.status).toBe(200);
    });

    it('admin -> 200 on PUT /availability/settings (Settings page payload) and POST /notifications/:id/retry', async () => {
      if (!TEST_DATABASE_URL) return;
      const availability = await call('put', '/availability/settings', s.admin, 'admin', {
        defaultLessonDuration: 120,
        bufferTimeBetweenLessons: 30,
        defaultMaxStudentsPerDay: 6,
      });
      expect(availability.status).toBe(200);

      const notificationId = (
        await pool.query(
          `INSERT INTO notification_queue (tenant_id, lesson_id, notification_type, recipient_email, recipient_type, scheduled_send_time, status, attempt_count)
           VALUES ($1, $2, 'reminder_24h', 'family@example.com', 'student', (NOW() AT TIME ZONE 'UTC') - interval '5 minutes', 'failed', 3) RETURNING id`,
          [s.tid, s.assigned.lessonId]
        )
      ).rows[0].id;
      const retry = await call('post', `/notifications/${notificationId}/retry`, s.admin, 'admin');
      expect(retry.status).toBe(200);
    });
  });

  // ---------------------------------------------------------------------
  describe('staff', () => {
    it('staff -> 403 on users, settings, earnings, instructor create/delete/service areas, waive, undo, certificate issue/void, payment edits and treasury - nothing changes', async () => {
      if (!TEST_DATABASE_URL) return;
      const flagId = await newFlag(s.assigned.lessonId, s.assigned.studentId, s.assigned.enrollmentId);
      const paymentId = (
        await pool.query(
          `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
           VALUES ($1, $2, '2026-11-01', 120, 'cash', 'lesson_payment', 'confirmed') RETURNING id`,
          [s.tid, s.assigned.enrollmentId]
        )
      ).rows[0].id;
      const before = await school();
      const attempts: [Method, string, object | undefined][] = [
        ['get', '/users', undefined],
        ['get', `/users/${s.admin}`, undefined],
        ['post', '/users/invite', { email: `staff-invite-${stamp}@example.com`, role: 'staff' }],
        ['patch', `/users/${s.viewer}`, { role: 'staff' }],
        ['put', '/tenant/settings', { cancellationFeeAmount: 75 }],
        ['post', '/onboarding/complete', {}],
        ['put', '/availability/settings', { defaultLessonDuration: 90 }],
        ['get', `/instructors/${s.mine}/earnings`, undefined],
        ['get', `/instructors/${s.mine}/fee-flags`, undefined],
        ['post', '/instructors', { fullName: 'Nina New', email: `nina-${stamp}@example.com`, phone: '555-0150', employmentType: 'w2_employee', hireDate: '2026-12-01', hourlyRate: 30 }],
        ['delete', `/instructors/${s.theirs}`, undefined],
        ['put', `/instructors/${s.mine}/service-areas`, { zipCodes: ['90001', '90002'] }],
        ['post', `/fee-flags/${flagId}/waive`, { reason: 'Family emergency' }],
        ['post', `/fee-flags/${flagId}/undo-paid-to-instructor`, {}],
        // §73: staff reach the route; with the school's "Staff can issue
        // certificates" OFF (the default) the service refuses with 403.
        // The real RecordCertificate payload, so validation can't 400 first.
        ['post', `/enrollments/${s.assigned.enrollmentId}/certificate`, { serialNumber: `C-${stamp}`, issueDate: '2026-12-01', issuedByInstructorId: undefined }],
        ['post', '/certificates/void', { certificateNumber: 'C-1', reason: 'Misprint' }],
        ['put', `/payments/${paymentId}`, { referenceNumber: 'CHK-1' }],
        ['delete', `/payments/${paymentId}`, undefined],
        ['get', '/treasury/balance', undefined],
        ['get', '/treasury/transactions', undefined],
      ];
      const wrong: string[] = [];
      for (const [method, path, body] of attempts) {
        const res = await call(method, path, s.staff, 'staff', body);
        if (res.status !== 403) wrong.push(`${method.toUpperCase()} ${path} -> ${res.status}`);
      }
      expect(wrong).toEqual([]);
      expect(await school()).toEqual(before);
    });

    it('staff still record a payment (PaymentModal payload) and edit an instructor\'s phone - but never their pay', async () => {
      if (!TEST_DATABASE_URL) return;
      const payment = await call('post', '/payments', s.staff, 'staff', {
        studentId: s.assigned.studentId,
        amount: 60,
        paymentMethod: 'cash',
        paymentType: 'lesson_payment',
        date: '2026-12-01',
        status: 'confirmed',
        notes: '',
        referenceNumber: '',
      });
      expect(payment.status).toBe(201);

      // InstructorModal sends the whole form, pay included.
      const edit = await call('put', `/instructors/${s.mine}`, s.staff, 'staff', {
        fullName: 'Ivy Instructor',
        phone: '555-0222',
        employmentType: 'w2_employee',
        hireDate: '2026-01-01',
        hourlyRate: 99,
        mileageReimbursementRate: 1.5,
        notes: '',
      });
      expect(edit.status).toBe(200);
      expect(keysIn(edit.body.data).has('hourlyRate')).toBe(false);
      const row = (await pool.query(`SELECT phone, hourly_rate FROM instructors WHERE id = $1`, [s.mine])).rows[0];
      expect(row.phone).toBe('555-0222');
      expect(Number(row.hourly_rate)).toBe(30);
    });

    it('staff GET /instructors/:id never carries pay fields; owner and admin get them', async () => {
      if (!TEST_DATABASE_URL) return;
      const staffRes = await call('get', `/instructors/${s.mine}`, s.staff, 'staff');
      expect(staffRes.status).toBe(200);
      expect([...keysIn(staffRes.body.data)].filter((k) => /hourlyRate|mileageReimbursementRate/.test(k))).toEqual([]);
      for (const [userId, role] of [[s.owner, 'owner'], [s.admin, 'admin']]) {
        const res = await call('get', `/instructors/${s.mine}`, userId, role);
        expect(Number(res.body.data.hourlyRate), role).toBe(30);
      }
    });
  });

  // ---------------------------------------------------------------------
  describe('instructor view of a student (whitelist, any depth)', () => {
    const SHOW = ['id', 'fullName', 'firstName', 'lastName', 'phone', 'pickupAddress', 'permitStatus', 'permitExpiration', 'isMinor', 'primaryGuardian', 'progress', 'activeEnrollment', 'enrollments', 'extraLessons', 'lastLessonNote', 'lastLessonWithYou', 'contactOpen'].sort();
    const HIDDEN_KEYS = ['email', 'dateOfBirth', 'addressLine1', 'learnerPermitNumber', 'notes', 'emergencyContactPhone', 'emergencyContactFirstName', 'balance', 'paymentSummary', 'totalCost', 'cost', 'amount', 'hasOutstandingFee', 'outstandingFeeAmount'];
    const HIDDEN_VALUES = ['12 Home St', 'PERMIT-SECRET-1', 'OFFICE-ONLY NOTE', '2010-05-05', '555-0177', '@example.com'];

    it('their own student (a lesson booked): exactly the SHOW fields; no email, date of birth, home address, permit number, office note or money anywhere', async () => {
      if (!TEST_DATABASE_URL) return;
      for (const path of [`/students/${s.assigned.studentId}`, '/students', `/students/instructor/${s.mine}`]) {
        const res = await call('get', path, s.instructorUser, 'instructor');
        expect(res.status, path).toBe(200);
        const rows = Array.isArray(res.body.data) ? res.body.data : [res.body.data];
        const amy = rows.find((r: { id: string }) => r.id === s.assigned.studentId);
        expect(Object.keys(amy).sort(), path).toEqual(SHOW);
        expect(amy, path).toMatchObject({
          fullName: 'Amy Assigned',
          phone: '555-0100',
          pickupAddress: { line1: '99 Pickup Ave', city: 'Pickupton' },
          permitStatus: 'valid',
          permitExpiration: '2028-01-01',
          isMinor: true,
          primaryGuardian: { firstName: 'Gail', lastName: 'Assigned', phone: '555-0111' },
        });
        const keys = keysIn(res.body.data);
        expect(HIDDEN_KEYS.filter((k) => keys.has(k)), path).toEqual([]);
        // Amy's pickup is elsewhere, so her home address never appears.
        const amyText = JSON.stringify(amy);
        expect(HIDDEN_VALUES.filter((v) => amyText.includes(v)), path).toEqual([]);
        const body = JSON.stringify(res.body);
        expect(['PERMIT-SECRET-1', 'OFFICE-ONLY NOTE', '2010-05-05', '555-0177', '@example.com'].filter((v) => body.includes(v)), path).toEqual([]);
        // Only their own students are listed.
        expect(body, path).not.toContain('Uma Unassigned');
      }
    });

    it('the home address shows only when it is the pickup address', async () => {
      if (!TEST_DATABASE_URL) return;
      const res = await call('get', `/students/${s.assignedHome.studentId}`, s.instructorUser, 'instructor');
      expect(res.body.data.pickupAddress).toMatchObject({ line1: '12 Home St', city: 'Homeville', zipCode: '90001' });
    });

    it('guardians and enrollments of an assigned student carry no email or money', async () => {
      if (!TEST_DATABASE_URL) return;
      const guardians = await call('get', `/students/${s.assigned.studentId}/guardians`, s.instructorUser, 'instructor');
      expect(guardians.status).toBe(200);
      expect(Object.keys(guardians.body.data[0]).sort()).toEqual(['firstName', 'id', 'lastName', 'phone']);
      const enrollments = await call('get', `/students/${s.assigned.studentId}/enrollments`, s.instructorUser, 'instructor');
      expect(enrollments.status).toBe(200);
      expect(Object.keys(enrollments.body.data[0]).sort()).toEqual(['assignedInstructorId', 'id', 'isExtra', 'programType', 'progress', 'status', 'studentId']);
    });

    it('a student they don\'t teach: 403 on the record, guardians and enrollments', async () => {
      if (!TEST_DATABASE_URL) return;
      for (const path of [`/students/${s.unassigned.studentId}`, `/students/${s.unassigned.studentId}/guardians`, `/students/${s.unassigned.studentId}/enrollments`]) {
        const res = await call('get', path, s.instructorUser, 'instructor');
        expect(res.status, path).toBe(403);
        expect(res.body.data, path).toBeUndefined();
      }
    });

    it('office roles are unchanged: the full record, email, office note and money included', async () => {
      if (!TEST_DATABASE_URL) return;
      for (const [userId, role] of [[s.owner, 'owner'], [s.staff, 'staff'], [s.viewer, 'viewer']]) {
        const res = await call('get', `/students/${s.assigned.studentId}`, userId, role);
        expect(res.status, role).toBe(200);
        expect(res.body.data.notes, role).toBe('OFFICE-ONLY NOTE');
        expect(res.body.data.email, role).toMatch(/@example\.com$/);
        expect(res.body.data.learnerPermitNumber, role).toBe('PERMIT-SECRET-1');
        expect(res.body.data.balance, role).toBeDefined();
      }
    });
  });

  // ---------------------------------------------------------------------
  describe('fee flags: payee, "Paid to me", office mark paid, undo', () => {
    it('a new flag stores the payee from the setting; changing the setting later changes neither the flag nor what the instructor sees', async () => {
      if (!TEST_DATABASE_URL) return;
      const lesson = await makeLesson(s.tid, s.assigned.enrollmentId, s.mine, '2026-11-10', 'cancelled');
      const owedToInstructor = await newFlag(lesson, s.assigned.studentId, s.assigned.enrollmentId, 41);
      expect((await flagRow(owedToInstructor)).payee).toBe('instructor');

      await pool.query(`UPDATE tenant_settings SET cancellation_fee_payee = 'school' WHERE tenant_id = $1`, [s.tid]);
      try {
        const owedToSchool = await newFlag(lesson, s.assigned.studentId, s.assigned.enrollmentId, 42);
        expect((await flagRow(owedToSchool)).payee).toBe('school');
        expect((await flagRow(owedToInstructor)).payee).toBe('instructor');

        // The instructor sees the instructor-payee flag and never the school one -
        // in their fee list and in their earnings.
        const list = await call('get', `/instructors/${s.mine}/fee-flags`, s.instructorUser, 'instructor');
        const ids = list.body.data.map((f: { id: string }) => f.id);
        expect(ids).toContain(owedToInstructor);
        expect(ids).not.toContain(owedToSchool);
        const earnings = await call('get', `/instructors/${s.mine}/earnings`, s.instructorUser, 'instructor');
        expect(earnings.body.data.feeFlags.map((f: { id: string }) => f.id)).not.toContain(owedToSchool);

        // "Paid to me" on the school's flag: 403, nothing changes.
        const before = await school();
        const res = await call('post', `/fee-flags/${owedToSchool}/paid-to-me`, s.instructorUser, 'instructor', { method: 'cash', paidOn: '2026-12-01' });
        expect(res.status).toBe(403);
        expect(await school()).toEqual(before);

        // The office sees both, with their payee.
        const office = await call('get', `/instructors/${s.mine}/fee-flags`, s.owner, 'owner');
        const byId = Object.fromEntries(office.body.data.map((f: { id: string; payee: string }) => [f.id, f.payee]));
        expect(byId[owedToInstructor]).toBe('instructor');
        expect(byId[owedToSchool]).toBe('school');
      } finally {
        await pool.query(`UPDATE tenant_settings SET cancellation_fee_payee = 'instructor' WHERE tenant_id = $1`, [s.tid]);
      }
    });

    it('instructor marks their OWN flag "Paid to me" -> 200, logged; they cannot undo it; owner/admin can (staff cannot)', async () => {
      if (!TEST_DATABASE_URL) return;
      const flagId = await newFlag(s.assigned.lessonId, s.assigned.studentId, s.assigned.enrollmentId, 50);
      const res = await call('post', `/fee-flags/${flagId}/paid-to-me`, s.instructorUser, 'instructor', { method: 'venmo', paidOn: '2026-12-01' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: flagId, status: 'paid_to_instructor', paidMethod: 'venmo', paidOn: '2026-12-01' });
      const row = await flagRow(flagId);
      expect(row).toMatchObject({ status: 'paid_to_instructor', instructor_paid_method: 'venmo', instructor_paid_marked_by: s.instructorUser });
      const audit = await auditFor(flagId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: 'fee_flag.paid_to_instructor',
        actor_user_id: s.instructorUser,
        old_value: { status: 'outstanding' },
        new_value: { status: 'paid_to_instructor', method: 'venmo', paidOn: '2026-12-01' },
      });

      // Their copy now reads "Paid to you" (status) with method and date.
      const mine = await call('get', `/instructors/${s.mine}/fee-flags`, s.instructorUser, 'instructor');
      expect(mine.body.data.find((f: { id: string }) => f.id === flagId)).toMatchObject({ status: 'paid_to_instructor', paidOn: '2026-12-01', paidMethod: 'venmo' });

      // Again -> 409; undo by the instructor or staff -> 403; nothing changes.
      const before = await school();
      expect((await call('post', `/fee-flags/${flagId}/paid-to-me`, s.instructorUser, 'instructor', { method: 'cash', paidOn: '2026-12-02' })).status).toBe(409);
      expect((await call('post', `/fee-flags/${flagId}/undo-paid-to-instructor`, s.instructorUser, 'instructor', {})).status).toBe(403);
      expect((await call('post', `/fee-flags/${flagId}/undo-paid-to-instructor`, s.staff, 'staff', {})).status).toBe(403);
      expect(await school()).toEqual(before);

      // Owner/admin undo -> outstanding again, logged with what it was.
      const undo = await call('post', `/fee-flags/${flagId}/undo-paid-to-instructor`, s.admin, 'admin', {});
      expect(undo.status).toBe(200);
      expect(await flagRow(flagId)).toMatchObject({ status: 'outstanding', instructor_paid_method: null, instructor_paid_on: null });
      const after = await auditFor(flagId);
      expect(after.at(-1)).toMatchObject({
        action: 'fee_flag.paid_to_instructor_undone',
        actor_user_id: s.admin,
        old_value: { status: 'paid_to_instructor', method: 'venmo', paidOn: '2026-12-01', markedBy: s.instructorUser },
        new_value: { status: 'outstanding' },
      });
    });

    it("another instructor's flag -> 403 (nothing changes); missing method/date -> 400", async () => {
      if (!TEST_DATABASE_URL) return;
      const theirFlag = await newFlag(s.unassigned.lessonId, s.unassigned.studentId, s.unassigned.enrollmentId, 30);
      const before = await school();
      expect((await call('post', `/fee-flags/${theirFlag}/paid-to-me`, s.instructorUser, 'instructor', { method: 'cash', paidOn: '2026-12-01' })).status).toBe(403);
      for (const role of ['owner', 'admin', 'staff', 'viewer'] as const) {
        const userId = { owner: s.owner, admin: s.admin, staff: s.staff, viewer: s.viewer }[role];
        expect((await call('post', `/fee-flags/${theirFlag}/paid-to-me`, userId, role, { method: 'cash', paidOn: '2026-12-01' })).status, role).toBe(403);
      }
      expect(await school()).toEqual(before);
      const own = await newFlag(s.assigned.lessonId, s.assigned.studentId, s.assigned.enrollmentId, 31);
      expect((await call('post', `/fee-flags/${own}/paid-to-me`, s.instructorUser, 'instructor', { paidOn: '2026-12-01' })).status).toBe(400);
      expect((await call('post', `/fee-flags/${own}/paid-to-me`, s.instructorUser, 'instructor', { method: 'cash' })).status).toBe(400);
      expect((await flagRow(own)).status).toBe('outstanding');
    });

    it('"Owed to you": a fee from a student NOT on the roster (a substitute lesson) is listed with the phone while outstanding, can be marked paid (logged), and the phone goes once paid; the student record stays 403; school-payee flags never appear', async () => {
      if (!TEST_DATABASE_URL) return;
      // Uma is assigned to the other instructor; "mine" covered one lesson.
      const subLesson = await makeLesson(s.tid, s.unassigned.enrollmentId, s.mine, '2026-11-30', 'no_show');
      const owed = await newFlag(subLesson, s.unassigned.studentId, s.unassigned.enrollmentId, 50);
      await pool.query(`UPDATE tenant_settings SET cancellation_fee_payee = 'school' WHERE tenant_id = $1`, [s.tid]);
      let schoolFlag: string;
      try {
        schoolFlag = await newFlag(subLesson, s.unassigned.studentId, s.unassigned.enrollmentId, 60);
      } finally {
        await pool.query(`UPDATE tenant_settings SET cancellation_fee_payee = 'instructor' WHERE tenant_id = $1`, [s.tid]);
      }

      const list = await call('get', `/instructors/${s.mine}/fee-flags`, s.instructorUser, 'instructor');
      expect(list.status).toBe(200);
      const row = list.body.data.find((f: { id: string }) => f.id === owed);
      expect(row).toEqual({
        id: owed,
        studentId: s.unassigned.studentId,
        studentName: 'Uma Unassigned',
        studentPhone: '555-0100',
        lessonId: subLesson,
        lessonDate: '2026-11-30',
        kind: 'late_cancellation',
        reason: 'late_cancellation',
        amount: 50,
        status: 'outstanding',
        waivedOn: null,
        paidOn: null,
        paidMethod: null,
      });
      expect(list.body.data.map((f: { id: string }) => f.id)).not.toContain(schoolFlag);

      // The record itself stays closed to them.
      expect((await call('get', `/students/${s.unassigned.studentId}`, s.instructorUser, 'instructor')).status).toBe(403);

      const paid = await call('post', `/fee-flags/${owed}/paid-to-me`, s.instructorUser, 'instructor', { method: 'zelle', paidOn: '2026-12-05' });
      expect(paid.status).toBe(200);
      expect((await auditFor(owed)).map((a) => [a.action, a.actor_user_id])).toEqual([['fee_flag.paid_to_instructor', s.instructorUser]]);

      const after = await call('get', `/instructors/${s.mine}/fee-flags`, s.instructorUser, 'instructor');
      expect(after.body.data.find((f: { id: string }) => f.id === owed)).toMatchObject({
        status: 'paid_to_instructor',
        paidMethod: 'zelle',
        paidOn: '2026-12-05',
        studentPhone: null,
      });
      // The office's copy of the same list never carries studentPhone (it has the student record).
      const office = await call('get', `/instructors/${s.mine}/fee-flags`, s.owner, 'owner');
      expect(office.body.data.find((f: { id: string }) => f.id === owed)).not.toHaveProperty('studentPhone');
    });

    it('"marked by": a waived_by / instructor_paid_marked_by pointing at another school\'s user returns no name; this school\'s user (current or removed) does', async () => {
      if (!TEST_DATABASE_URL) return;
      const otherTid = await makeTenant('marker');
      const outsider = await makeUser(otherTid, 'owner');
      await pool.query(`UPDATE users SET full_name = 'Outside Olga' WHERE id = $1`, [outsider]);
      const removed = await makeUser(s.tid, 'staff');
      await pool.query(`UPDATE users SET full_name = 'Removed Rita' WHERE id = $1`, [removed]);
      // Removal deletes the membership; role_history keeps the closed row.
      await pool.query(`DELETE FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`, [removed, s.tid]);
      await pool.query(`UPDATE users SET full_name = 'Owner Oscar' WHERE id = $1`, [s.owner]);

      const lesson = await makeLesson(s.tid, s.assignedHome.enrollmentId, s.mine, '2026-10-05', 'cancelled');
      const waivedBy = async (userId: string) => {
        const id = await newFlag(lesson, s.assignedHome.studentId, s.assignedHome.enrollmentId);
        await pool.query(`UPDATE fee_flags SET status = 'waived', waived_by = $2, waived_reason = 'test', waived_at = NOW() WHERE id = $1`, [id, userId]);
        return id;
      };
      const paidMarkedBy = async (userId: string) => {
        const id = await newFlag(lesson, s.assignedHome.studentId, s.assignedHome.enrollmentId);
        await pool.query(
          `UPDATE fee_flags SET status = 'paid_to_instructor', instructor_paid_method = 'cash', instructor_paid_on = '2026-10-06',
                  instructor_paid_marked_by = $2, instructor_paid_marked_at = NOW() WHERE id = $1`,
          [id, userId]
        );
        return id;
      };
      const expected: Record<string, string | null> = {
        [await waivedBy(outsider)]: null,
        [await paidMarkedBy(outsider)]: null,
        [await waivedBy(s.owner)]: 'Owner Oscar',
        [await paidMarkedBy(s.owner)]: 'Owner Oscar',
        [await waivedBy(removed)]: 'Removed Rita',
      };

      // Both reads that carry markedByName.
      const history = await call('get', `/students/${s.assignedHome.studentId}/fee-flags/history`, s.owner, 'owner');
      const byInstructor = await call('get', `/instructors/${s.mine}/fee-flags`, s.owner, 'owner');
      for (const res of [history, byInstructor]) {
        expect(res.status).toBe(200);
        const names = Object.fromEntries(res.body.data.map((f: { id: string; markedByName: string | null }) => [f.id, f.markedByName]));
        for (const [id, name] of Object.entries(expected)) expect(names[id], id).toBe(name);
        expect(JSON.stringify(res.body)).not.toContain('Outside Olga');
      }
    });

    it('completing the student\'s next lesson no longer clears an outstanding flag', async () => {
      if (!TEST_DATABASE_URL) return;
      const cancelled = await makeLesson(s.tid, s.assignedHome.enrollmentId, s.mine, '2026-11-12', 'cancelled');
      const flagId = await newFlag(cancelled, s.assignedHome.studentId, s.assignedHome.enrollmentId);
      const done = await call('post', `/lessons/${s.assignedHome.lessonId}/complete`, s.instructorUser, 'instructor', { allowCorrection: false });
      expect(done.status).toBe(200);
      expect((await flagRow(flagId)).status).toBe('outstanding');
      await pool.query(`UPDATE lessons SET status = 'scheduled', reviewed_by = NULL, reviewed_at = NULL WHERE id = $1`, [s.assignedHome.lessonId]);
    });

    it('office Mark paid, instructor payee: method and date required; flag -> paid to instructor, marked by the caller, logged, no school payment record', async () => {
      if (!TEST_DATABASE_URL) return;
      const lesson = await makeLesson(s.tid, s.assignedHome.enrollmentId, s.mine, '2026-11-14', 'cancelled');
      const flagId = await newFlag(lesson, s.assignedHome.studentId, s.assignedHome.enrollmentId, 45);
      const payments = async () => (await pool.query(`SELECT count(*)::int AS n FROM payments WHERE tenant_id = $1`, [s.tid])).rows[0].n;
      const paymentsBefore = await payments();

      const before = await school();
      const missing = await call('post', `/students/${s.assignedHome.studentId}/fee-flags/mark-paid`, s.staff, 'staff', {});
      expect(missing.status).toBe(400);
      expect(await school()).toEqual(before);

      const res = await call('post', `/students/${s.assignedHome.studentId}/fee-flags/mark-paid`, s.staff, 'staff', { method: 'zelle', paidOn: '2026-12-02' });
      expect(res.status).toBe(200);
      expect(await flagRow(flagId)).toMatchObject({ status: 'paid_to_instructor', instructor_paid_method: 'zelle', instructor_paid_marked_by: s.staff });
      expect(await payments()).toBe(paymentsBefore);
      expect((await auditFor(flagId)).at(-1)).toMatchObject({ action: 'fee_flag.paid_to_instructor', actor_user_id: s.staff });

      // The office's fee history says who marked it; the instructor sees "Paid to you".
      const history = await call('get', `/students/${s.assignedHome.studentId}/fee-flags/history`, s.staff, 'staff');
      expect(history.status).toBe(200);
      expect(history.body.data.find((f: { id: string }) => f.id === flagId)).toMatchObject({ status: 'paid_to_instructor', paidOn: '2026-12-02', markedByName: 'Roles staff' });
      const mine = await call('get', `/instructors/${s.mine}/fee-flags`, s.instructorUser, 'instructor');
      expect(mine.body.data.find((f: { id: string }) => f.id === flagId)).toMatchObject({ status: 'paid_to_instructor' });
    });

    it('office Mark paid, school payee: a real payment record, with how and when it was paid', async () => {
      if (!TEST_DATABASE_URL) return;
      await pool.query(`UPDATE tenant_settings SET cancellation_fee_payee = 'school' WHERE tenant_id = $1`, [s.tid]);
      try {
        const lesson = await makeLesson(s.tid, s.assignedHome.enrollmentId, s.mine, '2026-11-15', 'cancelled');
        const flagId = await newFlag(lesson, s.assignedHome.studentId, s.assignedHome.enrollmentId, 55);
        const res = await call('post', `/students/${s.assignedHome.studentId}/fee-flags/mark-paid`, s.staff, 'staff', { fees: [{ id: flagId, method: 'check', paidOn: '2026-12-02' }] });
        expect(res.status).toBe(200);
        const row = await flagRow(flagId);
        expect(row.status).toBe('paid');
        const payment = (await pool.query(`SELECT amount, payment_type, payment_method, date::text AS day FROM payments WHERE id = $1`, [row.paid_payment_id])).rows[0];
        expect(payment).toMatchObject({ payment_type: 'cancellation_fee', payment_method: 'check', day: '2026-12-02' });
        expect(Number(payment.amount)).toBe(55);
        // Never shown to the instructor.
        const mine = await call('get', `/instructors/${s.mine}/fee-flags`, s.instructorUser, 'instructor');
        expect(mine.body.data.map((f: { id: string }) => f.id)).not.toContain(flagId);
      } finally {
        await pool.query(`UPDATE tenant_settings SET cancellation_fee_payee = 'instructor' WHERE tenant_id = $1`, [s.tid]);
      }
    });

    it('waive is owner/admin only; the instructor sees "waived" and the date, never the reason or who', async () => {
      if (!TEST_DATABASE_URL) return;
      const flagId = await newFlag(s.assigned.lessonId, s.assigned.studentId, s.assigned.enrollmentId, 33);
      expect((await call('post', `/fee-flags/${flagId}/waive`, s.admin, 'admin', { reason: 'PRIVATE WAIVE REASON' })).status).toBe(200);
      const mine = await call('get', `/instructors/${s.mine}/fee-flags`, s.instructorUser, 'instructor');
      const waived = mine.body.data.find((f: { id: string }) => f.id === flagId);
      expect(waived.status).toBe('waived');
      expect(waived.waivedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(JSON.stringify(mine.body)).not.toContain('PRIVATE WAIVE REASON');
      expect(keysIn(mine.body).has('waivedBy')).toBe(false);
    });
  });

  // ---------------------------------------------------------------------
  describe('instructor earnings (own copy)', () => {
    it('own: exactly lessons, hours, hourly rate and own fee flags - no price, gross, net or revenue anywhere', async () => {
      if (!TEST_DATABASE_URL) return;
      const done = await makeLesson(s.tid, s.assigned.enrollmentId, s.mine, '2026-11-20', 'completed');
      const res = await call('get', `/instructors/${s.mine}/earnings`, s.instructorUser, 'instructor');
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.data).sort()).toEqual(['feeFlags', 'hourlyRate', 'totalHours', 'totalLessons']);
      expect(res.body.data.totalLessons).toBeGreaterThanOrEqual(1);
      expect(typeof res.body.data.totalHours).toBe('number');
      expect(res.body.data.hourlyRate).toBe(30);
      const keys = [...keysIn(res.body.data)];
      expect(keys.filter((k) => /cost|price|gross|net|revenue|totalFees|deDiscount/i.test(k))).toEqual([]);
      await pool.query(`DELETE FROM lessons WHERE id = $1`, [done]);
    });

    it("earnings are for the owner, admins and the instructor: another instructor, staff and viewer -> 403", async () => {
      if (!TEST_DATABASE_URL) return;
      expect((await call('get', `/instructors/${s.theirs}/earnings`, s.instructorUser, 'instructor')).status).toBe(403);
      expect((await call('get', `/instructors/${s.mine}/earnings`, s.staff, 'staff')).status).toBe(403);
      const viewer = await call('get', `/instructors/${s.mine}/earnings`, s.viewer, 'viewer');
      expect(viewer.status).toBe(403);
      expect(viewer.body.data).toBeUndefined();
      for (const [userId, role] of [[s.owner, 'owner'], [s.admin, 'admin']]) {
        const res = await call('get', `/instructors/${s.mine}/earnings`, userId, role);
        expect(res.status, role).toBe(200);
        expect(res.body.data, role).toHaveProperty('grossEarnings');
      }
    });
  });

  // ---------------------------------------------------------------------
  describe('after-lesson note (lessons.instructor_note)', () => {
    const setReviewedDaysAgo = (lessonId: string, days: number) =>
      pool.query(`UPDATE lessons SET status = 'completed', reviewed_at = (now() AT TIME ZONE 'UTC') - make_interval(days => $2) WHERE id = $1`, [lessonId, days]);

    it('instructor completes their own lesson with a note -> saved and logged; the booking note is untouched', async () => {
      if (!TEST_DATABASE_URL) return;
      const lesson = await makeLesson(s.tid, s.assigned.enrollmentId, s.mine, '2026-12-05');
      const res = await call('post', `/lessons/${lesson}/complete`, s.instructorUser, 'instructor', { allowCorrection: false, instructorNote: '  Great lane changes; work on parking.  ' });
      expect(res.status).toBe(200);
      expect(res.body.data.instructorNote).toBe('Great lane changes; work on parking.');
      const row = (await pool.query(`SELECT status, notes, instructor_note FROM lessons WHERE id = $1`, [lesson])).rows[0];
      expect(row).toEqual({ status: 'completed', notes: 'BOOKING NOTE from the office', instructor_note: 'Great lane changes; work on parking.' });
      const audit = await auditFor(lesson);
      // One line for the lesson (§107), and as before one for the note.
      expect(audit.map((line) => line.action)).toEqual(['lesson.completed', 'lesson.instructor_note']);
      expect(audit[1]).toMatchObject({
        action: 'lesson.instructor_note',
        actor_user_id: s.instructorUser,
        old_value: null,
        new_value: { change: 'written', version: 1 },
      });
    });

    it("another instructor's lesson -> 403 (complete with a note, or edit), nothing changes", async () => {
      if (!TEST_DATABASE_URL) return;
      const theirs = await makeLesson(s.tid, s.unassigned.enrollmentId, s.theirs, '2026-12-05');
      const theirsDone = await makeLesson(s.tid, s.unassigned.enrollmentId, s.theirs, '2026-12-04');
      await setReviewedDaysAgo(theirsDone, 1);
      const before = await school();
      expect((await call('post', `/lessons/${theirs}/complete`, s.instructorUser, 'instructor', { allowCorrection: false, instructorNote: 'not mine' })).status).toBe(403);
      expect((await call('patch', `/lessons/${theirsDone}/instructor-note`, s.instructorUser, 'instructor', { instructorNote: 'not mine' })).status).toBe(403);
      expect(await school()).toEqual(before);
    });

    it('edit on day 6 -> 200 and logged, without the text; day 8 -> 403 with nothing changed', async () => {
      if (!TEST_DATABASE_URL) return;
      const lesson = await makeLesson(s.tid, s.assigned.enrollmentId, s.mine, '2026-11-25');
      await setReviewedDaysAgo(lesson, 6);
      await pool.query(`UPDATE lessons SET instructor_note = 'first' WHERE id = $1`, [lesson]);
      // The instructor's lesson list says the same thing (it drives the Edit button).
      const editable = async () =>
        (await call('get', `/lessons/instructor/${s.mine}`, s.instructorUser, 'instructor')).body.data.find((l: { id: string }) => l.id === lesson)
          .instructorNoteEditable;
      expect(await editable()).toBe(true);
      const day6 = await call('patch', `/lessons/${lesson}/instructor-note`, s.instructorUser, 'instructor', { instructorNote: 'second' });
      expect(day6.status).toBe(200);
      expect((await auditFor(lesson)).at(-1)).toMatchObject({ old_value: null, new_value: { change: 'changed', version: 2 } });

      await setReviewedDaysAgo(lesson, 8);
      expect(await editable()).toBe(false);
      const before = await school();
      const day8 = await call('patch', `/lessons/${lesson}/instructor-note`, s.instructorUser, 'instructor', { instructorNote: 'third' });
      expect(day8.status).toBe(403);
      expect(await school()).toEqual(before);
    });

    it('a lesson that is not completed (no-show, cancelled, scheduled) -> note write 403', async () => {
      if (!TEST_DATABASE_URL) return;
      for (const status of ['no_show', 'cancelled', 'scheduled']) {
        const lesson = await makeLesson(s.tid, s.assigned.enrollmentId, s.mine, '2026-11-26', status);
        await pool.query(`UPDATE lessons SET reviewed_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [lesson]);
        const res = await call('patch', `/lessons/${lesson}/instructor-note`, s.instructorUser, 'instructor', { instructorNote: 'nope' });
        expect(res.status, status).toBe(403);
        expect((await pool.query(`SELECT instructor_note FROM lessons WHERE id = $1`, [lesson])).rows[0].instructor_note, status).toBeNull();
      }
    });

    it('owner/admin/staff/viewer cannot write it (edit 403; office complete with a note 403 before anything changes); they can read it', async () => {
      if (!TEST_DATABASE_URL) return;
      const done = await makeLesson(s.tid, s.assigned.enrollmentId, s.mine, '2026-11-27');
      await setReviewedDaysAgo(done, 1);
      await pool.query(`UPDATE lessons SET instructor_note = 'the instructor wrote this' WHERE id = $1`, [done]);
      const scheduled = await makeLesson(s.tid, s.assigned.enrollmentId, s.mine, '2026-12-06');
      const before = await school();
      for (const [userId, role] of [[s.owner, 'owner'], [s.admin, 'admin'], [s.staff, 'staff'], [s.viewer, 'viewer']]) {
        expect((await call('patch', `/lessons/${done}/instructor-note`, userId, role, { instructorNote: 'office edit' })).status, role).toBe(403);
        expect((await call('post', `/lessons/${scheduled}/complete`, userId, role, { allowCorrection: false, instructorNote: 'office note' })).status, role).toBe(403);
        const read = await call('get', `/lessons/${done}`, userId, role);
        expect(read.status, role).toBe(200);
        expect(read.body.data.instructorNote, role).toBe('the instructor wrote this');
      }
      expect(await school()).toEqual(before);
    });

    it('the last note: the instructor sees it for an assigned student only (never the booking note); the office sees both', async () => {
      if (!TEST_DATABASE_URL) return;
      const done = await makeLesson(s.tid, s.assignedHome.enrollmentId, s.mine, '2026-11-28');
      await setReviewedDaysAgo(done, 1);
      await pool.query(`UPDATE lessons SET instructor_note = 'Hal: mirrors before merging' WHERE id = $1`, [done]);
      // Asked from the student's next lesson (2027-03-01), as the lesson card does.
      const next = s.assignedHome.lessonId;

      const mine = await call('get', `/lessons/student/${s.assignedHome.studentId}/last-completed-note?excludeLessonId=${next}`, s.instructorUser, 'instructor');
      expect(mine.status).toBe(200);
      expect(mine.body.data).toEqual({ date: '2026-11-28', instructorNote: 'Hal: mirrors before merging' });

      const notMine = await call('get', `/lessons/student/${s.unassigned.studentId}/last-completed-note?excludeLessonId=${s.unassigned.lessonId}`, s.instructorUser, 'instructor');
      expect(notMine.status).toBe(403);
      expect(notMine.body.data).toBeUndefined();

      const office = await call('get', `/lessons/student/${s.assignedHome.studentId}/last-completed-note?excludeLessonId=${next}`, s.staff, 'staff');
      expect(office.body.data).toMatchObject({ date: '2026-11-28', notes: 'BOOKING NOTE from the office', instructorNote: 'Hal: mirrors before merging' });

      // And on My Students, the assigned student carries it.
      const list = await call('get', `/students/instructor/${s.mine}`, s.instructorUser, 'instructor');
      const hal = list.body.data.find((r: { id: string }) => r.id === s.assignedHome.studentId);
      expect(hal.lastLessonNote).toEqual({ date: '2026-11-28', note: 'Hal: mirrors before merging' });
    });
  });
});
