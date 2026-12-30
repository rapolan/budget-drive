import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { removePayments } from './fixtures/removePayments';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for Drop student + the Balance box
 * (feat/drop-student-balance-box, docs/ARCHITECTURE.md §67). Fake school,
 * fake names and emails only.
 *
 * Covers:
 *   - "After a drop, unknown enrollment cost counts as $0; unknown balance
 *     never counts as settled for archiving" - a prepaid student dropped
 *     before the first lesson holds credit; an active one is unchanged;
 *   - Refund credit (POST /students/:id/refund-credit) with the exact
 *     RefundCreditDialog payload: split across payments, partial, every cap
 *     (per payment, per enrollment, own enrollment only), cross-tenant 404,
 *     role gates, and a double submit that can never refund twice;
 *     refund_method saved on every row (migration 011);
 *   - Credits to refund (GET /payments/credits-to-refund);
 *   - the archive money rule for EVERY student (owed / credit / unknown ->
 *     409, never on Ready to Archive), completed students included, and
 *     Write off for any not-active student who owes;
 *   - lifecycle status (Active / Dropped / Completed / Archived): the SQL
 *     filter and the per-student value agree, the list filter and its
 *     counts over HTTP.
 *
 * Only the Google Calendar call is replaced - the database is never
 * mocked. Gated behind TEST_DATABASE_URL (early return per test).
 * Migrations 001-011 must already be applied. To run:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/dropBalanceRealDb.integration.test.ts
 */

vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: vi.fn(async () => {}) };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const SCHOOL_TZ = 'America/Los_Angeles';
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

