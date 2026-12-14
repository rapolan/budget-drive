import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof of feat/certificate-inventory (docs/ARCHITECTURE.md
 * §74), through the real HTTP routes. Bodies are what
 * frontend/src/api/certificateStock.ts sends: every key present, null where
 * empty, false for an unticked box.
 *
 *   - Receive stock (owner/admin): range parsing, overlap, cap, issued on
 *     paper before BDP; nobody else can.
 *   - Every serial has one state; every change is checked server-side,
 *     audit-logged, and a second change from a stale read gets 409.
 *   - Hand out / return (office, DL 400D only), record from worksheet
 *     (office: issued through the EXISTING certificate path, voided, still
 *     held), lost/stolen (owner only, final).
 *   - "Staff can issue certificates" on: a staff record is final; off: it
 *     is a prepare -> approve request and the serial waits.
 *   - The existing certificate routes keep stock in step (issue, blank
 *     void, void of an issued certificate) and refuse a lost / pre-BDP /
 *     wrong-form serial.
 *   - Reconcile per batch adds up, issued-before-BDP included; forms held
 *     over 45 days are flagged by the SCHOOL's calendar day (UTC and
 *     America/Los_Angeles schools).
 *   - Instructors see their own forms only, never a DOB or permit number;
 *     viewers read stock with no student data; another school's serials
 *     can't be read or changed.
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
    studentChanges: null,
  };
}

const batchBody = (
  formType: string,
  firstSerial: string,
  lastSerial: string,
  receivedOn = '2026-11-03',
  before: { firstSerial: string; lastSerial: string } | null = null
) => ({ formType, firstSerial, lastSerial, receivedOn, issuedBeforeBdp: before });

