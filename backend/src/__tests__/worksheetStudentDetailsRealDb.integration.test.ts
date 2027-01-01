import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof of feat/worksheet-student-details (docs/ARCHITECTURE.md
 * §74, "Student details from the worksheet"), through the real HTTP routes.
 *
 *   - On Record from worksheet, a form marked Issued may carry
 *     `studentChanges`: only the fields the office changed among date of
 *     birth, permit number, permit issue date and permit expiration. They
 *     are saved on the STUDENT record through studentService.updateStudent
 *     (the student page's own code), then the certificates are recorded,
 *     all in one transaction.
 *   - Any failure (a bad date, expiration before issue, an adult without an
 *     email, a certificate refusal) saves nothing at all, and the error names
 *     the form's serial.
 *   - One audit line per student lists WHICH fields changed and where they
 *     came from, never a value.
 *   - The date rules are shared with PUT /students/:id (the student page):
 *     a bad date is a 400 there too, and permit issue <= expiration is only
 *     checked when a permit date actually changes.
 *   - Office roles only; another school's student can't be edited this way.
 *
 * Bodies are what the frontend sends: the worksheet entry from
 * frontend/src/api/certificateStock.ts newWorksheetEntry (every key, null
 * where empty, studentChanges null or only the changed keys), and the
 * student page's full record from StudentModal.tsx handleSubmit.
 *
 * Fake data only. Gated behind TEST_DATABASE_URL (early return per test).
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

type StudentChanges = Partial<{
  dateOfBirth: string | null;
  learnerPermitNumber: string | null;
  learnerPermitIssueDate: string | null;
  learnerPermitExpiration: string | null;
  email: string;
}>;

/** Every key the frontend's worksheet entry carries (certificateStock.ts newWorksheetEntry). */
function entry(fields: Partial<{
  serialNumber: string;
  expectedVersion: number | null;
  outcome: 'issued' | 'voided' | 'still_with_instructor';
  studentId: string | null;
  enrollmentId: string | null;
  issueDate: string | null;
  recordMatchesWorksheet: boolean;
  voidReason: string | null;
  spoiledReturned: boolean;
  confirmNotAssigned: boolean;
  studentChanges: StudentChanges | null;
}>) {
  return {
    serialNumber: fields.serialNumber ?? '',
    expectedVersion: fields.expectedVersion ?? null,
    outcome: fields.outcome ?? 'still_with_instructor',
    studentId: fields.studentId ?? null,
    enrollmentId: fields.enrollmentId ?? null,
    issueDate: fields.issueDate ?? null,
    recordMatchesWorksheet: fields.recordMatchesWorksheet ?? false,
    voidReason: fields.voidReason ?? null,
    spoiledReturned: fields.spoiledReturned ?? false,
    confirmNotAssigned: fields.confirmNotAssigned ?? false,
    studentChanges: fields.studentChanges ?? null,
  };
}

/** Turns 16 this year: under 18 in whatever year the tests run. */
const bornOn = (monthDay: string) => `${new Date().getUTCFullYear() - 16}-${monthDay}`;

describe('real-Postgres: student details from the worksheet (feat/worksheet-student-details, §74)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');

  const stamp = Date.now();
  const P = 'W' + Array.from(String(stamp).slice(-6)).map((d) => String.fromCharCode(65 + Number(d))).join('');
  const OP = 'X' + P.slice(1);
  const tenants: string[] = [];
  const users: string[] = [];

  async function makeTenant(label: string): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Details ${label} School`, `details-${label}-${stamp}`, `details-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number, cancellation_fee_payee, cancellation_fee_amount, staff_can_issue_certificates)
       VALUES ($1, $2, 'America/Los_Angeles', 'E0000', 'school', 50, true)`,
      [tid, `Details ${label} School`]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string, instructorId: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@details.example.com`,
        PASSWORD_HASH,
        `Details ${role}`,
      ])
    ).rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
      [id, tid, role, instructorId]
    );
    users.push(id);
    return id;
  }

  async function makeSchool(label: string, prefix: string) {
    const tid = await makeTenant(label);
    const maria = (
      await pool.query(
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, hourly_rate)
         VALUES ($1, 'Maria Lopez', $2, '555-0199', '2026-01-01', 30) RETURNING id`,
        [tid, `maria-${crypto.randomUUID()}@details.example.com`]
      )
    ).rows[0].id as string;
    const school = {
      tid,
      maria,
      prefix,
      owner: await makeUser(tid, 'owner'),
      admin: await makeUser(tid, 'admin'),
      staff: await makeUser(tid, 'staff'),
      viewer: await makeUser(tid, 'viewer'),
      mariaUser: await makeUser(tid, 'instructor', maria),
    };
    return school;
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;
  let s: School;
  let other: School;

  type Method = 'get' | 'post' | 'put';
  const call = (method: Method, path: string, userId: string, role: string, body?: object, tid = s.tid) => {
    const t = jwt.sign({ userId, tenantId: tid, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
    const req = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${t}`);
    return body === undefined ? req : req.send(body);
  };

  const serialOf = (n: number, prefix = P) => `${prefix}${String(n).padStart(7, '0')}`;
  const serialRow = async (sn: string, tid = s.tid) =>
    (await pool.query(`SELECT * FROM certificate_stock_serials WHERE tenant_id = $1 AND serial_number = $2`, [tid, sn])).rows[0];
  const versionOf = async (sn: string, tid = s.tid) => Number((await serialRow(sn, tid)).version);

  /** Student fields as text (YYYY-MM-DD), exactly as stored. */
  const studentRow = async (id: string) =>
    (
      await pool.query(
        `SELECT email, date_of_birth::text AS dob, learner_permit_number AS permit,
                learner_permit_issue_date::text AS issued, learner_permit_expiration::text AS expires,
                updated_by, updated_at
           FROM students WHERE id = $1`,
        [id]
      )
    ).rows[0];

  const detailAudit = async (tid: string, studentId?: string) =>
    (
      await pool.query(
        `SELECT actor_user_id, subject_type, subject_id, old_value, new_value, created_at FROM audit_log
          WHERE tenant_id = $1 AND action = 'student.details_updated' ${studentId ? 'AND subject_id = $2' : ''}
          ORDER BY created_at`,
        studentId ? [tid, studentId] : [tid]
      )
    ).rows;

  /**
   * What an audit line logs, minus the serial list. Serials are random
   * letters + digits, so one can contain a permit-like string by chance
   * (a prefix ending in "I" + "0000002"); created_at is a timestamp.
   */
  const loggedValues = (line: { old_value: unknown; new_value: Record<string, unknown> }) => {
    const rest = { ...line.new_value };
    delete rest.serialNumbers;
    return JSON.stringify({ old: line.old_value, new: rest });
  };

  /** Fingerprint of every tenant table (proves "nothing saved"). */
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

  /**
   * A student with a COMPLETED behind-the-wheel enrollment. `details` are
   * the student fields on file (default: none - no DOB, no permit).
   */
  async function makeBtwStudent(
    school: School,
    name: string,
    details: { email?: string | null; dob?: string | null; permit?: string | null; issued?: string | null; expires?: string | null } = {}
  ) {
    const [firstName, lastName] = name.split(' ');
    const student = await studentService.createStudent(school.tid, {
      fullName: name,
      firstName,
      lastName,
      phone: '555-0100',
      email: details.email ?? null,
    } as unknown as Parameters<typeof studentService.createStudent>[1]);
    // Fixture only: what is on file before the worksheet arrives (may be
    // inconsistent on purpose, e.g. permit issued after it expires).
    await pool.query(
      `UPDATE students SET date_of_birth = $2, learner_permit_number = $3, learner_permit_issue_date = $4, learner_permit_expiration = $5
        WHERE id = $1`,
      [student.id, details.dob ?? null, details.permit ?? null, details.issued ?? null, details.expires ?? null]
    );
    const enrollmentId = (
      await pool.query(`SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2 AND program_type = 'driver_training'`, [
        student.id,
        school.tid,
      ])
    ).rows[0].id as string;
    await pool.query(
      `UPDATE enrollments SET completed = true, completed_at = '2026-11-20 18:00:00', status = 'completed' WHERE id = $1`,
      [enrollmentId]
    );
    return { studentId: student.id as string, enrollmentId };
  }

  /** One Issued worksheet entry for form `n`, held by Maria. */
  async function issuedEntry(n: number, studentId: string, studentChanges: StudentChanges | null, school = s) {
    const sn = serialOf(n, school.prefix);
    return entry({
      serialNumber: sn,
      expectedVersion: await versionOf(sn, school.tid),
      outcome: 'issued',
      studentId,
      issueDate: '2026-12-10',
      recordMatchesWorksheet: true,
      studentChanges,
    });
  }
  const worksheet = (userId: string, role: string, entries: object[], school = s) =>
    call('post', '/certificate-stock/worksheet', userId, role, { instructorId: school.maria, entries }, school.tid);

  /** The student page's full edit payload (StudentModal formData + fullName), with `changes` applied. */
  async function studentPagePayload(studentId: string, changes: Record<string, unknown>) {
    const r = (await pool.query(`SELECT * FROM students WHERE id = $1`, [studentId])).rows[0];
    const day = (d: Date | null) => (d ? new Date(d).toISOString().split('T')[0] : '');
    return {
      fullName: r.full_name,
      firstName: r.first_name || '',
      lastName: r.last_name || '',
      middleName: r.middle_name || '',
      email: r.email,
      phone: r.phone || undefined,
      dateOfBirth: day(r.date_of_birth),
      address: r.address || '',
      addressLine1: r.address_line1 || '',
      addressLine2: r.address_line2 || '',
      city: r.city || '',
      state: r.state || '',
      zipCode: r.zip_code || '',
      pickupAddressDifferentFromHome: r.pickup_address_different_from_home ?? false,
      pickupAddressLine1: r.pickup_address_line1 || '',
      pickupAddressLine2: r.pickup_address_line2 || '',
      pickupCity: r.pickup_city || '',
      pickupState: r.pickup_state || '',
      pickupZipCode: r.pickup_zip_code || '',
      emergencyContactFirstName: r.emergency_contact_first_name || '',
      emergencyContactLastName: r.emergency_contact_last_name || '',
      emergencyContactPhone: r.emergency_contact_phone || '',
      emergencyContact2FirstName: r.emergency_contact_2_first_name || '',
      emergencyContact2LastName: r.emergency_contact_2_last_name || '',
      emergencyContact2Phone: r.emergency_contact_2_phone || '',
      hoursRequired: 6,
      learnerPermitNumber: r.learner_permit_number || '',
      learnerPermitIssueDate: day(r.learner_permit_issue_date),
      learnerPermitExpiration: day(r.learner_permit_expiration),
      notes: r.notes || '',
      ...changes,
    };
  }

  const savedRateLimit = process.env.RATE_LIMIT_MAX_REQUESTS;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    process.env.RATE_LIMIT_MAX_REQUESTS = '100000';
    vi.resetModules();
    app = (await import('../app')).default;
    studentService = await import('../services/studentService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    s = await makeSchool('a', P);
    other = await makeSchool('b', OP);
    // 40 DL 400D forms per school, all handed to Maria.
    for (const school of [s, other]) {
      const received = await call(
        'post',
        '/certificate-stock/batches',
        school.owner,
        'owner',
        { formType: 'DL_400D', firstSerial: serialOf(1, school.prefix), lastSerial: serialOf(40, school.prefix), receivedOn: '2026-11-03', issuedBeforeBdp: null },
        school.tid
      );
      expect(received.status, JSON.stringify(received.body)).toBe(201);
      const next = await call('get', '/certificate-stock/next?formType=DL_400D&count=40', school.staff, 'staff', undefined, school.tid);
      const handed = await call('post', '/certificate-stock/hand-out', school.staff, 'staff', { instructorId: school.maria, serials: next.body.data }, school.tid);
      expect(handed.status, JSON.stringify(handed.body)).toBe(200);
    }
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    process.env.RATE_LIMIT_MAX_REQUESTS = savedRateLimit;
    const guarded = ['certificate_stock_serials', 'certificate_stock_batches', 'certificates', 'approval_requests', 'audit_log'];
    const inTransaction = async (work: (c: PoolClient) => Promise<void>) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await work(client);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    };
    await inTransaction(async (client) => {
      await client.query("SET LOCAL session_replication_role = 'replica'");
      for (const tid of tenants) {
        for (const table of guarded) await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
      }
    });
    await inTransaction(async (client) => {
      for (const tid of tenants) {
        for (const table of ['notification_queue', 'fee_flags', 'payments', 'lessons', 'enrollments', 'students', 'instructors', 'user_tenant_memberships', 'scheduling_settings', 'tenant_settings']) {
          await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tid]);
        }
        await client.query('DELETE FROM tenants WHERE id = $1', [tid]);
      }
    });
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
  });

  // -------------------------------------------------------------------------
  describe('record from worksheet with student details', () => {
    it('fills a blank DOB and permit on the student, then records the certificate; one audit line names the fields, never the values', async () => {
      if (!TEST_DATABASE_URL) return;
      const ava = await makeBtwStudent(s, 'Ava Torres');
      // The office screen shows all four fields from the record (blank here).
      const btw = await call('get', `/certificate-stock/students/${ava.studentId}/btw`, s.staff, 'staff');
      expect(btw.body.data).toMatchObject({ dateOfBirth: null, permitNumber: null, permitIssueDate: null, permitExpiration: null });

      const changes = { dateOfBirth: bornOn('03-14'), learnerPermitNumber: 'I7654321', learnerPermitIssueDate: '2025-04-01', learnerPermitExpiration: '2026-04-01' };
      const res = await worksheet(s.staff, 'staff', [await issuedEntry(1, ava.studentId, changes)]);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data.results[0].status).toBe('issued');

      expect(await studentRow(ava.studentId)).toMatchObject({
        dob: bornOn('03-14'),
        permit: 'I7654321',
        issued: '2025-04-01',
        expires: '2026-04-01',
        updated_by: s.staff,
      });
      const cert = (await pool.query(`SELECT * FROM certificates WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serialOf(1)])).rows[0];
      expect(cert).toMatchObject({ status: 'issued', enrollment_id: ava.enrollmentId });
      // Nothing is copied onto the certificate or the stock serial.
      expect(JSON.stringify(cert)).not.toContain('I7654321');
      expect(JSON.stringify(await serialRow(serialOf(1)))).not.toContain('I7654321');
      expect((await serialRow(serialOf(1))).state).toBe('issued');

      const lines = await detailAudit(s.tid, ava.studentId);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ actor_user_id: s.staff, subject_type: 'student', subject_id: ava.studentId, old_value: null });
      expect(lines[0].new_value).toEqual({
        source: 'certificate_worksheet',
        fields: ['date_of_birth', 'learner_permit_number', 'learner_permit_issue_date', 'learner_permit_expiration'],
        serialNumbers: [serialOf(1)],
        instructorId: s.maria,
      });
      const logged = loggedValues(lines[0]);
      for (const value of Object.values(changes)) expect(logged).not.toContain(value);
    });

    it('corrects an existing value: only the changed field is saved and logged', async () => {
      if (!TEST_DATABASE_URL) return;
      const ben = await makeBtwStudent(s, 'Ben Ortiz', { dob: bornOn('05-01'), permit: 'I0000001', issued: '2025-06-01', expires: '2026-06-01' });
      const res = await worksheet(s.staff, 'staff', [await issuedEntry(2, ben.studentId, { learnerPermitNumber: 'I0000002' })]);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await studentRow(ben.studentId)).toMatchObject({ dob: bornOn('05-01'), permit: 'I0000002', issued: '2025-06-01', expires: '2026-06-01' });
      const lines = await detailAudit(s.tid, ben.studentId);
      expect(lines).toHaveLength(1);
      expect(lines[0].new_value.fields).toEqual(['learner_permit_number']);
      expect(loggedValues(lines[0])).not.toMatch(/I000000[12]/);
    });

    it('unchanged values are not saved or logged: studentChanges null, or the same values as on file', async () => {
      if (!TEST_DATABASE_URL) return;
      const cal = await makeBtwStudent(s, 'Cal Diaz', { dob: bornOn('07-07'), permit: 'I0000003', issued: '2025-07-01', expires: '2026-07-01' });
      const dee = await makeBtwStudent(s, 'Dee Kim', { dob: bornOn('08-08'), permit: 'I0000004' });
      const beforeCal = await studentRow(cal.studentId);
      const beforeDee = await studentRow(dee.studentId);
      const res = await worksheet(s.staff, 'staff', [
        await issuedEntry(3, cal.studentId, null),
        await issuedEntry(4, dee.studentId, { dateOfBirth: bornOn('08-08'), learnerPermitNumber: ' I0000004 ' }),
      ]);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data.results.map((r: { status: string }) => r.status)).toEqual(['issued', 'issued']);
      expect(await studentRow(cal.studentId)).toEqual(beforeCal);
      expect(await studentRow(dee.studentId)).toEqual(beforeDee);
      expect(await detailAudit(s.tid, cal.studentId)).toHaveLength(0);
      expect(await detailAudit(s.tid, dee.studentId)).toHaveLength(0);
    });

    it('an invalid value is a 400 naming the form, and NOTHING is saved: no student change, no certificate, no serial change', async () => {
      if (!TEST_DATABASE_URL) return;
      const eve = await makeBtwStudent(s, 'Eve Ruiz', { permit: 'I0000005', issued: '2025-03-01', expires: '2026-03-01' });
      const fin = await makeBtwStudent(s, 'Fin Lee');
      const cases: [StudentChanges, RegExp][] = [
        [{ dateOfBirth: '2009-02-30' }, /date of birth/i],
        [{ dateOfBirth: '14/03/2009' }, /date of birth/i],
        [{ learnerPermitExpiration: '2025-01-01' }, /expiration/i],
        [{ learnerPermitIssueDate: '2026-05-01' }, /expiration/i],
        [{ dateOfBirth: '1990-01-01' }, /email is required/i],
        [{ learnerPermitNumber: '' }, /can't be cleared/i],
        [{ learnerPermitNumber: null }, /can't be cleared/i],
        [{ email: 'eve@example.com' }, /email/i],
      ];
      for (const [changes, message] of cases) {
        const before = await snapshot(s.tid);
        // A good second form proves the whole worksheet is refused, not just one form.
        const res = await worksheet(s.staff, 'staff', [
          await issuedEntry(6, fin.studentId, { dateOfBirth: bornOn('09-09') }),
          await issuedEntry(5, eve.studentId, changes),
        ]);
        expect(res.status, JSON.stringify(changes)).toBe(400);
        expect(res.body.error, JSON.stringify(changes)).toMatch(message);
        expect(res.body.error).toContain(serialOf(5));
        expect(res.body.meta).toMatchObject({ serialNumber: serialOf(5) });
        expect(await snapshot(s.tid), JSON.stringify(changes)).toEqual(before);
      }
    });

    it('a certificate refusal after a valid student change also saves nothing', async () => {
      if (!TEST_DATABASE_URL) return;
      const gus = await makeBtwStudent(s, 'Gus Park');
      await pool.query(`UPDATE enrollments SET completed = false, completed_at = NULL, status = 'active' WHERE student_id = $1`, [gus.studentId]);
      const before = await snapshot(s.tid);
      const res = await worksheet(s.staff, 'staff', [await issuedEntry(7, gus.studentId, { dateOfBirth: bornOn('10-10') })]);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/complete/i);
      expect(res.body.meta).toMatchObject({ serialNumber: serialOf(7) });
      expect(await snapshot(s.tid)).toEqual(before);
      expect((await studentRow(gus.studentId)).dob).toBeNull();
    });

    it('a student with bad permit dates already on file can still have the DOB filled (the order is checked only when a permit date changes)', async () => {
      if (!TEST_DATABASE_URL) return;
      const hal = await makeBtwStudent(s, 'Hal Wong', { permit: 'I0000008', issued: '2026-05-01', expires: '2025-05-01' });
      const res = await worksheet(s.staff, 'staff', [await issuedEntry(8, hal.studentId, { dateOfBirth: bornOn('11-11') })]);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect((await studentRow(hal.studentId)).dob).toBe(bornOn('11-11'));
    });

    it('staff with "Staff can issue certificates" off: the student fields are saved and the certificate goes for approval', async () => {
      if (!TEST_DATABASE_URL) return;
      await pool.query(`UPDATE tenant_settings SET staff_can_issue_certificates = false WHERE tenant_id = $1`, [s.tid]);
      try {
        const ivy = await makeBtwStudent(s, 'Ivy Chen', { dob: bornOn('01-01') });
        const res = await worksheet(s.staff, 'staff', [await issuedEntry(9, ivy.studentId, { learnerPermitNumber: 'I0000009' })]);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body.data.results[0].status).toBe('sent_for_approval');
        expect((await studentRow(ivy.studentId)).permit).toBe('I0000009');
        expect(await detailAudit(s.tid, ivy.studentId)).toHaveLength(1);
      } finally {
        await pool.query(`UPDATE tenant_settings SET staff_can_issue_certificates = true WHERE tenant_id = $1`, [s.tid]);
      }
    });

    it('owner and admin may too; viewer and instructor get 403 and the student is untouched', async () => {
      if (!TEST_DATABASE_URL) return;
      const jo = await makeBtwStudent(s, 'Jo Bell', { dob: bornOn('01-01') });
      const kim = await makeBtwStudent(s, 'Kim Ross', { dob: bornOn('01-01') });
      expect((await worksheet(s.owner, 'owner', [await issuedEntry(10, jo.studentId, { learnerPermitNumber: 'I0000010' })])).status).toBe(200);
      expect((await worksheet(s.admin, 'admin', [await issuedEntry(11, kim.studentId, { learnerPermitNumber: 'I0000011' })])).status).toBe(200);
      expect((await studentRow(jo.studentId)).permit).toBe('I0000010');
      expect((await studentRow(kim.studentId)).permit).toBe('I0000011');

      const lou = await makeBtwStudent(s, 'Lou Gray');
      const before = await snapshot(s.tid);
      for (const [user, role] of [[s.viewer, 'viewer'], [s.mariaUser, 'instructor']] as const) {
        const res = await worksheet(user, role, [await issuedEntry(12, lou.studentId, { learnerPermitNumber: 'I0000012' })]);
        expect(res.status, role).toBe(403);
        // The student summary with the four fields is office-only too.
        expect((await call('get', `/certificate-stock/students/${lou.studentId}/btw`, user, role)).status, role).toBe(403);
      }
      expect(await snapshot(s.tid)).toEqual(before);
    });

    it("another school's student can't be edited this way (404, both schools unchanged)", async () => {
      if (!TEST_DATABASE_URL) return;
      const mia = await makeBtwStudent(s, 'Mia Fox', { dob: bornOn('01-01'), permit: 'I0000013' });
      const beforeMine = await snapshot(s.tid);
      const beforeTheirs = await snapshot(other.tid);
      // Other school's staff, their own form, but school A's student id.
      const res = await worksheet(other.staff, 'staff', [await issuedEntry(1, mia.studentId, { learnerPermitNumber: 'HACKED1' }, other)], other);
      expect(res.status).toBe(404);
      expect(await snapshot(s.tid)).toEqual(beforeMine);
      expect(await snapshot(other.tid)).toEqual(beforeTheirs);
      expect((await studentRow(mia.studentId)).permit).toBe('I0000013');
    });
  });

  // -------------------------------------------------------------------------
  describe('the same date rules on the student page (PUT /students/:id)', () => {
    it('a bad date is a 400 with a clear message, never a 500, and nothing changes', async () => {
      if (!TEST_DATABASE_URL) return;
      const ned = await makeBtwStudent(s, 'Ned Hall', { dob: bornOn('01-01') });
      const before = await studentRow(ned.studentId);
      for (const [field, value, message] of [
        ['dateOfBirth', '2009-02-30', /date of birth/i],
        ['learnerPermitIssueDate', '2025-13-01', /permit issue date/i],
        ['learnerPermitExpiration', 'tomorrow', /permit expiration/i],
      ] as const) {
        const res = await call('put', `/students/${ned.studentId}`, s.staff, 'staff', await studentPagePayload(ned.studentId, { [field]: value }));
        expect(res.status, field).toBe(400);
        expect(res.body.error, field).toMatch(message);
      }
      expect(await studentRow(ned.studentId)).toEqual(before);
    });

    it('permit issue date after expiration is a 400 when either permit date changes', async () => {
      if (!TEST_DATABASE_URL) return;
      const ola = await makeBtwStudent(s, 'Ola Berg', { dob: bornOn('01-01'), issued: '2025-03-01', expires: '2026-03-01' });
      const before = await studentRow(ola.studentId);
      for (const changes of [{ learnerPermitExpiration: '2025-02-01' }, { learnerPermitIssueDate: '2026-04-01' }]) {
        const res = await call('put', `/students/${ola.studentId}`, s.staff, 'staff', await studentPagePayload(ola.studentId, changes));
        expect(res.status, JSON.stringify(changes)).toBe(400);
        expect(res.body.error).toMatch(/expiration/i);
      }
      expect(await studentRow(ola.studentId)).toEqual(before);
      // A valid change still saves.
      const ok = await call('put', `/students/${ola.studentId}`, s.staff, 'staff', await studentPagePayload(ola.studentId, { learnerPermitExpiration: '2026-09-01' }));
      expect(ok.status).toBe(200);
      expect((await studentRow(ola.studentId)).expires).toBe('2026-09-01');
    });

    it('a student with bad permit dates on file can still have other fields edited (dates sent unchanged)', async () => {
      if (!TEST_DATABASE_URL) return;
      const pat = await makeBtwStudent(s, 'Pat Moss', { dob: bornOn('01-01'), issued: '2026-05-01', expires: '2025-05-01' });
      const res = await call('put', `/students/${pat.studentId}`, s.staff, 'staff', await studentPagePayload(pat.studentId, { phone: '555-0177' }));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await studentRow(pat.studentId)).toMatchObject({ issued: '2026-05-01', expires: '2025-05-01' });
    });

    it('the student page writes no audit line (unchanged behaviour)', async () => {
      if (!TEST_DATABASE_URL) return;
      const quin = await makeBtwStudent(s, 'Quin Day', { dob: bornOn('01-01') });
      const res = await call('put', `/students/${quin.studentId}`, s.staff, 'staff', await studentPagePayload(quin.studentId, { learnerPermitNumber: 'I0000099' }));
      expect(res.status).toBe(200);
      expect(await detailAudit(s.tid, quin.studentId)).toHaveLength(0);
    });
  });
});