describe('real-Postgres: Drop student + Balance box (§67)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');
  let closeOutService: typeof import('../services/closeOutService');
  let reporting: typeof import('../services/paymentReportingService');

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
        [`Drop ${label} School`, `drop-${label}-${stamp}`, `drop-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, cancellation_fee_window_hours, cancellation_fee_amount, license_number)
       VALUES ($1, $2, $3, 24, 40, 'E0000')`,
      [tid, `Drop ${label} School`, SCHOOL_TZ]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@drop.example.com`,
        PASSWORD_HASH,
        `Drop ${role}`,
      ])
    ).rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`,
      [id, tid, role]
    );
    users.push(id);
    return id;
  }

  async function makeInstructor(tid: string): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date)
         VALUES ($1, 'Drop Instructor', $2, '555-0199', '2026-01-01') RETURNING id`,
        [tid, `instructor-${crypto.randomUUID()}@drop.example.com`]
      )
    ).rows[0].id;
  }

  /** A school with an instructor and one user per role. */
  async function makeSchool(label: string) {
    const tid = await makeTenant(label);
    return {
      tid,
      instructor: await makeInstructor(tid),
      owner: await makeUser(tid, 'owner'),
      admin: await makeUser(tid, 'admin'),
      staff: await makeUser(tid, 'staff'),
      instructorUser: await makeUser(tid, 'instructor'),
      viewer: await makeUser(tid, 'viewer'),
    };
  }
  type School = Awaited<ReturnType<typeof makeSchool>>;

  /** A student as the app creates one: student + one active BTW enrollment (no cost set). */
  async function makeStudent(tid: string): Promise<{ studentId: string; enrollmentId: string }> {
    const student = await studentService.createStudent(tid, {
      fullName: 'Robin Refund',
      firstName: 'Robin',
      lastName: 'Refund',
      phone: '555-0100',
      email: `robin-${crypto.randomUUID()}@example.com`,
    } as Parameters<typeof studentService.createStudent>[1]);
    const enrollment = await pool.query('SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2', [
      student.id,
      tid,
    ]);
    return { studentId: student.id, enrollmentId: enrollment.rows[0].id };
  }

  async function addDeEnrollment(tid: string, studentId: string, totalCost: number | null, status = 'active') {
    return (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, status, completed, completed_at, total_cost, de_delivery_mode, hours_required)
         VALUES ($1, $2, 'driver_education', $3, $4, $5, $6, 'online', 30) RETURNING id`,
        [
          tid,
          studentId,
          status,
          status === 'completed',
          status === 'completed' ? new Date(Date.now() - 400 * 24 * 3600 * 1000) : null,
          totalCost,
        ]
      )
    ).rows[0].id as string;
  }

  async function addLesson(
    s: School,
    enrollmentId: string,
    opts: { daysFromNow?: number; date?: string; status?: string; cost?: number } = {}
  ): Promise<string> {
    const date =
      opts.date ??
      (
        await pool.query(`SELECT ((now() AT TIME ZONE $1)::date + $2::int)::text AS d`, [
          SCHOOL_TZ,
          opts.daysFromNow ?? 3,
        ])
      ).rows[0].d;
    return (
      await pool.query(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
         VALUES ($1, $2, $3, 'behind_wheel', $4, '09:00:00', '10:00:00', 1, $5, $6) RETURNING id`,
        [s.tid, enrollmentId, s.instructor, date, opts.cost ?? 100, opts.status ?? 'scheduled']
      )
    ).rows[0].id;
  }

  async function addPayment(tid: string, enrollmentId: string, amount: number, date = '2026-11-10', method = 'zelle') {
    return (
      await pool.query(
        `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
         VALUES ($1, $2, $3, $4, $5, 'lesson_payment', 'confirmed') RETURNING id`,
        [tid, enrollmentId, date, amount, method]
      )
    ).rows[0].id as string;
  }

  /** Complete every enrollment of a student, last year (clears the completion time rule). */
  async function completeAllLastYear(studentId: string) {
    await pool.query(
      `UPDATE enrollments SET status = 'completed', completed = true, completed_at = now() - interval '400 days'
       WHERE student_id = $1`,
      [studentId]
    );
  }

  /** Drop exactly as DropStudentDialog does after its preview. */
  async function drop(s: School, studentId: string) {
    const p = await closeOutService.getCloseOutPreview(s.tid, studentId);
    return closeOutService.closeOutStudent(s.tid, studentId, s.admin, {
      reasonCode: 'moved_away',
      note: null,
      expectedOutstanding: p.totalOwed,
      expectedCredit: p.totalCredit,
      expectedFutureLessonIds: p.futureLessons.map((l) => l.id),
      lateFeeLessonIds: [],
      notifyStudent: false,
    });
  }

  /** RefundCreditDialog's mutation body, field for field (an empty note is sent as null). */
  function refundPayload(refunds: { paymentId: string; amount: number; refundMethod: string }[], overrides = {}) {
    return { reasonCode: 'student_withdrew', note: null, refunds, ...overrides };
  }

  function refundCredit(s: School, studentId: string, body: unknown, userId = s.owner, role = 'owner', tid = s.tid) {
    return request(app)
      .post(`/api/v1/students/${studentId}/refund-credit`)
      .set('Authorization', `Bearer ${token(userId, role, tid)}`)
      .send(body as object);
  }

  async function balanceOf(s: School, studentId: string) {
    return (await studentService.getStudentById(studentId, s.tid))?.balance;
  }

  async function adjustmentRows(paymentIds: string[]) {
    return (
      await pool.query(
        `SELECT payment_id, adjustment_type, amount, refund_method, reason_code, created_by
         FROM payment_adjustments WHERE payment_id = ANY($1::uuid[]) ORDER BY created_at, id`,
        [paymentIds]
      )
    ).rows;
  }

  async function onWorklist(s: School, studentId: string) {
    const w = await studentService.getArchiveReadyWorklist(s.tid);
    return w.entries.some((e) => e.studentId === studentId);
  }

  async function cleanTenant(tid: string) {
    await removePayments(pool, tid);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const table of ['balance_write_offs', 'student_close_outs', 'payment_adjustments']) {
        await client.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
      }
      await client.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM fee_flags WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM balance_write_offs WHERE tenant_id = $1 AND reverses_id IS NOT NULL', [tid]);
      await client.query('DELETE FROM balance_write_offs WHERE tenant_id = $1', [tid]);
      await client.query('UPDATE enrollments SET close_out_id = NULL WHERE tenant_id = $1', [tid]);
      await client.query('UPDATE lessons SET close_out_id = NULL WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM student_close_outs WHERE tenant_id = $1', [tid]);
      await client.query('DELETE FROM payment_adjustments WHERE tenant_id = $1', [tid]);
      for (const table of ['balance_write_offs', 'student_close_outs', 'payment_adjustments']) {
        await client.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
      }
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
    closeOutService = await import('../services/closeOutService');
    reporting = await import('../services/paymentReportingService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) await cleanTenant(tid);
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
  });

  // ---------------------------------------------------------------------
  // After a drop, unknown cost counts as $0
  // ---------------------------------------------------------------------

  it('prepaid $200, 3 BTW lessons booked, dropped before the first: "You owe them $200 credit", on Credits to refund, NOT archivable; refund $200 -> settled, Ready to Archive, archive succeeds', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('prepaid');
    const { studentId, enrollmentId } = await makeStudent(s.tid);
    const paymentId = await addPayment(s.tid, enrollmentId, 200);
    for (const days of [3, 10, 17]) await addLesson(s, enrollmentId, { daysFromNow: days });

    // The dialog's money line already reads the balance as it will stand.
    const preview = await closeOutService.getCloseOutPreview(s.tid, studentId);
    expect(preview).toMatchObject({ totalOwed: 0, totalCredit: 200, balanceUnknown: false });
    const result = await drop(s, studentId);
    expect(result).toMatchObject({ lessonsCancelled: 3, amountOwed: 0, amountCredit: 200 });

    // The Balance box.
    expect(await balanceOf(s, studentId)).toEqual({ owed: 0, credit: 200, unknown: false, hasMoneyHistory: true });

    // Credits to refund lists them, with the payment to refund from.
    const credits = await reporting.getCreditsToRefund(s.tid);
    expect(credits).toEqual([
      {
        studentId,
        studentName: 'Robin Refund',
        lifecycleStatus: 'dropped',
        credit: 200,
        enrollments: [
          {
            enrollmentId,
            programType: 'driver_training',
            credit: 200,
            payments: [
              { paymentId, date: '2026-11-10', paymentMethod: 'zelle', amount: 200, alreadyRefunded: 0, remaining: 200 },
            ],
          },
        ],
      },
    ]);

    // Not on Ready to Archive; counted as waiting on a refund; archive 409.
    const worklist = await studentService.getArchiveReadyWorklist(s.tid);
    expect(worklist.entries.find((e) => e.studentId === studentId)).toBeUndefined();
    expect(worklist.waitingOnRefund.count).toBe(1);
    expect(worklist.waitingOnBalance.count).toBe(0);
    const blocked = await request(app)
      .post(`/api/v1/students/${studentId}/archive`)
      .set('Authorization', `Bearer ${token(s.admin, 'admin', s.tid)}`)
      .send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('You owe them $200.00 credit: refund it first.');

    // Refund it (RefundCreditDialog payload).
    const res = await refundCredit(s, studentId, refundPayload([{ paymentId, amount: 200, refundMethod: 'zelle' }]));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ totalRefunded: 200, creditAfter: 0 });
    expect(await adjustmentRows([paymentId])).toEqual([
      expect.objectContaining({ adjustment_type: 'refund', amount: '200.00', refund_method: 'zelle', created_by: s.owner }),
    ]);

    expect(await balanceOf(s, studentId)).toMatchObject({ owed: 0, credit: 0, unknown: false });
    expect(await reporting.getCreditsToRefund(s.tid)).toEqual([]);
    expect(await onWorklist(s, studentId)).toBe(true);
    const archived = await request(app)
      .post(`/api/v1/students/${studentId}/archive`)
      .set('Authorization', `Bearer ${token(s.admin, 'admin', s.tid)}`)
      .send({});
    expect(archived.status).toBe(200);
  });

  it('the same money while still ACTIVE is unchanged: no lessons -> balance unknown (not credit); lessons booked -> owes as before', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('active-unchanged');
    const a = await makeStudent(s.tid);
    await addPayment(s.tid, a.enrollmentId, 200);
    expect(await balanceOf(s, a.studentId)).toMatchObject({ owed: 0, credit: 0, unknown: true });

    const b = await makeStudent(s.tid);
    await addPayment(s.tid, b.enrollmentId, 200);
    for (const days of [3, 10, 17]) await addLesson(s, b.enrollmentId, { daysFromNow: days });
    expect(await balanceOf(s, b.studentId)).toMatchObject({ owed: 100, credit: 0, unknown: false });

    // Neither is on Credits to refund.
    expect(await reporting.getCreditsToRefund(s.tid)).toEqual([]);
  });

  it('a completed enrollment keeps an unknown cost unknown, even after the student is dropped - and that student is never archivable', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('unknown');
    const { studentId } = await makeStudent(s.tid);
    // DE completed last year with no cost on file (unknown), BTW active.
    await addDeEnrollment(s.tid, studentId, null, 'completed');
    await drop(s, studentId);

    const student = await studentService.getStudentById(studentId, s.tid);
    expect(student?.lifecycleStatus).toBe('dropped');
    expect(student?.balance).toMatchObject({ owed: 0, credit: 0, unknown: true });

    const worklist = await studentService.getArchiveReadyWorklist(s.tid);
    expect(worklist.entries.find((e) => e.studentId === studentId)).toBeUndefined();
    expect(worklist.waitingOnUnknownBalance.count).toBe(1);
    await expect(studentService.archiveStudent(studentId, s.tid, s.admin)).rejects.toMatchObject({
      statusCode: 409,
      code: 'BALANCE_UNKNOWN',
      message: 'Balance unknown: check the enrollment cost.',
    });
  });

  // ---------------------------------------------------------------------
  // Refund credit
  // ---------------------------------------------------------------------

  /** Dropped before any lesson after paying $120 then $80: $200 credit. */
  async function droppedWithTwoPayments(label: string) {
    const s = await makeSchool(label);
    const { studentId, enrollmentId } = await makeStudent(s.tid);
    const older = await addPayment(s.tid, enrollmentId, 120, '2026-10-01', 'cash');
    const newer = await addPayment(s.tid, enrollmentId, 80, '2026-10-15', 'venmo');
    await addLesson(s, enrollmentId, { daysFromNow: 5 });
    await drop(s, studentId);
    expect((await balanceOf(s, studentId))?.credit).toBe(200);
    return { s, studentId, enrollmentId, older, newer };
  }

  it('$200 credit across $120 + $80 payments: two refund rows with their own methods, credit 0, on Ready to Archive', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId, older, newer } = await droppedWithTwoPayments('split');

    // Credits to refund lists the payments newest first (the dialog prefills in that order).
    const [row] = await reporting.getCreditsToRefund(s.tid, studentId);
    expect(row.enrollments[0].payments.map((p) => [p.paymentId, p.paymentMethod, p.remaining])).toEqual([
      [newer, 'venmo', 80],
      [older, 'cash', 120],
    ]);

    const res = await refundCredit(
      s,
      studentId,
      refundPayload([
        { paymentId: newer, amount: 80, refundMethod: 'venmo' },
        { paymentId: older, amount: 120, refundMethod: 'check' },
      ])
    );
    expect(res.status).toBe(201);
    expect(res.body.data.adjustments).toHaveLength(2);
    const rows = await adjustmentRows([older, newer]);
    expect(rows.map((r) => [r.payment_id, r.amount, r.refund_method]).sort()).toEqual(
      [
        [newer, '80.00', 'venmo'],
        [older, '120.00', 'check'],
      ].sort()
    );
    expect(await balanceOf(s, studentId)).toMatchObject({ credit: 0, owed: 0, unknown: false });
    expect(await onWorklist(s, studentId)).toBe(true);
  });

  it('a partial refund lowers the credit by exactly that amount; the student stays on Credits to refund', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId, newer } = await droppedWithTwoPayments('partial');
    // Amount as a string, as a numeric field can arrive: coerced at the boundary.
    const res = await refundCredit(s, studentId, refundPayload([{ paymentId: newer, amount: '50' as unknown as number, refundMethod: 'venmo' }]));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ totalRefunded: 50, creditAfter: 150 });
    expect((await balanceOf(s, studentId))?.credit).toBe(150);
    const [row] = await reporting.getCreditsToRefund(s.tid, studentId);
    expect(row.credit).toBe(150);
    expect(row.enrollments[0].payments.find((p) => p.paymentId === newer)).toMatchObject({ alreadyRefunded: 50, remaining: 30 });
    expect(await onWorklist(s, studentId)).toBe(false);
  });

  it('over one payment\'s remaining amount -> 400 and nothing is written (all or nothing, even for the valid row)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId, older, newer } = await droppedWithTwoPayments('over-payment');
    const res = await refundCredit(
      s,
      studentId,
      refundPayload([
        { paymentId: older, amount: 100, refundMethod: 'cash' },
        { paymentId: newer, amount: 81, refundMethod: 'venmo' },
      ])
    );
    expect(res.status).toBe(400);
    expect(await adjustmentRows([older, newer])).toEqual([]);
    expect((await balanceOf(s, studentId))?.credit).toBe(200);
  });

  it('over the enrollment\'s credit -> 400 and nothing is written', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('over-credit');
    const { studentId, enrollmentId } = await makeStudent(s.tid);
    await addLesson(s, enrollmentId, { date: '2026-10-01', status: 'completed', cost: 100 });
    const p1 = await addPayment(s.tid, enrollmentId, 120);
    const p2 = await addPayment(s.tid, enrollmentId, 80);
    await drop(s, studentId);
    expect((await balanceOf(s, studentId))?.credit).toBe(100);

    const res = await refundCredit(
      s,
      studentId,
      refundPayload([
        { paymentId: p1, amount: 60, refundMethod: 'cash' },
        { paymentId: p2, amount: 41, refundMethod: 'cash' },
      ])
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/more than the credit/);
    expect(await adjustmentRows([p1, p2])).toEqual([]);
  });

  it('a payment of the same student\'s OTHER enrollment (no credit) -> 400; another school\'s payment or student -> 404', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId, newer } = await droppedWithTwoPayments('other-enrollment');
    // The same student's DE enrollment, completed and paid in full - no credit.
    const deId = await addDeEnrollment(s.tid, studentId, 50, 'completed');
    const dePayment = await addPayment(s.tid, deId, 50);
    const res = await refundCredit(s, studentId, refundPayload([{ paymentId: dePayment, amount: 10, refundMethod: 'cash' }]));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/holds no credit/);

    // Another school's payment, named on this student: 404.
    const other = await droppedWithTwoPayments('other-school');
    const foreign = await refundCredit(s, studentId, refundPayload([{ paymentId: other.newer, amount: 10, refundMethod: 'cash' }]));
    expect(foreign.status).toBe(404);
    // Another school's admin on this student: 404.
    const crossTenant = await refundCredit(
      s,
      studentId,
      refundPayload([{ paymentId: newer, amount: 10, refundMethod: 'cash' }]),
      other.s.admin,
      'admin',
      other.s.tid
    );
    expect(crossTenant.status).toBe(404);
    expect(await adjustmentRows([dePayment, newer, other.newer])).toEqual([]);
  });

  it.each(['staff', 'instructor', 'viewer'])('%s gets 403 on refund-credit and nothing is written', async (role) => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId, newer } = await droppedWithTwoPayments(`role-${role}`);
    const userId = role === 'staff' ? s.staff : role === 'instructor' ? s.instructorUser : s.viewer;
    const res = await refundCredit(s, studentId, refundPayload([{ paymentId: newer, amount: 10, refundMethod: 'venmo' }]), userId, role);
    expect(res.status).toBe(403);
    expect(await adjustmentRows([newer])).toEqual([]);
  });

  it('a missing or invalid method, an amount <= 0, an empty list or a bad reason -> 400, nothing written', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId, newer } = await droppedWithTwoPayments('bad-input');
    const bodies = [
      refundPayload([{ paymentId: newer, amount: 10, refundMethod: null as unknown as string }]),
      refundPayload([{ paymentId: newer, amount: 10, refundMethod: 'bitcoin' }]),
      refundPayload([{ paymentId: newer, amount: 0, refundMethod: 'venmo' }]),
      refundPayload([{ paymentId: newer, amount: -5, refundMethod: 'venmo' }]),
      refundPayload([]),
      refundPayload([{ paymentId: newer, amount: 10, refundMethod: 'venmo' }], { reasonCode: 'forgiven' }),
      refundPayload([{ paymentId: newer, amount: 10, refundMethod: 'venmo' }], { reasonCode: 'other', note: null }),
    ];
    for (const body of bodies) {
      expect((await refundCredit(s, studentId, body)).status).toBe(400);
    }
    expect(await adjustmentRows([newer])).toEqual([]);
  });

  it('a second identical submit is rejected by the caps - never a double refund (sequential and concurrent)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId, older, newer } = await droppedWithTwoPayments('double');
    const body = refundPayload([
      { paymentId: newer, amount: 80, refundMethod: 'venmo' },
      { paymentId: older, amount: 120, refundMethod: 'cash' },
    ]);
    expect((await refundCredit(s, studentId, body)).status).toBe(201);
    expect((await refundCredit(s, studentId, body)).status).toBe(400);
    expect(await adjustmentRows([older, newer])).toHaveLength(2);

    // Two at once: the row locks serialize them; exactly one wins.
    const twin = await droppedWithTwoPayments('double-concurrent');
    const twinBody = refundPayload([{ paymentId: twin.newer, amount: 80, refundMethod: 'venmo' }, { paymentId: twin.older, amount: 120, refundMethod: 'cash' }]);
    const results = await Promise.all([refundCredit(twin.s, twin.studentId, twinBody), refundCredit(twin.s, twin.studentId, twinBody)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await adjustmentRows([twin.older, twin.newer])).toHaveLength(2);
    expect((await balanceOf(twin.s, twin.studentId))?.credit).toBe(0);
  });

  it('an archived student\'s credit is refused (409, restore first)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId, newer } = await droppedWithTwoPayments('archived');
    await pool.query('UPDATE students SET archived_at = now() WHERE id = $1', [studentId]);
    const res = await refundCredit(s, studentId, refundPayload([{ paymentId: newer, amount: 10, refundMethod: 'venmo' }]));
    expect(res.status).toBe(409);
    expect(await adjustmentRows([newer])).toEqual([]);
  });

  it('Credits to refund over HTTP: owner/admin/staff read it, instructor 403; only this school, never an active student, credit > 0', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId } = await droppedWithTwoPayments('credits-list');
    // An ACTIVE student holding credit (paid ahead) is NOT on the list...
    const active = await makeStudent(s.tid);
    await pool.query('UPDATE enrollments SET total_cost = 100 WHERE id = $1', [active.enrollmentId]);
    await addPayment(s.tid, active.enrollmentId, 130);
    // A settled one is not.
    const settled = await makeStudent(s.tid);
    await pool.query('UPDATE enrollments SET total_cost = 100 WHERE id = $1', [settled.enrollmentId]);
    await addPayment(s.tid, settled.enrollmentId, 100);
    await droppedWithTwoPayments('credits-list-other'); // another school's credit

    for (const [userId, role] of [[s.owner, 'owner'], [s.admin, 'admin'], [s.staff, 'staff']]) {
      const res = await request(app).get('/api/v1/payments/credits-to-refund').set('Authorization', `Bearer ${token(userId, role, s.tid)}`);
      expect(res.status).toBe(200);
      expect(res.body.data.map((r: { studentId: string; lifecycleStatus: string; credit: number }) => [r.studentId, r.lifecycleStatus, r.credit])).toEqual([
        [studentId, 'dropped', 200],
      ]);
    }
    // ...but the Refund credit dialog (studentId) still gets their credit:
    // Refund credit stays available for an active student.
    const one = await request(app)
      .get(`/api/v1/payments/credits-to-refund?studentId=${active.studentId}`)
      .set('Authorization', `Bearer ${token(s.owner, 'owner', s.tid)}`);
    expect(one.status).toBe(200);
    expect(one.body.data).toHaveLength(1);
    expect(one.body.data[0]).toMatchObject({ studentId: active.studentId, lifecycleStatus: 'active', credit: 30 });
    // And the list matches the Archive page's "waiting on a refund" count.
    expect((await studentService.getArchiveReadyWorklist(s.tid)).waitingOnRefund.count).toBe(1);
    const instructorRes = await request(app)
      .get('/api/v1/payments/credits-to-refund')
      .set('Authorization', `Bearer ${token(s.instructorUser, 'instructor', s.tid)}`);
    expect(instructorRes.status).toBe(403);
    const bad = await request(app)
      .get('/api/v1/payments/credits-to-refund?studentId=not-a-uuid')
      .set('Authorization', `Bearer ${token(s.owner, 'owner', s.tid)}`);
    expect(bad.status).toBe(400);
  });

  // ---------------------------------------------------------------------
  // The archive money rule applies to every student
  // ---------------------------------------------------------------------

  it('completed + owing: 409 and not on Ready to Archive; Write off is offered and accepted; then archivable', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('completed-owing');
    const { studentId, enrollmentId } = await makeStudent(s.tid);
    await addLesson(s, enrollmentId, { date: '2025-09-01', status: 'completed', cost: 150 });
    await addPayment(s.tid, enrollmentId, 100, '2025-09-01');
    await completeAllLastYear(studentId);

    const student = await studentService.getStudentById(studentId, s.tid);
    expect(student).toMatchObject({ lifecycleStatus: 'completed', writeOffAvailable: true, balance: { owed: 50, credit: 0 } });
    expect(await onWorklist(s, studentId)).toBe(false);
    expect((await studentService.getArchiveReadyWorklist(s.tid)).waitingOnBalance.count).toBe(1);
    await expect(studentService.archiveStudent(studentId, s.tid, s.admin)).rejects.toMatchObject({
      statusCode: 409,
      code: 'STUDENT_STILL_OWES',
      message: 'Still owes $50.00: record a payment or write it off first.',
    });
    // Who owes you offers Write off (not Drop) for them.
    const [owes] = (await reporting.getWhoOwesYou(s.tid)).filter((r) => r.studentId === studentId);
    expect(owes).toMatchObject({ closeOutAvailable: false, writeOffAvailable: true });

    const wo = await request(app)
      .post(`/api/v1/students/${studentId}/write-off`)
      .set('Authorization', `Bearer ${token(s.owner, 'owner', s.tid)}`)
      .send({ reasonCode: 'uncollectable', note: null, expectedOutstanding: 50 });
    expect(wo.status).toBe(200);
    expect(await onWorklist(s, studentId)).toBe(true);
    await studentService.archiveStudent(studentId, s.tid, s.admin);
  });

  it('completed + credit: 409 until refunded; completed + settled: archivable straight away', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('completed-credit');
    const credit = await makeStudent(s.tid);
    await addLesson(s, credit.enrollmentId, { date: '2025-09-01', status: 'completed', cost: 100 });
    const paymentId = await addPayment(s.tid, credit.enrollmentId, 130, '2025-09-01');
    await completeAllLastYear(credit.studentId);
    const settled = await makeStudent(s.tid);
    await addLesson(s, settled.enrollmentId, { date: '2025-09-01', status: 'completed', cost: 100 });
    await addPayment(s.tid, settled.enrollmentId, 100, '2025-09-01');
    await completeAllLastYear(settled.studentId);

    expect(await onWorklist(s, credit.studentId)).toBe(false);
    expect(await onWorklist(s, settled.studentId)).toBe(true);
    await expect(studentService.archiveStudent(credit.studentId, s.tid, s.admin)).rejects.toMatchObject({
      statusCode: 409,
      code: 'STUDENT_HAS_CREDIT',
    });
    // writeOffAvailable is the status rule only; the Balance box also needs
    // money owed to show Write off, and the server refuses a write-off of
    // nothing.
    expect((await studentService.getStudentById(credit.studentId, s.tid))?.writeOffAvailable).toBe(true);
    await expect(
      closeOutService.writeOffStudentBalance(s.tid, credit.studentId, s.admin, { reasonCode: 'goodwill', expectedOutstanding: 0 })
    ).rejects.toMatchObject({ statusCode: 409 });
    // A COMPLETED student's credit is on Credits to refund (only active ones are left out).
    expect((await reporting.getCreditsToRefund(s.tid)).map((r) => [r.studentId, r.lifecycleStatus, r.credit])).toEqual([
      [credit.studentId, 'completed', 30],
    ]);

    const res = await refundCredit(s, credit.studentId, refundPayload([{ paymentId, amount: 30, refundMethod: 'zelle' }]));
    expect(res.status).toBe(201);
    expect(await reporting.getCreditsToRefund(s.tid)).toEqual([]);
    expect(await onWorklist(s, credit.studentId)).toBe(true);
    await studentService.archiveStudent(credit.studentId, s.tid, s.admin);
    await studentService.archiveStudent(settled.studentId, s.tid, s.admin);
  });

  it('an ACTIVE student who owes cannot be written off (409) - Write off is for Dropped or Completed only', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('active-wo');
    const { studentId, enrollmentId } = await makeStudent(s.tid);
    await addLesson(s, enrollmentId, { date: '2026-10-01', status: 'completed', cost: 90 });
    expect((await studentService.getStudentById(studentId, s.tid))?.writeOffAvailable).toBe(false);
    await expect(
      closeOutService.writeOffStudentBalance(s.tid, studentId, s.admin, { reasonCode: 'goodwill', expectedOutstanding: 90 })
    ).rejects.toMatchObject({ statusCode: 409, code: 'CLOSE_OUT_NOT_AVAILABLE' });
  });

  it('a student archived while owing (before this rule) is left archived and still shows the balance', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('legacy-archived');
    const { studentId, enrollmentId } = await makeStudent(s.tid);
    await addLesson(s, enrollmentId, { date: '2025-09-01', status: 'completed', cost: 120 });
    await completeAllLastYear(studentId);
    await pool.query('UPDATE students SET archived_at = now() WHERE id = $1', [studentId]);

    const student = await studentService.getStudentById(studentId, s.tid);
    expect(student).toMatchObject({ lifecycleStatus: 'archived', balance: { owed: 120, credit: 0 } });
    expect(student?.archivedAt).toBeTruthy();
  });

  // ---------------------------------------------------------------------
  // Lifecycle status: SQL filter and per-student value agree
  // ---------------------------------------------------------------------

  it('lifecycle: Active / Dropped / Completed / Archived - the list filter, its counts and each record agree', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('lifecycle');
    const active = await makeStudent(s.tid);
    const dropped = await makeStudent(s.tid);
    await drop(s, dropped.studentId);
    // Withdrawn the old way (plain Withdraw, no drop record) is Dropped too.
    const withdrawn = await makeStudent(s.tid);
    await pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [withdrawn.enrollmentId]);
    const completed = await makeStudent(s.tid);
    await completeAllLastYear(completed.studentId);
    // Completed DE but still active BTW: Active.
    const mixed = await makeStudent(s.tid);
    await addDeEnrollment(s.tid, mixed.studentId, 0, 'completed');
    const archived = await makeStudent(s.tid);
    await pool.query('UPDATE students SET archived_at = now() WHERE id = $1', [archived.studentId]);

    const expected: Record<string, string> = {
      [active.studentId]: 'active',
      [dropped.studentId]: 'dropped',
      [withdrawn.studentId]: 'dropped',
      [completed.studentId]: 'completed',
      [mixed.studentId]: 'active',
      [archived.studentId]: 'archived',
    };
    for (const [id, lifecycle] of Object.entries(expected)) {
      expect((await studentService.getStudentById(id, s.tid))?.lifecycleStatus).toBe(lifecycle);
    }

    const auth = `Bearer ${token(s.staff, 'staff', s.tid)}`;
    for (const status of ['active', 'dropped', 'completed', 'archived']) {
      const res = await request(app).get(`/api/v1/students?status=${status}`).set('Authorization', auth);
      expect(res.status).toBe(200);
      const ids = res.body.data.map((st: { id: string }) => st.id).sort();
      expect(ids).toEqual(Object.keys(expected).filter((id) => expected[id] === status).sort());
      for (const st of res.body.data) expect(st.lifecycleStatus).toBe(status);
      expect(res.body.pagination.total).toBe(ids.length);
      expect(res.body.statusCounts).toEqual({ active: 2, dropped: 2, completed: 1, archived: 1 });
    }

    // No status: unchanged (every student not archived), no counts.
    const all = await request(app).get('/api/v1/students').set('Authorization', auth);
    expect(all.body.data).toHaveLength(5);
    expect(all.body.statusCounts).toBeUndefined();
    expect((await request(app).get('/api/v1/students?status=gone').set('Authorization', auth)).status).toBe(400);
  });

  it('Balance box fields: owner/admin/staff get the balance on the record; hasMoneyHistory only with money', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeSchool('balance-box');
    const none = await makeStudent(s.tid);
    const paid = await makeStudent(s.tid);
    await addPayment(s.tid, paid.enrollmentId, 50);

    expect((await balanceOf(s, none.studentId))?.hasMoneyHistory).toBe(false);
    expect((await balanceOf(s, paid.studentId))?.hasMoneyHistory).toBe(true);

    for (const [userId, role] of [[s.owner, 'owner'], [s.admin, 'admin'], [s.staff, 'staff']]) {
      const res = await request(app).get(`/api/v1/students/${paid.studentId}`).set('Authorization', `Bearer ${token(userId, role, s.tid)}`);
      expect(res.status).toBe(200);
      expect(res.body.data.balance).toMatchObject({ hasMoneyHistory: true });
    }
  });

  // ---------------------------------------------------------------------
  // Access control for the credit / balance data (fix/balance-placement)
  // ---------------------------------------------------------------------

  /** Every money field name a response could carry, at any depth. */
  const MONEY_KEYS = new Set([
    'balance', 'paymentSummary', 'hasOutstandingFee', 'outstandingFeeAmount',
    'credit', 'creditBalance', 'owed', 'outstandingBalance', 'totalPaid', 'amountPaid',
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

  /** A school whose instructor user is linked to an instructor, with one assigned dropped student holding credit. */
  async function schoolWithAssignedCredit(label: string) {
    const { s, studentId } = await droppedWithTwoPayments(label);
    await pool.query('UPDATE user_tenant_memberships SET instructor_id = $1 WHERE user_id = $2 AND tenant_id = $3', [
      s.instructor, s.instructorUser, s.tid,
    ]);
    await pool.query('UPDATE enrollments SET assigned_instructor_id = $1 WHERE student_id = $2 AND tenant_id = $3', [
      s.instructor, studentId, s.tid,
    ]);
    return { s, studentId };
  }

  it('Credits to refund access: instructor and viewer 403 on the list and ?studentId=; staff 200 on both; another school\'s studentId is 404, never data', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId } = await schoolWithAssignedCredit('credits-access');
    const other = await droppedWithTwoPayments('credits-access-other');
    const get = (path: string, userId: string, role: string, tid = s.tid) =>
      request(app).get(`/api/v1/payments/credits-to-refund${path}`).set('Authorization', `Bearer ${token(userId, role, tid)}`);

    for (const path of ['', `?studentId=${studentId}`]) {
      const instructorRes = await get(path, s.instructorUser, 'instructor');
      expect(instructorRes.status, `instructor ${path || 'list'}`).toBe(403);
      expect(instructorRes.body.data).toBeUndefined();
      const viewerRes = await get(path, s.viewer, 'viewer');
      expect(viewerRes.status, `viewer ${path || 'list'}`).toBe(403);
      expect(viewerRes.body.data).toBeUndefined();

      const staffRes = await get(path, s.staff, 'staff');
      expect(staffRes.status, `staff ${path || 'list'}`).toBe(200);
      expect(staffRes.body.data.map((r: { studentId: string }) => r.studentId)).toEqual([studentId]);
    }

    // Another school's student, asked for by every money role of this school: 404, no data.
    for (const [userId, role] of [[s.owner, 'owner'], [s.admin, 'admin'], [s.staff, 'staff']]) {
      const res = await get(`?studentId=${other.studentId}`, userId, role);
      expect(res.status, role).toBe(404);
      expect(res.body.data).toBeUndefined();
    }
    // A made-up id is 404 too (same answer, so the two are indistinguishable).
    expect((await get(`?studentId=${crypto.randomUUID()}`, s.owner, 'owner')).status).toBe(404);
    // The list never carries the other school's student.
    const list = await get('', s.owner, 'owner');
    expect(list.body.data.map((r: { studentId: string }) => r.studentId)).not.toContain(other.studentId);
  });

  it('Balance chip data (GET /students/:id, GET /students, GET /students/instructor/:id): staff get it; an instructor never gets any money field; another school\'s id is 404', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s, studentId } = await schoolWithAssignedCredit('chip-access');
    const other = await droppedWithTwoPayments('chip-access-other');
    const as = (userId: string, role: string) => `Bearer ${token(userId, role, s.tid)}`;

    // Staff: the record carries the balance the chip reads.
    const staffRes = await request(app).get(`/api/v1/students/${studentId}`).set('Authorization', as(s.staff, 'staff'));
    expect(staffRes.status).toBe(200);
    expect(staffRes.body.data.balance).toMatchObject({ credit: 200, hasMoneyHistory: true });

    // Instructor assigned to the student: the record opens, with no money anywhere in it.
    const instructorRes = await request(app).get(`/api/v1/students/${studentId}`).set('Authorization', as(s.instructorUser, 'instructor'));
    expect(instructorRes.status).toBe(200);
    // §72: the instructor's whitelisted view - the dropped enrollment shows
    // through its own status, not the office's lifecycle summary.
    expect(instructorRes.body.data.id).toBe(studentId);
    expect(instructorRes.body.data.lifecycleStatus).toBeUndefined();
    expect(moneyKeysIn(instructorRes.body.data).join(', ')).toBe('');

    // Instructor's lists: no money anywhere either.
    const list = await request(app).get('/api/v1/students').set('Authorization', as(s.instructorUser, 'instructor'));
    expect(list.status).toBe(200);
    expect(moneyKeysIn(list.body.data).join(', ')).toBe('');
    const roster = await request(app)
      .get(`/api/v1/students/instructor/${s.instructor}?includeHistory=true`)
      .set('Authorization', as(s.instructorUser, 'instructor'));
    expect(roster.status).toBe(200);
    expect(moneyKeysIn(roster.body.data).join(', ')).toBe('');

    // Another school's student id: 404 for every role, never data.
    for (const [userId, role] of [[s.owner, 'owner'], [s.staff, 'staff'], [s.instructorUser, 'instructor']]) {
      const res = await request(app).get(`/api/v1/students/${other.studentId}`).set('Authorization', as(userId, role));
      expect(res.status, role).toBe(404);
      expect(res.body.data).toBeUndefined();
    }
  });

  it('an instructor membership not linked to an instructor gets no students and no money from GET /students', async () => {
    if (!TEST_DATABASE_URL) return;
    const { s } = await droppedWithTwoPayments('chip-unlinked'); // makeUser leaves instructor_id NULL
    const res = await request(app).get('/api/v1/students').set('Authorization', `Bearer ${token(s.instructorUser, 'instructor', s.tid)}`);
    expect(res.status).toBe(200);
    expect(moneyKeysIn(res.body.data).join(', ')).toBe('');
    expect(res.body.data).toEqual([]);
  });
});