describe('real-Postgres: certificate inventory (feat/certificate-inventory, §74)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');

  const stamp = Date.now();
  // A per-run serial prefix keeps this file's ranges apart from any other
  // run against the same database (letters only).
  const P = 'T' + Array.from(String(stamp).slice(-6)).map((d) => String.fromCharCode(65 + Number(d))).join('');
  const tenants: string[] = [];
  const users: string[] = [];

  async function makeTenant(label: string, timezone: string): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Stock ${label} School`, `stock-${label}-${stamp}`, `stock-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number, cancellation_fee_payee, cancellation_fee_amount)
       VALUES ($1, $2, $3, 'E0000', 'school', 50)`,
      [tid, `Stock ${label} School`, timezone]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string, instructorId: string | null = null): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@stock.example.com`,
        PASSWORD_HASH,
        `Stock ${role}`,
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
        [tid, name, `${name.split(' ')[0].toLowerCase()}-${crypto.randomUUID()}@stock.example.com`]
      )
    ).rows[0].id as string;
  }

  async function makeSchool(label: string, timezone = 'America/Los_Angeles') {
    const tid = await makeTenant(label, timezone);
    const maria = await makeInstructor(tid, 'Maria Lopez');
    const dan = await makeInstructor(tid, 'Dan Reyes');
    return {
      tid,
      maria,
      dan,
      owner: await makeUser(tid, 'owner'),
      admin: await makeUser(tid, 'admin'),
      staff: await makeUser(tid, 'staff'),
      viewer: await makeUser(tid, 'viewer'),
      mariaUser: await makeUser(tid, 'instructor', maria),
      danUser: await makeUser(tid, 'instructor', dan),
    };
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;
  let s: School;
  let other: School;

  /**
   * A minor (DOB 2009-03-14, permit on file) with a behind-the-wheel
   * enrollment, `hours` of completed lessons with `instructorId`, and the
   * enrollment marked complete (or not).
   */
  async function makeBtwStudent(school: School, name: string, opts: { hours?: number; completed?: boolean; instructorId?: string } = {}) {
    const [firstName, lastName] = name.split(' ');
    const student = await studentService.createStudent(school.tid, {
      fullName: name,
      firstName,
      lastName,
      phone: '555-0100',
      email: null,
      dateOfBirth: '2009-03-14',
      learnerPermitNumber: 'I1234567',
    } as unknown as Parameters<typeof studentService.createStudent>[1]);
    await pool.query(`UPDATE students SET learner_permit_number = 'I1234567' WHERE id = $1`, [student.id]);
    const enrollmentId = (
      await pool.query(`SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2 AND program_type = 'driver_training'`, [
        student.id,
        school.tid,
      ])
    ).rows[0].id as string;
    const hours = opts.hours ?? 6;
    for (let i = 0; i < Math.round(hours / 2); i++) {
      await pool.query(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
         VALUES ($1, $2, $3, 'behind_wheel', $4, '09:00:00', '11:00:00', 120, 100, 'completed')`,
        [school.tid, enrollmentId, opts.instructorId ?? school.maria, `2026-11-${String(10 + i).padStart(2, '0')}`]
      );
    }
    if (opts.completed !== false) {
      await pool.query(
        `UPDATE enrollments SET completed = true, completed_at = '2026-11-20 18:00:00', status = 'completed' WHERE id = $1`,
        [enrollmentId]
      );
    }
    return { studentId: student.id as string, enrollmentId };
  }

  type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = (method: Method, path: string, userId: string, role: string, body?: object, tid = s.tid) => {
    const t = jwt.sign({ userId, tenantId: tid, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
    const req = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${t}`);
    return body === undefined ? req : req.send(body);
  };

  const serialRow = async (serial: string, tid = s.tid) =>
    (await pool.query(`SELECT * FROM certificate_stock_serials WHERE tenant_id = $1 AND serial_number = $2`, [tid, serial])).rows[0];
  const versionOf = async (serial: string, tid = s.tid) => Number((await serialRow(serial, tid)).version);
  const ref = async (serial: string, tid = s.tid) => ({ serialNumber: serial, expectedVersion: await versionOf(serial, tid) });
  const auditActions = async (tid: string, action: string) =>
    Number((await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND action = $2`, [tid, action])).rows[0].n);
  const setStaffCanIssue = (on: boolean, tid = s.tid) =>
    pool.query(`UPDATE tenant_settings SET staff_can_issue_certificates = $2 WHERE tenant_id = $1`, [tid, on]);
  const serial = (n: number, prefix = P) => `${prefix}${String(n).padStart(7, '0')}`;

  /** Fingerprint of every tenant table (proves "nothing changed"). */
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

  const savedRateLimit = process.env.RATE_LIMIT_MAX_REQUESTS;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    process.env.RATE_LIMIT_MAX_REQUESTS = '100000';
    vi.resetModules();
    app = (await import('../app')).default;
    studentService = await import('../services/studentService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    s = await makeSchool('a');
    other = await makeSchool('b');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    process.env.RATE_LIMIT_MAX_REQUESTS = savedRateLimit;
    // Test teardown only: the guarded tables refuse deletes, so phase 1
    // clears this file's rows with triggers off for THIS transaction only.
    const guarded = ['certificate_stock_serials', 'certificate_stock_batches', 'certificates', 'approval_requests', 'audit_log'];
    const inTransaction = async (work: (c: PoolClient) => Promise<void>) => {
      for (let attempt = 1; ; attempt++) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await work(client);
          await client.query('COMMIT');
          return;
        } catch (err) {
          await client.query('ROLLBACK');
          if ((err as { code?: string }).code !== '40P01' || attempt >= 5) throw err;
        } finally {
          client.release();
        }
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
  describe('receive stock (owner/admin)', () => {
    it('shows the count first, then adds the range: one in-office serial per form, prefix and leading zeros kept', async () => {
      if (!TEST_DATABASE_URL) return;
      const preview = await call('post', '/certificate-stock/batches/preview', s.owner, 'owner', batchBody('DL_400D', serial(1), serial(50)));
      expect(preview.status).toBe(200);
      expect(preview.body.data).toMatchObject({ quantity: 50, firstSerial: serial(1), lastSerial: serial(50), issuedBeforeBdpQuantity: 0 });
      // A preview writes nothing.
      expect(await serialRow(serial(1))).toBeUndefined();

      const created = await call('post', '/certificate-stock/batches', s.owner, 'owner', batchBody('DL_400D', serial(1), serial(50)));
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ formType: 'DL_400D', firstSerial: serial(1), lastSerial: serial(50), quantity: 50 });
      const rows = (await pool.query(`SELECT serial_number, state FROM certificate_stock_serials WHERE batch_id = $1 ORDER BY serial_seq`, [created.body.data.id])).rows;
      expect(rows).toHaveLength(50);
      expect(rows[0]).toEqual({ serial_number: serial(1), state: 'in_office' });
      expect(rows[49]).toEqual({ serial_number: serial(50), state: 'in_office' });
      expect(await auditActions(s.tid, 'certificate_stock.received')).toBeGreaterThanOrEqual(1);
    });

    it('admin can receive too; staff, viewer and instructor get 403 and nothing is written', async () => {
      if (!TEST_DATABASE_URL) return;
      const admin = await call('post', '/certificate-stock/batches', s.admin, 'admin', batchBody('DL_400B', serial(1001), serial(1025)));
      expect(admin.status).toBe(201);
      const before = await snapshot(s.tid);
      for (const [user, role] of [[s.staff, 'staff'], [s.viewer, 'viewer'], [s.mariaUser, 'instructor']] as const) {
        const res = await call('post', '/certificate-stock/batches', user, role, batchBody('DL_400C', serial(2001), serial(2010)));
        expect(res.status, role).toBe(403);
      }
      expect(await snapshot(s.tid)).toEqual(before);
    });

    it('refuses mismatched ends, a reversed range, an unknown form, an oversize batch and any overlap - nothing written', async () => {
      if (!TEST_DATABASE_URL) return;
      const before = await snapshot(s.tid);
      const cases: [object, number, RegExp][] = [
        [batchBody('DL_400D', serial(3001), `Q${String(3010).padStart(7, '0')}`), 400, /same letters/i],
        [batchBody('DL_400D', serial(3001), `${P}${String(3010).padStart(8, '0')}`), 400, /same number of digits/i],
        [batchBody('DL_400D', serial(3010), serial(3001)), 400, /before the first/i],
        [batchBody('DL_999', serial(3001), serial(3010)), 400, /form/i],
        [batchBody('DL_400D', serial(3001), serial(3501)), 400, /500/],
        // Overlaps the first batch (1-50) - for any form type.
        [batchBody('DL_400C', serial(40), serial(60)), 409, /overlap/i],
        [batchBody('DL_400D', serial(50), serial(50)), 409, /overlap/i],
      ];
      for (const [body, status, message] of cases) {
        const res = await call('post', '/certificate-stock/batches', s.owner, 'owner', body);
        expect(res.status, JSON.stringify(body)).toBe(status);
        expect(res.body.error).toMatch(message);
      }
      expect(await snapshot(s.tid)).toEqual(before);
    });

    it('another school may hold the same serial numbers (overlap is per school)', async () => {
      if (!TEST_DATABASE_URL) return;
      const res = await call('post', '/certificate-stock/batches', other.owner, 'owner', batchBody('DL_400D', serial(1), serial(10)), other.tid);
      expect(res.status).toBe(201);
    });

    it('a sub-range can be marked "issued on paper before BDP" so the batch adds up from day one', async () => {
      if (!TEST_DATABASE_URL) return;
      const body = batchBody('DL_400D', serial(101), serial(120), '2026-11-01', { firstSerial: serial(101), lastSerial: serial(105) });
      const preview = await call('post', '/certificate-stock/batches/preview', s.owner, 'owner', body);
      expect(preview.body.data).toMatchObject({ quantity: 20, issuedBeforeBdpQuantity: 5 });
      const res = await call('post', '/certificate-stock/batches', s.owner, 'owner', body);
      expect(res.status).toBe(201);
      expect((await serialRow(serial(103))).state).toBe('issued_before_bdp');
      expect((await serialRow(serial(106))).state).toBe('in_office');

      // Outside the batch -> refused.
      const outside = await call('post', '/certificate-stock/batches', s.owner, 'owner',
        batchBody('DL_400D', serial(201), serial(210), '2026-11-01', { firstSerial: serial(209), lastSerial: serial(212) }));
      expect(outside.status).toBe(400);
    });
  });

  // -------------------------------------------------------------------------
  describe('hand out and return (office, DL 400D only)', () => {
    it('suggests the next N in order, then hands them to an instructor; staff may', async () => {
      if (!TEST_DATABASE_URL) return;
      const next = await call('get', '/certificate-stock/next?formType=DL_400D&count=6', s.staff, 'staff');
      expect(next.status).toBe(200);
      expect(next.body.data.map((r: { serialNumber: string }) => r.serialNumber)).toEqual([1, 2, 3, 4, 5, 6].map((n) => serial(n)));

      const res = await call('post', '/certificate-stock/hand-out', s.staff, 'staff', { instructorId: s.maria, serials: next.body.data });
      expect(res.status).toBe(200);
      const row = await serialRow(serial(1));
      expect(row).toMatchObject({ state: 'with_instructor', instructor_id: s.maria });
      expect(row.held_since).not.toBeNull();
      expect(await auditActions(s.tid, 'certificate_stock.handed_out')).toBe(6);
    });

    it('DL 400B/C can never be handed out', async () => {
      if (!TEST_DATABASE_URL) return;
      const res = await call('post', '/certificate-stock/hand-out', s.owner, 'owner', { instructorId: s.maria, serials: [await ref(serial(1001))] });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/400D/);
      expect((await serialRow(serial(1001))).state).toBe('in_office');
    });

    it('viewer and instructor cannot hand out or return (403, nothing changes)', async () => {
      if (!TEST_DATABASE_URL) return;
      const before = await snapshot(s.tid);
      for (const [user, role] of [[s.viewer, 'viewer'], [s.mariaUser, 'instructor']] as const) {
        expect((await call('post', '/certificate-stock/hand-out', user, role, { instructorId: s.maria, serials: [await ref(serial(7))] })).status).toBe(403);
        expect((await call('post', '/certificate-stock/return', user, role, { serials: [await ref(serial(1))] })).status).toBe(403);
      }
      expect(await snapshot(s.tid)).toEqual(before);
    });

    it('return to office puts unused forms back; returning one that is not out is refused', async () => {
      if (!TEST_DATABASE_URL) return;
      const res = await call('post', '/certificate-stock/return', s.staff, 'staff', { serials: [await ref(serial(6))] });
      expect(res.status).toBe(200);
      expect(await serialRow(serial(6))).toMatchObject({ state: 'in_office', instructor_id: null, held_since: null });
      const again = await call('post', '/certificate-stock/return', s.staff, 'staff', { serials: [await ref(serial(6))] });
      expect(again.status).toBe(409);
    });

    it('a stale read gets 409 and changes nothing; two people at once: exactly one wins', async () => {
      if (!TEST_DATABASE_URL) return;
      const stale = { serialNumber: serial(7), expectedVersion: (await versionOf(serial(7))) - 1 };
      const before = await serialRow(serial(7));
      const res = await call('post', '/certificate-stock/hand-out', s.staff, 'staff', { instructorId: s.dan, serials: [stale] });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SERIAL_CHANGED');
      expect(await serialRow(serial(7))).toEqual(before);

      const both = await Promise.all([
        call('post', '/certificate-stock/hand-out', s.staff, 'staff', { instructorId: s.dan, serials: [await ref(serial(8))] }),
        call('post', '/certificate-stock/hand-out', s.admin, 'admin', { instructorId: s.maria, serials: [await ref(serial(8))] }),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(Number((await serialRow(serial(8))).version)).toBe(1);
      // Back to the office, so later tests don't depend on who won.
      expect((await call('post', '/certificate-stock/return', s.staff, 'staff', { serials: [await ref(serial(8))] })).status).toBe(200);
    });

    it('a hand-out of several forms is all or nothing', async () => {
      if (!TEST_DATABASE_URL) return;
      const good = await ref(serial(9));
      const bad = await ref(serial(1)); // already with Maria
      const res = await call('post', '/certificate-stock/hand-out', s.staff, 'staff', { instructorId: s.dan, serials: [good, bad] });
      expect(res.status).toBe(409);
      expect((await serialRow(serial(9))).state).toBe('in_office');
    });
  });

  // -------------------------------------------------------------------------
  describe('record from worksheet', () => {
    it('setting ON: staff record Issued - a certificate through the existing path (fingerprint, DL 400D, enrollment); the serial is issued', async () => {
      if (!TEST_DATABASE_URL) return;
      await setStaffCanIssue(true);
      const ava = await makeBtwStudent(s, 'Ava Torres');
      // The office screen sees hours, DOB and permit from the student record.
      const btw = await call('get', `/certificate-stock/students/${ava.studentId}/btw`, s.staff, 'staff');
      expect(btw.status).toBe(200);
      expect(btw.body.data).toMatchObject({ dateOfBirth: '2009-03-14', permitNumber: 'I1234567' });
      expect(btw.body.data.enrollments[0]).toMatchObject({ enrollmentId: ava.enrollmentId, hoursCompleted: '6.00', hoursRequired: '6.00', underRequired: false, completed: true });

      const held = await call('get', `/certificate-stock/instructors/${s.maria}/held`, s.staff, 'staff');
      expect(held.body.data.map((r: { serialNumber: string }) => r.serialNumber)).toEqual([1, 2, 3, 4, 5].map((n) => serial(n)));

      const res = await call('post', '/certificate-stock/worksheet', s.staff, 'staff', {
        instructorId: s.maria,
        entries: [
          entry({ serialNumber: serial(1), expectedVersion: await versionOf(serial(1)), outcome: 'issued', studentId: ava.studentId, issueDate: '2026-12-10', recordMatchesWorksheet: true }),
          entry({ serialNumber: serial(2), expectedVersion: await versionOf(serial(2)), outcome: 'voided', voidReason: 'Wrote wrong date', spoiledReturned: true }),
          entry({ serialNumber: serial(3), expectedVersion: await versionOf(serial(3)), outcome: 'still_with_instructor' }),
        ],
      });
      expect(res.status).toBe(200);
      expect(res.body.data.results.map((r: { status: string }) => r.status)).toEqual(['issued', 'voided', 'unchanged']);

      const cert = (await pool.query(`SELECT * FROM certificates WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serial(1)])).rows[0];
      expect(cert).toMatchObject({ status: 'issued', form_type: 'DL_400D', enrollment_id: ava.enrollmentId, issued_by_instructor_id: s.maria, recorded_by: s.staff });
      expect(cert.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(await serialRow(serial(1))).toMatchObject({ state: 'issued', certificate_id: cert.id, last_holder_instructor_id: s.maria, instructor_id: null });

      const voidCert = (await pool.query(`SELECT * FROM certificates WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serial(2)])).rows[0];
      expect(voidCert).toMatchObject({ status: 'void', void_reason: 'Wrote wrong date', enrollment_id: null });
      expect(await serialRow(serial(2))).toMatchObject({ state: 'voided', state_note: 'Wrote wrong date', spoiled_returned: true, certificate_id: voidCert.id });
      expect(await serialRow(serial(3))).toMatchObject({ state: 'with_instructor', instructor_id: s.maria });

      // The salt never leaves the server.
      expect(keysIn(res.body)).not.toContain('salt');
      expect(await auditActions(s.tid, 'certificate_stock.issued')).toBe(1);
      expect(await auditActions(s.tid, 'certificate_stock.voided')).toBe(1);
    });

    it('Issued needs the student-record tick, a completed BTW enrollment and a date; Voided needs a reason (400, nothing written)', async () => {
      if (!TEST_DATABASE_URL) return;
      const leo = await makeBtwStudent(s, 'Leo Martinez', { completed: false, hours: 4 });
      const before = await snapshot(s.tid);
      const base = { serialNumber: serial(3), expectedVersion: await versionOf(serial(3)) };
      for (const [e, message] of [
        [entry({ ...base, outcome: 'issued', studentId: leo.studentId, issueDate: '2026-12-11', recordMatchesWorksheet: false }), /match/i],
        [entry({ ...base, outcome: 'issued', studentId: leo.studentId, issueDate: null, recordMatchesWorksheet: true }), /date/i],
        [entry({ ...base, outcome: 'issued', studentId: leo.studentId, issueDate: '2026-12-11', recordMatchesWorksheet: true }), /complete/i],
        [entry({ ...base, outcome: 'voided', voidReason: '  ' }), /reason/i],
      ] as const) {
        const res = await call('post', '/certificate-stock/worksheet', s.staff, 'staff', { instructorId: s.maria, entries: [e] });
        expect(res.status, JSON.stringify(e)).toBe(400);
        expect(res.body.error).toMatch(message);
      }
      expect(await snapshot(s.tid)).toEqual(before);

      // Under the required hours: a warning in the summary, never a block.
      const btw = await call('get', `/certificate-stock/students/${leo.studentId}/btw`, s.staff, 'staff');
      expect(btw.body.data.enrollments[0]).toMatchObject({ hoursCompleted: '4.00', hoursRequired: '6.00', underRequired: true, completed: false });
    });

    it('another serial: not assigned to this instructor -> 409 asking to confirm; confirmed -> recorded; already used -> 409', async () => {
      if (!TEST_DATABASE_URL) return;
      const zoe = await makeBtwStudent(s, 'Zoe Park');
      const e = entry({ serialNumber: serial(10), expectedVersion: await versionOf(serial(10)), outcome: 'issued', studentId: zoe.studentId, issueDate: '2026-12-09', recordMatchesWorksheet: true });
      const warn = await call('post', '/certificate-stock/worksheet', s.staff, 'staff', { instructorId: s.maria, entries: [e] });
      expect(warn.status).toBe(409);
      expect(warn.body.code).toBe('SERIAL_NOT_ASSIGNED');
      expect((await serialRow(serial(10))).state).toBe('in_office');

      const ok = await call('post', '/certificate-stock/worksheet', s.staff, 'staff', { instructorId: s.maria, entries: [{ ...e, confirmNotAssigned: true }] });
      expect(ok.status).toBe(200);
      expect((await serialRow(serial(10))).state).toBe('issued');

      const used = await call('post', '/certificate-stock/worksheet', s.staff, 'staff', {
        instructorId: s.maria,
        entries: [entry({ serialNumber: serial(10), expectedVersion: await versionOf(serial(10)), outcome: 'voided', voidReason: 'x', confirmNotAssigned: true })],
      });
      expect(used.status).toBe(409);
      expect(used.body.error).toMatch(/already/i);
    });

    it('a serial that is not in stock, or a classroom form, cannot be recorded from a worksheet', async () => {
      if (!TEST_DATABASE_URL) return;
      for (const sn of [serial(9999), serial(1002)]) {
        const res = await call('post', '/certificate-stock/worksheet', s.staff, 'staff', {
          instructorId: s.maria,
          entries: [entry({ serialNumber: sn, expectedVersion: 0, outcome: 'voided', voidReason: 'x', confirmNotAssigned: true })],
        });
        expect(res.status, sn).toBe(400);
      }
    });

    it('setting OFF: a staff Issued is a prepare -> approve request; the serial waits; owner approval issues it and the serial', async () => {
      if (!TEST_DATABASE_URL) return;
      await setStaffCanIssue(false);
      const kai = await makeBtwStudent(s, 'Kai Nguyen');
      const res = await call('post', '/certificate-stock/worksheet', s.staff, 'staff', {
        instructorId: s.maria,
        entries: [entry({ serialNumber: serial(3), expectedVersion: await versionOf(serial(3)), outcome: 'issued', studentId: kai.studentId, issueDate: '2026-12-11', recordMatchesWorksheet: true })],
      });
      expect(res.status).toBe(200);
      const result = res.body.data.results[0];
      expect(result.status).toBe('sent_for_approval');
      expect(await serialRow(serial(3))).toMatchObject({ state: 'with_instructor' });
      expect((await pool.query(`SELECT 1 FROM certificates WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serial(3)])).rows).toHaveLength(0);

      // While it waits, the form can't be returned or recorded again.
      const held = await call('get', `/certificate-stock/instructors/${s.maria}/held`, s.staff, 'staff');
      expect(held.body.data.find((r: { serialNumber: string }) => r.serialNumber === serial(3))).toMatchObject({ pendingApproval: true });
      expect((await call('post', '/certificate-stock/return', s.staff, 'staff', { serials: [await ref(serial(3))] })).status).toBe(409);

      const approved = await call('post', `/approvals/${result.approvalRequestId}/approve`, s.owner, 'owner', { confirmSnapshotHash: null });
      expect(approved.status).toBe(200);
      const cert = (await pool.query(`SELECT * FROM certificates WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serial(3)])).rows[0];
      expect(cert).toMatchObject({ status: 'issued', prepared_by: s.staff, approved_by: s.owner, form_type: 'DL_400D' });
      expect(await serialRow(serial(3))).toMatchObject({ state: 'issued', certificate_id: cert.id });
    });

    it('setting OFF: owner and admin still record directly', async () => {
      if (!TEST_DATABASE_URL) return;
      await setStaffCanIssue(false);
      const ian = await makeBtwStudent(s, 'Ian Cho');
      const res = await call('post', '/certificate-stock/worksheet', s.admin, 'admin', {
        instructorId: s.maria,
        entries: [entry({ serialNumber: serial(4), expectedVersion: await versionOf(serial(4)), outcome: 'issued', studentId: ian.studentId, issueDate: '2026-12-11', recordMatchesWorksheet: true })],
      });
      expect(res.status).toBe(200);
      expect(res.body.data.results[0].status).toBe('issued');
      expect((await serialRow(serial(4))).state).toBe('issued');
    });

    it('setting OFF: a staff Voided is still direct and final (owner decision)', async () => {
      if (!TEST_DATABASE_URL) return;
      await setStaffCanIssue(false);
      const res = await call('post', '/certificate-stock/worksheet', s.staff, 'staff', {
        instructorId: s.maria,
        entries: [entry({ serialNumber: serial(5), expectedVersion: await versionOf(serial(5)), outcome: 'voided', voidReason: 'Form torn', spoiledReturned: false })],
      });
      expect(res.status).toBe(200);
      expect(await serialRow(serial(5))).toMatchObject({ state: 'voided', spoiled_returned: false });
    });

    it('viewer and instructor cannot record from a worksheet', async () => {
      if (!TEST_DATABASE_URL) return;
      for (const [user, role] of [[s.viewer, 'viewer'], [s.mariaUser, 'instructor']] as const) {
        const res = await call('post', '/certificate-stock/worksheet', user, role, { instructorId: s.maria, entries: [] });
        expect(res.status, role).toBe(403);
      }
    });
  });

  // -------------------------------------------------------------------------
  describe('lost or stolen (owner only, final)', () => {
    it('admin, staff, viewer and instructor get 403; the owner marks them with a date and note', async () => {
      if (!TEST_DATABASE_URL) return;
      // Serial 11: hand it to Dan first, so a held form can be marked too.
      await call('post', '/certificate-stock/hand-out', s.staff, 'staff', { instructorId: s.dan, serials: [await ref(serial(11))] });
      const body = async () => ({ serials: [await ref(serial(11)), await ref(serial(12))], lostOn: '2026-12-01', note: 'Stolen from car' });
      for (const [user, role] of [[s.admin, 'admin'], [s.staff, 'staff'], [s.viewer, 'viewer'], [s.danUser, 'instructor']] as const) {
        expect((await call('post', '/certificate-stock/lost-stolen', user, role, await body())).status, role).toBe(403);
      }
      const res = await call('post', '/certificate-stock/lost-stolen', s.owner, 'owner', await body());
      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/DMV/);
      expect(await serialRow(serial(11))).toMatchObject({ state: 'lost_stolen', state_note: 'Stolen from car', instructor_id: null, last_holder_instructor_id: s.dan });
      expect(await auditActions(s.tid, 'certificate_stock.lost_stolen')).toBe(2);
    });

    it('needs a date and a note; a lost form can never be handed out, returned or issued again', async () => {
      if (!TEST_DATABASE_URL) return;
      expect((await call('post', '/certificate-stock/lost-stolen', s.owner, 'owner', { serials: [await ref(serial(13))], lostOn: null, note: 'x' })).status).toBe(400);
      expect((await call('post', '/certificate-stock/lost-stolen', s.owner, 'owner', { serials: [await ref(serial(13))], lostOn: '2026-12-01', note: '' })).status).toBe(400);
      expect((await call('post', '/certificate-stock/hand-out', s.owner, 'owner', { instructorId: s.maria, serials: [await ref(serial(12))] })).status).toBe(409);
      expect((await call('post', '/certificate-stock/lost-stolen', s.owner, 'owner', { serials: [await ref(serial(12))], lostOn: '2026-12-01', note: 'again' })).status).toBe(409);

      const amy = await makeBtwStudent(s, 'Amy Lost');
      const viaOldRoute = await call('post', `/enrollments/${amy.enrollmentId}/certificate`, s.owner, 'owner', { serialNumber: serial(12), issueDate: '2026-12-11', issuedByInstructorId: null });
      expect(viaOldRoute.status).toBe(409);
      expect(viaOldRoute.body.error).toMatch(/lost/i);
      expect((await pool.query(`SELECT 1 FROM certificates WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serial(12)])).rows).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  describe('the existing certificate routes keep stock in step', () => {
    it('issuing from the worklist with an in-office serial marks it issued; a pre-BDP or wrong-form serial is refused', async () => {
      if (!TEST_DATABASE_URL) return;
      const bo = await makeBtwStudent(s, 'Bo Worklist');
      const preBdp = await call('post', `/enrollments/${bo.enrollmentId}/certificate`, s.owner, 'owner', { serialNumber: serial(102), issueDate: '2026-12-11', issuedByInstructorId: null });
      expect(preBdp.status).toBe(409);
      const wrongForm = await call('post', `/enrollments/${bo.enrollmentId}/certificate`, s.owner, 'owner', { serialNumber: serial(1003), issueDate: '2026-12-11', issuedByInstructorId: null });
      expect(wrongForm.status).toBe(400);
      expect(wrongForm.body.error).toMatch(/400B/);

      const ok = await call('post', `/enrollments/${bo.enrollmentId}/certificate`, s.owner, 'owner', { serialNumber: serial(14), issueDate: '2026-12-11', issuedByInstructorId: null });
      expect(ok.status).toBe(201);
      expect(await serialRow(serial(14))).toMatchObject({ state: 'issued', certificate_id: ok.body.data.id });

      // A serial no batch covers still records as before (no stock yet).
      const cy = await makeBtwStudent(s, 'Cy Legacy');
      const legacy = await call('post', `/enrollments/${cy.enrollmentId}/certificate`, s.owner, 'owner', { serialNumber: 'ZZ0000001', issueDate: '2026-12-11', issuedByInstructorId: null });
      expect(legacy.status).toBe(201);
    });

    it('voiding an issued certificate voids its stock serial; recording a blank void voids an in-office serial', async () => {
      if (!TEST_DATABASE_URL) return;
      const certId = (await serialRow(serial(14))).certificate_id;
      const voided = await call('post', `/certificates/${certId}/void-issued`, s.owner, 'owner', { reason: 'Misspelled name', reissue: null });
      expect(voided.status).toBe(200);
      expect(await serialRow(serial(14))).toMatchObject({ state: 'voided', state_note: 'Misspelled name' });

      const blank = await call('post', '/certificates/void', s.owner, 'owner', { serialNumber: serial(15), voidReason: 'Coffee spill', issueDate: '2026-12-11' });
      expect(blank.status).toBe(201);
      expect(await serialRow(serial(15))).toMatchObject({ state: 'voided', state_note: 'Coffee spill', certificate_id: blank.body.data.id });
    });

    it('classroom issue: an online DE certificate takes a DL 400C serial from office stock', async () => {
      if (!TEST_DATABASE_URL) return;
      await call('post', '/certificate-stock/batches', s.owner, 'owner', batchBody('DL_400C', serial(3001), serial(3010)));
      const next = await call('get', '/certificate-stock/next?formType=DL_400C&count=1', s.staff, 'staff');
      expect(next.body.data[0].serialNumber).toBe(serial(3001));
      const de = await makeBtwStudent(s, 'Dee Online', { hours: 0 });
      const deEnrollment = (
        await pool.query(
          `INSERT INTO enrollments (tenant_id, student_id, program_type, hours_required, de_delivery_mode, manual_completed_hours, completed, completed_at, status)
           VALUES ($1, $2, 'driver_education', 30, 'online', 30, true, '2026-11-20 18:00:00', 'completed') RETURNING id`,
          [s.tid, de.studentId]
        )
      ).rows[0].id;
      const res = await call('post', `/enrollments/${deEnrollment}/certificate`, s.admin, 'admin', { serialNumber: serial(3001), issueDate: '2026-12-11', issuedByInstructorId: null });
      expect(res.status).toBe(201);
      expect(res.body.data.formType).toBe('DL_400C');
      expect((await serialRow(serial(3001))).state).toBe('issued');
    });
  });

  // -------------------------------------------------------------------------
  describe('reconcile, DL 803 and the 45-day flag', () => {
    it('every batch adds up: received = in office + with instructors + issued + issued before BDP + voided + lost', async () => {
      if (!TEST_DATABASE_URL) return;
      const res = await call('get', '/certificate-stock', s.staff, 'staff');
      expect(res.status).toBe(200);
      for (const batch of res.body.data.batches) {
        const c = batch.counts;
        expect(c.inOffice + c.withInstructor + c.issued + c.issuedBeforeBdp + c.voided + c.lostStolen, batch.firstSerial).toBe(batch.quantity);
        expect(batch.addsUp).toBe(true);
      }
      const preBdp = res.body.data.batches.find((b: { firstSerial: string }) => b.firstSerial === serial(101));
      expect(preBdp.counts).toMatchObject({ issuedBeforeBdp: 5, inOffice: 15 });
      const main = res.body.data.batches.find((b: { firstSerial: string }) => b.firstSerial === serial(1));
      expect(main.counts).toMatchObject({ lostStolen: 2 });
    });

    it('DL 803 data: serial, status, student name, date issued and the other stored columns; CSV guards formulas; staff yes, viewer no', async () => {
      if (!TEST_DATABASE_URL) return;
      const batchId = (await serialRow(serial(1))).batch_id;
      const res = await call('get', `/certificate-stock/batches/${batchId}/dl803`, s.staff, 'staff');
      expect(res.status).toBe(200);
      const row = res.body.data.rows.find((r: { serialNumber: string }) => r.serialNumber === serial(1));
      expect(row).toMatchObject({ status: 'Issued', studentName: 'Ava Torres', dateIssued: '2026-12-10', dateOfBirth: '2009-03-14', permitNumber: 'I1234567' });
      expect(Object.keys(row).sort()).toEqual(
        ['serialNumber', 'status', 'studentName', 'studentAddress', 'dateOfBirth', 'permitNumber', 'dateIssued', 'note'].sort()
      );
      const lost = res.body.data.rows.find((r: { serialNumber: string }) => r.serialNumber === serial(12));
      expect(lost).toMatchObject({ status: 'Lost or stolen', studentName: null });

      const csv = await call('get', `/certificate-stock/batches/${batchId}/dl803?format=csv`, s.staff, 'staff');
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text.split('\n')[0]).toMatch(/^Serial,Status,Student name/);

      expect((await call('get', `/certificate-stock/batches/${batchId}/dl803`, s.viewer, 'viewer')).status).toBe(403);
      expect((await call('get', `/certificate-stock/batches/${batchId}/dl803`, s.mariaUser, 'instructor')).status).toBe(403);
    });

    for (const timezone of ['UTC', 'America/Los_Angeles']) {
      it(`held too long: 44 and 45 days are not flagged, 46 is - by the school's day (${timezone})`, async () => {
        if (!TEST_DATABASE_URL) return;
        const school = await makeSchool(`hold-${timezone.replace(/\W/g, '')}`, timezone);
        const prefix = P + (timezone === 'UTC' ? 'U' : 'L');
        await call('post', '/certificate-stock/batches', school.owner, 'owner', batchBody('DL_400D', serial(1, prefix), serial(3, prefix)), school.tid);
        for (const [n, days] of [[1, 44], [2, 45], [3, 46]]) {
          // 23:30 on the school's own calendar day, `days` days ago: in Los
          // Angeles that instant is already the NEXT day in UTC, so counting
          // by the server's or UTC's day would be off by one.
          await pool.query(
            `UPDATE certificate_stock_serials
                SET state = 'with_instructor', instructor_id = $3, version = version + 1,
                    held_since = ((((now() AT TIME ZONE $4)::date - $5::int) + time '23:30') AT TIME ZONE $4)
              WHERE tenant_id = $1 AND serial_number = $2`,
            [school.tid, serial(n, prefix), school.maria, timezone, days]
          );
        }
        const res = await call('get', '/certificate-stock', school.viewer, 'viewer', undefined, school.tid);
        expect(res.status).toBe(200);
        const holding = res.body.data.withInstructors[0].serials as { serialNumber: string; daysHeld: number; heldTooLong: boolean }[];
        expect(holding.map((h) => [h.daysHeld, h.heldTooLong])).toEqual([[44, false], [45, false], [46, true]]);

        const alerts = await call('get', '/certificate-stock/held-too-long', school.staff, 'staff', undefined, school.tid);
        expect(alerts.body.data).toMatchObject({ count: 1, instructors: [{ instructorName: 'Maria Lopez', count: 1 }] });
      });
    }
  });

  // -------------------------------------------------------------------------
  describe('who sees what', () => {
    it("an instructor sees only their own forms and what the office recorded for them - never a DOB, permit number or another instructor's forms", async () => {
      if (!TEST_DATABASE_URL) return;
      const mine = await call('get', '/certificate-stock/mine', s.mariaUser, 'instructor');
      expect(mine.status).toBe(200);
      // Maria's forms 1-5 have all been recorded (6 went back to the office);
      // Dan's 11 was his, never hers.
      expect(mine.body.data.holding).toEqual([]);
      const danMine = await call('get', '/certificate-stock/mine', s.danUser, 'instructor');
      expect(danMine.body.data.holding).toEqual([]);
      const recorded = mine.body.data.recorded as { serialNumber: string; state: string; studentName: string | null }[];
      expect(recorded.find((r) => r.serialNumber === serial(1))).toMatchObject({ state: 'issued', studentName: 'Ava Torres' });
      expect(recorded.find((r) => r.serialNumber === serial(2))).toMatchObject({ state: 'voided', note: 'Wrote wrong date' });
      const keys = keysIn(mine.body);
      for (const banned of ['dateOfBirth', 'permitNumber', 'learnerPermitNumber', 'studentAddress', 'salt', 'studentId']) {
        expect(keys, banned).not.toContain(banned);
      }

      const dan = await call('get', '/certificate-stock/mine', s.danUser, 'instructor');
      expect(dan.body.data.recorded.map((r: { serialNumber: string }) => r.serialNumber)).not.toContain(serial(1));

      // No office route is open to them.
      for (const path of ['/certificate-stock', `/certificate-stock/instructors/${s.maria}/held`, `/certificate-stock/students/${crypto.randomUUID()}/btw`]) {
        expect((await call('get', path, s.mariaUser, 'instructor')).status, path).toBe(403);
      }
    });

    it('a viewer reads stock and reconcile with no student data, and writes nothing', async () => {
      if (!TEST_DATABASE_URL) return;
      const summary = await call('get', '/certificate-stock', s.viewer, 'viewer');
      expect(summary.status).toBe(200);
      const batchId = (await serialRow(serial(1))).batch_id;
      const serials = await call('get', `/certificate-stock/batches/${batchId}/serials`, s.viewer, 'viewer');
      expect(serials.status).toBe(200);
      const issued = serials.body.data.find((r: { serialNumber: string }) => r.serialNumber === serial(1));
      expect(issued).toMatchObject({ state: 'issued' });
      for (const banned of ['studentName', 'studentId', 'dateOfBirth', 'permitNumber']) {
        expect(keysIn(serials.body), banned).not.toContain(banned);
        expect(keysIn(summary.body), banned).not.toContain(banned);
      }
      // The office sees the student's name on the same read.
      const office = await call('get', `/certificate-stock/batches/${batchId}/serials`, s.staff, 'staff');
      expect(office.body.data.find((r: { serialNumber: string }) => r.serialNumber === serial(1))).toMatchObject({ studentName: 'Ava Torres' });
    });

    it("another school's serials can't be read or changed (404 / nothing changed)", async () => {
      if (!TEST_DATABASE_URL) return;
      const otherBatchId = (await serialRow(serial(1), other.tid)).batch_id;
      const otherBefore = await snapshot(other.tid);

      expect((await call('get', `/certificate-stock/batches/${otherBatchId}/serials`, s.owner, 'owner')).status).toBe(404);
      expect((await call('get', `/certificate-stock/batches/${otherBatchId}/dl803`, s.owner, 'owner')).status).toBe(404);
      expect((await call('get', `/certificate-stock/instructors/${other.maria}/held`, s.owner, 'owner')).status).toBe(404);

      // School A's serial(1) is issued; school B's serial(1) is in office. A
      // hand-out from A for B's instructor, or for B's version numbers, never
      // touches B's row.
      const handOut = await call('post', '/certificate-stock/hand-out', s.owner, 'owner', {
        instructorId: other.maria,
        serials: [{ serialNumber: serial(2), expectedVersion: await versionOf(serial(2), other.tid) }],
      });
      expect([404, 409]).toContain(handOut.status);
      const lost = await call('post', '/certificate-stock/lost-stolen', s.owner, 'owner', {
        serials: [{ serialNumber: serial(9), expectedVersion: 0 }, { serialNumber: serial(10), expectedVersion: await versionOf(serial(10), other.tid) }],
        lostOn: '2026-12-01',
        note: 'cross-tenant attempt',
      });
      expect(lost.status).toBe(409); // A's serial(10) is issued in A; B's untouched
      expect(await snapshot(other.tid)).toEqual(otherBefore);

      // B's summary shows only B's batch.
      const bSummary = await call('get', '/certificate-stock', other.owner, 'owner', undefined, other.tid);
      expect(bSummary.body.data.batches.map((b: { firstSerial: string }) => b.firstSerial)).toEqual([serial(1)]);
    });
  });

  // -------------------------------------------------------------------------
  describe('database guards and the existing-certificate dry run', () => {
    it('stock rows are never deleted, and a final state never changes', async () => {
      if (!TEST_DATABASE_URL) return;
      await expect(pool.query(`DELETE FROM certificate_stock_serials WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serial(20)])).rejects.toThrow(/never deleted/);
      await expect(pool.query(`DELETE FROM certificate_stock_batches WHERE tenant_id = $1`, [s.tid])).rejects.toThrow(/never deleted/);
      await expect(
        pool.query(`UPDATE certificate_stock_serials SET state = 'in_office', version = version + 1 WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serial(12)])
      ).rejects.toThrow(/lost_stolen/);
      await expect(
        pool.query(`UPDATE certificate_stock_serials SET serial_number = 'X1' WHERE tenant_id = $1 AND serial_number = $2`, [s.tid, serial(20)])
      ).rejects.toThrow(/never change/);
      await expect(
        pool.query(`UPDATE certificate_stock_batches SET quantity = 1 WHERE tenant_id = $1`, [s.tid])
      ).rejects.toThrow(/never change/);
    });

    it('dry-run report: which existing certificates fall inside a batch and which do not; owner/admin only; changes nothing', async () => {
      if (!TEST_DATABASE_URL) return;
      const before = await snapshot(s.tid);
      const res = await call('get', '/certificate-stock/existing-certificates-report', s.owner, 'owner');
      expect(res.status).toBe(200);
      const { matched, unmatched } = res.body.data as { matched: { serialNumber: string; batchFirstSerial: string; formTypeMatches: boolean }[]; unmatched: { serialNumber: string }[] };
      expect(matched.find((m) => m.serialNumber === serial(1))).toMatchObject({ batchFirstSerial: serial(1), formTypeMatches: true });
      expect(unmatched.map((u) => u.serialNumber)).toContain('ZZ0000001');
      expect(await snapshot(s.tid)).toEqual(before);
      expect((await call('get', '/certificate-stock/existing-certificates-report', s.staff, 'staff')).status).toBe(403);
    });
  });
});
