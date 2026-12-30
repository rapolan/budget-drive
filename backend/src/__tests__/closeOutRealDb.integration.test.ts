import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { removePayments } from './fixtures/removePayments';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for "Drop student" (internally still close-out:
 * /close-out routes, student_close_outs; docs/ARCHITECTURE.md §67). Fake
 * school, fake names and emails only.
 *
 * Covers: the full drop in one transaction; future vs past lessons at the
 * school's own midnight; a drop NEVER writes off and NEVER archives (the
 * balance is left as it is and settled later from the Balance box); the
 * standalone write-off (always the full remainder, re-checked under lock);
 * write-off reversal and the database's append-only guards; fee flags only
 * where ticked; notices (instructor yes, student summary only when ticked,
 * never for a duplicate record); reminders and calendar events cancelled;
 * owing students never archived and never on Ready to Archive; the
 * withdrawn worklist rule at 89 vs 90 school-local days; restore keeps
 * every drop row; the §66 delete check treats drops and write-offs as
 * history; every balance screen agrees; role gates and cross-tenant 404s
 * over HTTP.
 *
 * Only the Google Calendar call is replaced (with a spy) - the database is
 * never mocked. Gated behind TEST_DATABASE_URL via an early return per
 * test, same convention as every other *RealDb.integration.test.ts file.
 * Migrations must already be applied (`npm run migrate`). To run:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/closeOutRealDb.integration.test.ts
 */

const calendarSync = vi.fn(async () => {});
vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: (...args: unknown[]) => calendarSync(...(args as [])) };
});

// Only the SMTP library is replaced, so the queued summary can be "sent".
const sendMail = vi.fn(async () => ({ messageId: 'test' }));
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail: (...args: unknown[]) => sendMail(...(args as [])) }) },
}));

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

describe('real-Postgres: Close out student (§67)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let studentService: typeof import('../services/studentService');
  let closeOutService: typeof import('../services/closeOutService');
  let paymentService: typeof import('../services/paymentService');
  let reporting: typeof import('../services/paymentReportingService');

  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];

  // Main school (Los Angeles) and a second school for cross-tenant checks.
  let tenantId: string;
  let otherTenantId: string;
  let instructorId: string;
  let ownerId: string;
  let adminId: string;
  let staffId: string;
  let instructorUserId: string;
  let otherAdminId: string;

  const token = (userId: string, role: string, tid = tenantId) =>
    jwt.sign({ userId, tenantId: tid, email: `${role}-${stamp}@example.com`, role, tv: 0 }, JWT_SECRET, {
      expiresIn: '1h',
    });

  async function makeTenant(label: string, timezone = SCHOOL_TZ): Promise<string> {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier)
         VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Close Out ${label} School`, `close-out-${label}-${stamp}`, `close-out-${label}-${stamp}@example.com`]
      )
    ).rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone, cancellation_fee_window_hours, cancellation_fee_amount, license_number)
       VALUES ($1, $2, $3, 24, 40, 'E0000')`,
      [tid, `Close Out ${label} School`, timezone]
    );
    tenants.push(tid);
    return tid;
  }

  async function makeUser(tid: string, role: string): Promise<string> {
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        `${role}-${crypto.randomUUID()}@close-out.example.com`,
        PASSWORD_HASH,
        `Close Out ${role}`,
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
         VALUES ($1, 'Close Out Instructor', $2, '555-0199', '2026-01-01') RETURNING id`,
        [tid, `instructor-${crypto.randomUUID()}@close-out.example.com`]
      )
    ).rows[0].id;
  }

  /** A student as the app creates one: student + one active BTW enrollment. */
  async function makeStudent(
    tid = tenantId,
    opts: { email?: string | null } = {}
  ): Promise<{ studentId: string; enrollmentId: string }> {
    const student = await studentService.createStudent(tid, {
      fullName: 'Casey Closeout',
      firstName: 'Casey',
      lastName: 'Closeout',
      phone: '555-0100',
      ...(opts.email !== undefined ? { email: opts.email ?? undefined } : { email: `casey-${crypto.randomUUID()}@example.com` }),
    } as Parameters<typeof studentService.createStudent>[1]);
    const enrollment = await pool.query('SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2', [
      student.id,
      tid,
    ]);
    return { studentId: student.id, enrollmentId: enrollment.rows[0].id };
  }

  async function addDeEnrollment(studentId: string, totalCost: number, tid = tenantId): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, status, total_cost, de_delivery_mode, hours_required)
         VALUES ($1, $2, 'driver_education', 'active', $3, 'online', 30) RETURNING id`,
        [tid, studentId, totalCost]
      )
    ).rows[0].id;
  }

  /** A lesson whose start is `offsetMinutes` from now on the school's clock. */
  async function addLessonFromNow(
    enrollmentId: string,
    offsetMinutes: number,
    opts: { status?: string; cost?: number; tid?: string; instructor?: string } = {}
  ): Promise<string> {
    const tid = opts.tid ?? tenantId;
    const tz = (await pool.query('SELECT timezone FROM tenant_settings WHERE tenant_id = $1', [tid])).rows[0].timezone;
    const at = (
      await pool.query(
        `SELECT to_char(t, 'YYYY-MM-DD') AS d, to_char(t, 'HH24:MI:00') AS s, to_char(t + interval '1 hour', 'HH24:MI:00') AS e
         FROM (SELECT (now() AT TIME ZONE $1) + make_interval(mins => $2::int) AS t) x`,
        [tz, offsetMinutes]
      )
    ).rows[0];
    return addLessonOn(enrollmentId, at.d, at.s, { ...opts, end: at.e });
  }

  async function addLessonOn(
    enrollmentId: string,
    date: string,
    start: string,
    opts: { status?: string; cost?: number; tid?: string; instructor?: string; end?: string } = {}
  ): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
         VALUES ($1, $2, $3, 'behind_wheel', $4, $5, $6, 1, $7, $8) RETURNING id`,
        [
          opts.tid ?? tenantId,
          enrollmentId,
          opts.instructor ?? instructorId,
          date,
          start,
          opts.end ?? start,
          opts.cost ?? 100,
          opts.status ?? 'scheduled',
        ]
      )
    ).rows[0].id;
  }

  async function addPayment(enrollmentId: string, amount: number, tid = tenantId): Promise<string> {
    return (
      await pool.query(
        `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
         VALUES ($1, $2, '2026-11-10', $3, 'cash', 'lesson_payment', 'confirmed') RETURNING id`,
        [tid, enrollmentId, amount]
      )
    ).rows[0].id;
  }

  async function preview(studentId: string, tid = tenantId) {
    return closeOutService.getCloseOutPreview(tid, studentId);
  }

  /**
   * Drop exactly as DropStudentDialog does after showing its preview (its
   * payload, field for field: no balance choice - a drop never writes off).
   */
  async function closeOut(
    studentId: string,
    input: Partial<import('../services/closeOutService').CloseOutInput> = {},
    tid = tenantId,
    userId = adminId
  ) {
    const p = await preview(studentId, tid);
    return closeOutService.closeOutStudent(tid, studentId, userId, {
      reasonCode: 'moved_away',
      note: null,
      expectedOutstanding: p.totalOwed,
      expectedCredit: p.totalCredit,
      expectedFutureLessonIds: p.futureLessons.map((l) => l.id),
      lateFeeLessonIds: [],
      notifyStudent: false,
      ...input,
    });
  }

  /** The Balance box's Write off, for whatever the shared balance says is owed now. */
  async function writeOff(
    studentId: string,
    reasonCode = 'goodwill',
    tid = tenantId,
    userId = adminId,
    note: string | null = null
  ) {
    const { loadEnrollmentBalances, totalOutstanding } = await import('../services/balanceService');
    const owed = totalOutstanding((await loadEnrollmentBalances(tid, { studentId })).values());
    return closeOutService.writeOffStudentBalance(tid, studentId, userId, { reasonCode, note, expectedOutstanding: owed });
  }

  async function studentRow(studentId: string) {
    return (await pool.query('SELECT archived_at, archive_hash FROM students WHERE id = $1', [studentId])).rows[0];
  }

  async function lessonStatus(lessonId: string) {
    return (await pool.query('SELECT status, close_out_id, reviewed_by FROM lessons WHERE id = $1', [lessonId])).rows[0];
  }

  async function closeOutRows(studentId: string) {
    return (await pool.query('SELECT * FROM student_close_outs WHERE student_id = $1 ORDER BY created_at', [studentId])).rows;
  }

  async function writeOffRows(enrollmentId: string) {
    return (
      await pool.query('SELECT * FROM balance_write_offs WHERE enrollment_id = $1 ORDER BY created_at, id', [enrollmentId])
    ).rows;
  }

  async function cleanTenant(tid: string) {
    await removePayments(pool, tid);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Append-only tables: the guard triggers are disabled for this one
      // teardown transaction only (same pattern as payment_adjustments in
      // adjustmentServiceRealDb.integration.test.ts).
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
    paymentService = await import('../services/paymentService');
    reporting = await import('../services/paymentReportingService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    tenantId = await makeTenant('main');
    otherTenantId = await makeTenant('other');
    instructorId = await makeInstructor(tenantId);
    ownerId = await makeUser(tenantId, 'owner');
    adminId = await makeUser(tenantId, 'admin');
    staffId = await makeUser(tenantId, 'staff');
    instructorUserId = await makeUser(tenantId, 'instructor');
    otherAdminId = await makeUser(otherTenantId, 'admin');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of tenants) await cleanTenant(tid);
    for (const id of users) await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await pool.end();
  });

  // ---------------------------------------------------------------------
  // The full close-out
  // ---------------------------------------------------------------------

  it('full drop: withdraws every active enrollment, cancels only future lessons, records who/when/why, and does NOT archive even when nothing is owed', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    const deId = await addDeEnrollment(studentId, 150);
    const pastDone = await addLessonFromNow(enrollmentId, -3 * 24 * 60, { status: 'completed' });
    const future1 = await addLessonFromNow(enrollmentId, 3 * 24 * 60);
    const future2 = await addLessonFromNow(enrollmentId, 5 * 24 * 60);
    await addPayment(enrollmentId, 100); // the completed lesson is paid
    await addPayment(deId, 150); // DE paid in full
    calendarSync.mockClear();

    const result = await closeOut(studentId, { reasonCode: 'other', note: 'Family relocating abroad' });

    expect(result).toMatchObject({
      enrollmentsWithdrawn: 2,
      lessonsCancelled: 2,
      pastLessonsKept: 1,
      amountOwed: 0,
      amountCredit: 0,
      feeFlagsCreated: 0,
      studentNotified: false,
    });

    // One drop record holding who, when, why and the snapshot.
    const [record] = await closeOutRows(studentId);
    expect(record).toMatchObject({
      tenant_id: tenantId,
      reason_code: 'other',
      note: 'Family relocating abroad',
      enrollments_withdrawn: 2,
      lessons_cancelled: 2,
      archived: false,
      student_notified: false,
      created_by: adminId,
    });
    expect(Number(record.amount_written_off)).toBe(0);
    expect(record.created_at).toBeInstanceOf(Date);

    // Every enrollment withdrawn with who/when/why, pointing at the record.
    const enrollments = (
      await pool.query('SELECT status, withdrawn_at, withdrawn_by, withdrawn_reason, close_out_id FROM enrollments WHERE student_id = $1', [studentId])
    ).rows;
    expect(enrollments).toHaveLength(2);
    for (const e of enrollments) {
      expect(e).toMatchObject({
        status: 'withdrawn',
        withdrawn_by: adminId,
        withdrawn_reason: 'Dropped: Other - Family relocating abroad',
        close_out_id: record.id,
      });
      expect(e.withdrawn_at).toBeInstanceOf(Date);
    }

    // Future lessons cancelled through the shared cancel write; the past one untouched.
    for (const id of [future1, future2]) {
      expect(await lessonStatus(id)).toEqual({ status: 'cancelled', close_out_id: record.id, reviewed_by: adminId });
    }
    expect(await lessonStatus(pastDone)).toEqual({ status: 'completed', close_out_id: null, reviewed_by: null });

    // NOT archived (that is a separate, explicit step), and the instructors'
    // calendar events cancelled after commit.
    const student = await studentRow(studentId);
    expect(student.archived_at).toBeNull();
    expect(student.archive_hash).toBeNull();
    expect(calendarSync.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual([future1, future2].sort());

    // Dropped + settled: on Ready to Archive at once (no grace days), and
    // the explicit archive seals them.
    const worklist = await studentService.getArchiveReadyWorklist(tenantId);
    expect(worklist.entries.find((e) => e.studentId === studentId)).toBeDefined();
    await studentService.archiveStudent(studentId, tenantId, adminId);
    expect((await studentRow(studentId)).archive_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the withdrawn seal is IDs, dates, amounts and codes only - recomputable from the documented payload, no name/email/note', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 120 });
    await addPayment(enrollmentId, 20);

    // Drop (leaves the $100 owed), write it off from the Balance box, then
    // archive explicitly.
    const result = await closeOut(studentId, { reasonCode: 'dropped_out', note: 'Secret family note' });
    expect(result).toMatchObject({ amountOwed: 100, amountCredit: 0 });
    expect((await writeOff(studentId)).amountWrittenOff).toBe(100);
    await studentService.archiveStudent(studentId, tenantId, adminId);

    const [record] = await closeOutRows(studentId);
    const [woRow] = await writeOffRows(enrollmentId);
    const local = (
      await pool.query(
        `SELECT ((e.withdrawn_at AT TIME ZONE 'UTC') AT TIME ZONE $2)::date::text AS withdrawn_date,
                ((c.created_at AT TIME ZONE 'UTC') AT TIME ZONE $2)::date::text AS closed_date,
                ((s.archived_at AT TIME ZONE 'UTC') AT TIME ZONE $2)::date::text AS archive_date
         FROM enrollments e JOIN students s ON s.id = e.student_id
         JOIN student_close_outs c ON c.id = e.close_out_id
         WHERE e.id = $1`,
        [enrollmentId, SCHOOL_TZ]
      )
    ).rows[0];

    // §124: the lessons in this file last 1 minute (duration 1).
    const expectedPayload = {
      sealVersion: 2,
      studentId,
      enrollments: [
        {
          enrollmentId,
          programType: 'driver_training',
          status: 'withdrawn',
          withdrawnDate: local.withdrawn_date,
          withdrawalReasonCode: 'dropped_out',
          closeOutId: record.id,
          hoursRequired: 6,
          lessonsTaught: [{ date: '2026-10-01', durationMinutes: 1, kind: 'behind_wheel', instructorId }],
          hoursTaught: 0.02,
          hoursElsewhere: 0,
          hoursElsewhereEntries: [],
          hoursTotal: 0.02,
          certificateSerials: [],
          writeOffs: [
            {
              id: woRow.id,
              entryType: 'write_off',
              amount: 100,
              reasonCode: 'goodwill',
              reversesId: null,
              closeOutId: null, // a standalone write-off, not part of the drop
            },
          ],
        },
      ],
      schoolLicenseNumber: 'E0000',
      archiveDate: local.archive_date,
      closeOuts: [
        { id: record.id, reasonCode: 'dropped_out', closedDate: local.closed_date, lessonsCancelled: 0, amountWrittenOff: 0 },
      ],
    };
    const json = JSON.stringify(expectedPayload);
    expect(json).not.toContain('Casey');
    expect(json).not.toContain('Secret family note');
    expect(json).not.toContain('@example.com');
    const { snapshotHash } = await import('../utils/canonicalJson');
    expect((await studentRow(studentId)).archive_hash).toBe(snapshotHash(expectedPayload));
  });

  // ---------------------------------------------------------------------
  // Future vs past around the school's own midnight
  // ---------------------------------------------------------------------

  it.each([
    ['America/Los_Angeles'],
    ['Pacific/Auckland'],
  ])('future vs past is decided by the school clock (%s): started-today and late-yesterday kept, later-today and just-after-midnight cancelled', async (tz) => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant(`midnight-${tz.replace(/\W/g, '').toLowerCase()}`, tz);
    const instructor = await makeInstructor(tid);
    const adminOfTid = await makeUser(tid, 'admin');
    const { studentId, enrollmentId } = await makeStudent(tid);
    const today = (await pool.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`, [tz])).rows[0].d as string;
    const yesterday = (await pool.query(`SELECT ($1::date - 1)::text AS d`, [today])).rows[0].d as string;
    const tomorrow = (await pool.query(`SELECT ($1::date + 1)::text AS d`, [today])).rows[0].d as string;

    const startedMinutesAgo = await addLessonFromNow(enrollmentId, -5, { tid, instructor });
    const lateYesterday = await addLessonOn(enrollmentId, yesterday, '23:59:00', { tid, instructor });
    const inTenMinutes = await addLessonFromNow(enrollmentId, 10, { tid, instructor });
    const justAfterMidnight = await addLessonOn(enrollmentId, tomorrow, '00:00:00', { tid, instructor });

    const p = await preview(studentId, tid);
    expect(p.futureLessons.map((l) => l.id).sort()).toEqual([inTenMinutes, justAfterMidnight].sort());
    // Dates come back as the school's own calendar day, never shifted.
    expect(p.futureLessons.find((l) => l.id === justAfterMidnight)?.date).toBe(tomorrow);

    const result = await closeOut(studentId, {}, tid, adminOfTid);
    expect(result.lessonsCancelled).toBe(2);
    expect((await lessonStatus(inTenMinutes)).status).toBe('cancelled');
    expect((await lessonStatus(justAfterMidnight)).status).toBe('cancelled');
    // Past lessons are never touched, even still marked 'scheduled'.
    expect(await lessonStatus(startedMinutesAgo)).toEqual({ status: 'scheduled', close_out_id: null, reviewed_by: null });
    expect(await lessonStatus(lateYesterday)).toEqual({ status: 'scheduled', close_out_id: null, reviewed_by: null });
  });

  // ---------------------------------------------------------------------
  // The balance is left as it is; settled later from the Balance box
  // ---------------------------------------------------------------------

  it('drop with money owed: leaves it owed, does not archive; the student stays in Who owes you and the totals', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('keep-owed');
    const instructor = await makeInstructor(tid);
    const adminOfTid = await makeUser(tid, 'admin');
    const { studentId, enrollmentId } = await makeStudent(tid);
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 200, tid, instructor });
    await addPayment(enrollmentId, 50, tid);
    const future = await addLessonFromNow(enrollmentId, 3 * 24 * 60, { tid, instructor });

    const result = await closeOut(studentId, {}, tid, adminOfTid);
    expect(result).toMatchObject({ amountOwed: 150, amountCredit: 0, lessonsCancelled: 1 });
    expect((await lessonStatus(future)).status).toBe('cancelled');
    expect((await studentRow(studentId)).archived_at).toBeNull();
    const [record] = await closeOutRows(studentId);
    expect(Number(record.amount_kept_owed)).toBe(150);
    expect(record.archived).toBe(false);
    expect(await writeOffRows(enrollmentId)).toHaveLength(0);

    // Still in the working lists, labelled as dropped and owing.
    const fromList = (await studentService.getAllStudents(tid, 1, 50)).students.find((s) => s.id === studentId);
    expect(fromList?.paymentSummary?.outstandingBalance).toBe(150);
    expect(fromList?.closeOut).toMatchObject({ reasonCode: 'moved_away', amountKeptOwed: 150, archived: false });
    expect(fromList).toMatchObject({
      lifecycleStatus: 'dropped',
      writeOffAvailable: true,
      balance: { owed: 150, credit: 0, unknown: false, hasMoneyHistory: true },
    });
    const owes = await reporting.getWhoOwesYou(tid);
    expect(owes).toHaveLength(1);
    expect(owes[0]).toMatchObject({ studentId, amountOwed: 150, closeOutReasonCode: 'moved_away' });
    const summary = await reporting.getPaymentPeriodSummary(tid, '2026-01-01', '2026-12-31');
    expect(summary.outstanding).toBe(150);
    // The worklist never lists them - only counts them.
    const worklist = await studentService.getArchiveReadyWorklist(tid);
    expect(worklist.entries.find((e) => e.studentId === studentId)).toBeUndefined();
    expect(worklist.waitingOnBalance.count).toBe(1);
    // Archive itself refuses while money is owed.
    await expect(studentService.archiveStudent(studentId, tid, adminOfTid)).rejects.toMatchObject({
      statusCode: 409,
      code: 'STUDENT_STILL_OWES',
    });
  });

  it('a closed-out package student with no completed lesson still appears in Who owes you (aged from the close-out)', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('package-owed');
    const adminOfTid = await makeUser(tid, 'admin');
    const { studentId, enrollmentId } = await makeStudent(tid);
    await pool.query('UPDATE enrollments SET total_cost = 300 WHERE id = $1', [enrollmentId]);
    await addPayment(enrollmentId, 100, tid);

    await closeOut(studentId, {}, tid, adminOfTid);
    const owes = await reporting.getWhoOwesYou(tid);
    expect(owes.map((r) => [r.studentId, r.amountOwed])).toEqual([[studentId, 200]]);
    const today = (await pool.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`, [SCHOOL_TZ])).rows[0].d;
    expect(owes[0].oldestUnpaidLessonDate).toBe(today);
    expect((await reporting.getPaymentPeriodSummary(tid, '2026-01-01', '2026-12-31')).outstanding).toBe(200);
  });

  it('a later payment from a kept-owed student lands on the owing enrollment, and they appear on Ready to Archive ("balance settled")', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('settle-later');
    const instructor = await makeInstructor(tid);
    const adminOfTid = await makeUser(tid, 'admin');
    const { studentId, enrollmentId } = await makeStudent(tid);
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 150, tid, instructor });
    await closeOut(studentId, {}, tid, adminOfTid);
    expect((await studentService.getArchiveReadyWorklist(tid)).entries).toHaveLength(0);

    // Through the normal Record Payment path - no active enrollment left.
    const payment = await paymentService.createPayment(
      tid,
      { studentId, amount: 150, paymentMethod: 'cash' } as Parameters<typeof paymentService.createPayment>[1],
      adminOfTid
    );
    expect(payment.enrollmentId).toBe(enrollmentId);

    const worklist = await studentService.getArchiveReadyWorklist(tid);
    expect(worklist.waitingOnBalance.count).toBe(0);
    expect(worklist.entries).toHaveLength(1);
    expect(worklist.entries[0]).toMatchObject({ studentId, reason: 'closed_out', closeOutReasonCode: 'moved_away' });
    expect(worklist.waitingOnRefund.count).toBe(0);
    expect(await reporting.getWhoOwesYou(tid)).toHaveLength(0);
    // Archiving is still an explicit action, and now succeeds.
    const archived = await studentService.archiveStudent(studentId, tid, adminOfTid);
    expect(archived.archivedAt).toBeTruthy();
  });

  it('write-off after the drop: the full remainder, recomputed in the transaction - payment first means the write-off is only what is left', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 200 });
    await addLessonOn(enrollmentId, '2026-10-08', '09:00:00', { status: 'completed', cost: 100 });
    await addPayment(enrollmentId, 120); // part collected, recorded first

    const dropped = await closeOut(studentId);
    expect(dropped.amountOwed).toBe(180);
    expect(await writeOffRows(enrollmentId)).toHaveLength(0); // the drop itself never writes off
    const result = await writeOff(studentId, 'other', tenantId, adminId, 'Family hardship');
    expect(result.amountWrittenOff).toBe(180);
    expect((await studentRow(studentId)).archived_at).toBeNull(); // nor does the write-off archive
    const rows = await writeOffRows(enrollmentId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entry_type: 'write_off',
      reason_code: 'other',
      note: 'Family hardship',
      created_by: adminId,
      close_out_id: null,
    });
    expect(Number(rows[0].amount)).toBe(180);
    expect(rows[0].ledger_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].ledger_txid).toBeNull();

    // The shared balance now reads "written off", nothing outstanding.
    const balances = await (await import('../services/balanceService')).loadEnrollmentBalances(tenantId, { studentId });
    expect(balances.get(enrollmentId)?.summary).toMatchObject({
      outstandingBalance: 0,
      writtenOff: 180,
      paymentStatus: 'written_off',
      creditBalance: 0,
    });
  });

  it('a drop needs a valid reason ("Other" needs a note) and refuses any write-off request; nothing is written on a bad request', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 100 });

    // The old keep-owed/write-off choice is gone: asking the drop to write
    // off is refused, never silently ignored.
    await expect(closeOut(studentId, { balanceAction: 'write_off' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(closeOut(studentId, { reasonCode: 'not_a_reason' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(closeOut(studentId, { reasonCode: 'other', note: '   ' })).rejects.toMatchObject({ statusCode: 400 });
    expect(await closeOutRows(studentId)).toHaveLength(0);

    // The standalone write-off: a valid reason, and "Other" needs a note.
    await closeOut(studentId);
    await expect(writeOff(studentId, 'not_a_reason')).rejects.toMatchObject({ statusCode: 400 });
    await expect(writeOff(studentId, 'other')).rejects.toMatchObject({ statusCode: 400 });
    expect(await writeOffRows(enrollmentId)).toHaveLength(0);
  });

  it('a balance that changed since the dialog loaded is rejected with "The balance changed - please review again" and nothing is written', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 200 });
    const future = await addLessonFromNow(enrollmentId, 3 * 24 * 60);
    const p = await preview(studentId);
    expect(p.totalOwed).toBe(200);

    await addPayment(enrollmentId, 50); // lands after the preview

    await expect(
      closeOutService.closeOutStudent(tenantId, studentId, adminId, {
        reasonCode: 'moved_away',
        expectedOutstanding: p.totalOwed,
        expectedCredit: p.totalCredit,
        expectedFutureLessonIds: p.futureLessons.map((l) => l.id),
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'BALANCE_CHANGED', message: 'The balance changed - please review again.' });

    expect(await closeOutRows(studentId)).toHaveLength(0);
    expect(await writeOffRows(enrollmentId)).toHaveLength(0);
    expect((await lessonStatus(future)).status).toBe('scheduled');
    expect((await pool.query('SELECT status FROM enrollments WHERE id = $1', [enrollmentId])).rows[0].status).toBe('active');
  });

  it('a payment arriving mid-close-out: the close-out waits for it, then sees it and rejects - all or nothing', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 200 });
    const future = await addLessonFromNow(enrollmentId, 3 * 24 * 60);
    const p = await preview(studentId);

    // A payment is mid-insert (uncommitted) when the confirm arrives.
    const payer = await pool.connect();
    try {
      await payer.query('BEGIN');
      await payer.query(
        `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
         VALUES ($1, $2, '2026-11-10', 75, 'cash', 'lesson_payment', 'confirmed')`,
        [tenantId, enrollmentId]
      );

      let settled = false;
      const attempt = closeOutService
        .closeOutStudent(tenantId, studentId, adminId, {
          reasonCode: 'moved_away',
          expectedOutstanding: p.totalOwed,
          expectedCredit: p.totalCredit,
          expectedFutureLessonIds: p.futureLessons.map((l) => l.id),
        })
        .finally(() => {
          settled = true;
        });
      attempt.catch(() => {}); // asserted below

      // The drop is blocked on the enrollment lock the payment's foreign
      // key holds - it can't record a stale amount meanwhile.
      await new Promise((r) => setTimeout(r, 500));
      expect(settled).toBe(false);

      await payer.query('COMMIT');
      await expect(attempt).rejects.toMatchObject({ statusCode: 409, code: 'BALANCE_CHANGED' });
    } finally {
      payer.release();
    }

    expect(await closeOutRows(studentId)).toHaveLength(0);
    expect(await writeOffRows(enrollmentId)).toHaveLength(0);
    expect((await lessonStatus(future)).status).toBe('scheduled');

    // Reviewing again shows the new remainder, the drop records exactly
    // that, and a later write-off is exactly that.
    const result = await closeOut(studentId);
    expect(result.amountOwed).toBe(125);
    expect((await writeOff(studentId, 'uncollectable')).amountWrittenOff).toBe(125);
  });

  it('a credit that changed since the dialog loaded is rejected too (expectedCredit), and nothing is written', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await pool.query('UPDATE enrollments SET total_cost = 300 WHERE id = $1', [enrollmentId]);
    await addPayment(enrollmentId, 400); // $100 credit
    const p = await preview(studentId);
    expect(p).toMatchObject({ totalOwed: 0, totalCredit: 100 });
    await addPayment(enrollmentId, 50); // now $150 credit

    await expect(closeOut(studentId, { expectedOutstanding: 0, expectedCredit: 100 })).rejects.toMatchObject({
      statusCode: 409,
      code: 'BALANCE_CHANGED',
    });
    expect(await closeOutRows(studentId)).toHaveLength(0);
    expect((await closeOut(studentId)).amountCredit).toBe(150);
  });

  it('a lesson booked since the dialog loaded is rejected (LESSONS_CHANGED) and nothing is written', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    const p = await preview(studentId);
    await addLessonFromNow(enrollmentId, 2 * 24 * 60);
    await expect(
      closeOutService.closeOutStudent(tenantId, studentId, adminId, {
        reasonCode: 'moved_away',
        expectedOutstanding: p.totalOwed,
        expectedCredit: p.totalCredit,
        expectedFutureLessonIds: [],
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'LESSONS_CHANGED' });
    expect(await closeOutRows(studentId)).toHaveLength(0);
  });

  it('a standalone write-off later (not-active student only): full balance, same rules, no archive - then they are Ready to Archive', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('standalone-wo');
    const instructor = await makeInstructor(tid);
    const adminOfTid = await makeUser(tid, 'admin');
    const { studentId, enrollmentId } = await makeStudent(tid);
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 150, tid, instructor });

    // Still active: refused.
    await expect(
      closeOutService.writeOffStudentBalance(tid, studentId, adminOfTid, { reasonCode: 'goodwill', expectedOutstanding: 150 })
    ).rejects.toMatchObject({ statusCode: 409, code: 'CLOSE_OUT_NOT_AVAILABLE' });

    await closeOut(studentId, {}, tid, adminOfTid);
    await expect(
      closeOutService.writeOffStudentBalance(tid, studentId, adminOfTid, { reasonCode: 'goodwill', expectedOutstanding: 100 })
    ).rejects.toMatchObject({ statusCode: 409, code: 'BALANCE_CHANGED' });
    await expect(
      closeOutService.writeOffStudentBalance(tid, studentId, adminOfTid, { reasonCode: 'other', expectedOutstanding: 150 })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(await writeOffRows(enrollmentId)).toHaveLength(0);

    const result = await closeOutService.writeOffStudentBalance(tid, studentId, adminOfTid, {
      reasonCode: 'goodwill',
      expectedOutstanding: 150,
    });
    expect(result.amountWrittenOff).toBe(150);
    expect((await studentRow(studentId)).archived_at).toBeNull();
    const worklist = await studentService.getArchiveReadyWorklist(tid);
    expect(worklist.entries.map((e) => e.studentId)).toEqual([studentId]);
    expect(await reporting.getWhoOwesYou(tid)).toHaveLength(0);
  });

  // ---------------------------------------------------------------------
  // Write-off reversal and the append-only guards
  // ---------------------------------------------------------------------

  it('write-off reversal: a same-amount reversal row makes the money owed again; it can happen once and never be reversed itself', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('reversal');
    const instructor = await makeInstructor(tid);
    const adminOfTid = await makeUser(tid, 'admin');
    const { studentId, enrollmentId } = await makeStudent(tid);
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 150, tid, instructor });
    await closeOut(studentId, {}, tid, adminOfTid); // keep owed
    const { writeOffIds } = await closeOutService.writeOffStudentBalance(tid, studentId, adminOfTid, {
      reasonCode: 'uncollectable',
      expectedOutstanding: 150,
    });
    const [writeOffId] = writeOffIds;

    const reversal = await closeOutService.reverseWriteOff(tid, writeOffId, adminOfTid, { reasonCode: 'family_paid' });
    expect(reversal.amount).toBe(150);

    const rows = await writeOffRows(enrollmentId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: writeOffId, entry_type: 'write_off', reverses_id: null }); // never edited
    expect(rows[1]).toMatchObject({ entry_type: 'reversal', reverses_id: writeOffId, reason_code: 'family_paid', created_by: adminOfTid });
    expect(Number(rows[1].amount)).toBe(150);

    // Owed again everywhere.
    expect((await reporting.getWhoOwesYou(tid)).map((r) => r.amountOwed)).toEqual([150]);
    expect((await studentService.getArchiveReadyWorklist(tid)).waitingOnBalance.count).toBe(1);
    const history = await closeOutService.getWriteOffsForStudent(tid, studentId);
    expect(history.map((h) => [h.entryType, h.reversedById !== null])).toEqual([
      ['write_off', true],
      ['reversal', false],
    ]);

    // Once only; a reversal can't be reversed.
    await expect(
      closeOutService.reverseWriteOff(tid, writeOffId, adminOfTid, { reasonCode: 'written_off_by_mistake' })
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      closeOutService.reverseWriteOff(tid, reversal.reversalId, adminOfTid, { reasonCode: 'written_off_by_mistake' })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(await writeOffRows(enrollmentId)).toHaveLength(2);
  });

  it('the database itself keeps both tables append-only and enforces the reversal rules', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 90 });
    await closeOut(studentId);
    await writeOff(studentId, 'billing_error');
    const [woRow] = await writeOffRows(enrollmentId);
    const [record] = await closeOutRows(studentId);

    await expect(pool.query('UPDATE balance_write_offs SET amount = 1 WHERE id = $1', [woRow.id])).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM balance_write_offs WHERE id = $1', [woRow.id])).rejects.toThrow(/append-only/);
    await expect(pool.query(`UPDATE student_close_outs SET note = 'x' WHERE id = $1`, [record.id])).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM student_close_outs WHERE id = $1', [record.id])).rejects.toThrow(/append-only/);

    const insertReversal = (amount: number, reversesId: string, tid = tenantId) =>
      pool.query(
        `INSERT INTO balance_write_offs (tenant_id, enrollment_id, entry_type, amount, reason_code, reverses_id)
         VALUES ($1, $2, 'reversal', $3, 'family_paid', $4) RETURNING id`,
        [tid, enrollmentId, amount, reversesId]
      );
    await expect(insertReversal(10, woRow.id)).rejects.toThrow(/same amount/);
    await expect(insertReversal(90, woRow.id, otherTenantId)).rejects.toThrow(/same school and enrollment/);
    const ok = await insertReversal(90, woRow.id);
    await expect(insertReversal(90, woRow.id)).rejects.toThrow(/unique|duplicate/i);
    await expect(insertReversal(90, ok.rows[0].id)).rejects.toThrow(/only reverse a write-off/);

    // RESTRICT foreign keys: the student and enrollment can't be deleted underneath.
    await expect(pool.query('DELETE FROM enrollments WHERE id = $1', [enrollmentId])).rejects.toThrow(/foreign key/);
  });

  // ---------------------------------------------------------------------
  // Fee flags, notices, reminders
  // ---------------------------------------------------------------------

  it('no fee flags by default; a ticked late lesson gets exactly one flag with the reason; an unticked one gets none', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    const lateA = await addLessonFromNow(enrollmentId, 120); // 2h away, inside 24h
    const lateB = await addLessonFromNow(enrollmentId, 180);
    const outside = await addLessonFromNow(enrollmentId, 3 * 24 * 60);

    const p = await preview(studentId);
    expect(p.lateWindowHours).toBe(24);
    expect(p.lateFeeAmount).toBe(40);
    expect(Object.fromEntries(p.futureLessons.map((l) => [l.id, l.withinLateWindow]))).toEqual({
      [lateA]: true,
      [lateB]: true,
      [outside]: false,
    });

    // A lesson outside the window can't be flagged.
    await expect(closeOut(studentId, { lateFeeLessonIds: [outside] })).rejects.toMatchObject({ statusCode: 400 });
    expect(await closeOutRows(studentId)).toHaveLength(0);

    const result = await closeOut(studentId, { lateFeeLessonIds: [lateA] });
    expect(result.feeFlagsCreated).toBe(1);
    const flags = (await pool.query('SELECT lesson_id, amount, reason, status FROM fee_flags WHERE student_id = $1', [studentId])).rows;
    expect(flags).toEqual([
      { lesson_id: lateA, amount: '40.00', reason: 'Late cancellation (dropped: Moved away)', status: 'outstanding' },
    ]);
  });

  it('a close-out with nothing ticked creates no fee flags at all, even for lessons inside the window', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonFromNow(enrollmentId, 60);
    await closeOut(studentId);
    expect((await pool.query('SELECT count(*) FROM fee_flags WHERE student_id = $1', [studentId])).rows[0].count).toBe('0');
  });

  it('instructor notices queued per lesson, no per-lesson student emails, pending reminders cancelled, and no student summary unless ticked', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    const f1 = await addLessonFromNow(enrollmentId, 2 * 24 * 60);
    const f2 = await addLessonFromNow(enrollmentId, 4 * 24 * 60);
    await pool.query(
      `INSERT INTO notification_queue (tenant_id, lesson_id, notification_type, recipient_email, recipient_type, scheduled_send_time)
       VALUES ($1, $2, 'reminder_24h', 'casey@example.com', 'student', now() + interval '1 day')`,
      [tenantId, f1]
    );

    await closeOut(studentId);

    const queue = (
      await pool.query(
        `SELECT lesson_id, notification_type, recipient_type, status FROM notification_queue
         WHERE lesson_id = ANY($1::uuid[]) ORDER BY notification_type, lesson_id`,
        [[f1, f2]]
      )
    ).rows;
    expect(queue).toEqual(
      [
        { lesson_id: f1, notification_type: 'cancellation', recipient_type: 'instructor', status: 'pending' },
        { lesson_id: f2, notification_type: 'cancellation', recipient_type: 'instructor', status: 'pending' },
        { lesson_id: f1, notification_type: 'reminder_24h', recipient_type: 'student', status: 'cancelled' },
      ].sort((a, b) => a.notification_type.localeCompare(b.notification_type) || a.lesson_id.localeCompare(b.lesson_id))
    );
    const summaries = await pool.query(`SELECT count(*) FROM notification_queue WHERE notification_type = 'close_out_summary' AND tenant_id = $1 AND lesson_id = ANY($2::uuid[])`, [tenantId, [f1, f2]]);
    expect(summaries.rows[0].count).toBe('0');
  });

  it('"Notify the student" ticked: exactly ONE summary email is queued, linked to the close-out, listing every cancelled lesson', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId, { email: 'casey-notify@example.com' });
    const f1 = await addLessonFromNow(enrollmentId, 2 * 24 * 60);
    const f2 = await addLessonFromNow(enrollmentId, 4 * 24 * 60);

    const result = await closeOut(studentId, { notifyStudent: true });
    expect(result.studentNotified).toBe(true);
    const [record] = await closeOutRows(studentId);
    expect(record.student_notified).toBe(true);

    const rows = (
      await pool.query(
        `SELECT notification_type, recipient_type, recipient_email, close_out_id FROM notification_queue
         WHERE tenant_id = $1 AND recipient_type = 'student' AND lesson_id = ANY($2::uuid[])`,
        [tenantId, [f1, f2]]
      )
    ).rows;
    expect(rows).toEqual([
      { notification_type: 'close_out_summary', recipient_type: 'student', recipient_email: 'casey-notify@example.com', close_out_id: record.id },
    ]);
    // The summary lists the lessons cancelled by this close-out.
    const listed = await pool.query('SELECT id FROM lessons WHERE close_out_id = $1 ORDER BY date, start_time', [record.id]);
    expect(listed.rows.map((r) => r.id).sort()).toEqual([f1, f2].sort());
  });

  it('the queued summary sends as ONE email listing every cancelled lesson on the school calendar, without the reason', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('summary-send');
    const instructor = await makeInstructor(tid);
    const adminOfTid = await makeUser(tid, 'admin');
    const { studentId, enrollmentId } = await makeStudent(tid, { email: 'casey-summary@example.com' });
    await pool.query(`UPDATE students SET full_name = 'Casey <b>Closeout</b>' WHERE id = $1`, [studentId]);
    await addLessonOn(enrollmentId, '2027-03-01', '09:00:00', { tid, instructor });
    await addLessonOn(enrollmentId, '2027-03-08', '14:30:00', { tid, instructor });
    await closeOut(studentId, { notifyStudent: true, reasonCode: 'other', note: 'Unpaid and rude' }, tid, adminOfTid);

    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.stubEnv('SMTP_USER', 'smtp-user@example.com');
    vi.stubEnv('SMTP_PASS', 'smtp-pass');
    sendMail.mockClear();
    try {
      const { NotificationProcessor } = await import('../services/notificationProcessor');
      const result = await new NotificationProcessor().processQueue(tid);
      expect(result).toMatchObject({ failed: 0 });
    } finally {
      vi.unstubAllEnvs();
    }

    const toStudent = sendMail.mock.calls
      .map((c) => (c as unknown[])[0] as { to: string; subject: string; html: string; text: string })
      .filter((m) => m.to === 'casey-summary@example.com');
    expect(toStudent).toHaveLength(1);
    const [mail] = toStudent;
    expect(mail.subject).toBe('Your 2 upcoming driving lessons have been cancelled');
    expect(mail.html).toContain('Monday, March 1, 2027');
    expect(mail.html).toContain('Monday, March 8, 2027');
    expect(mail.html).toContain('2:30 PM');
    expect(mail.html).toContain('Casey &lt;b&gt;Closeout&lt;/b&gt;');
    for (const body of [mail.html, mail.text]) {
      expect(body).not.toContain('Unpaid and rude');
      expect(body).not.toContain('Other');
    }
  });

  it('Duplicate record never emails the student: the preview offers it as before, and the server refuses notifyStudent', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonFromNow(enrollmentId, 2 * 24 * 60);
    await expect(closeOut(studentId, { reasonCode: 'duplicate_record', notifyStudent: true })).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(await closeOutRows(studentId)).toHaveLength(0);

    await closeOut(studentId, { reasonCode: 'duplicate_record' });
    const summaries = await pool.query(
      `SELECT count(*) FROM notification_queue q JOIN student_close_outs c ON c.id = q.close_out_id WHERE c.student_id = $1`,
      [studentId]
    );
    expect(summaries.rows[0].count).toBe('0');
  });

  // ---------------------------------------------------------------------
  // Archive worklist: withdrawn enrollments
  // ---------------------------------------------------------------------

  it('worklist: a plain-withdrawn enrollment clears after 90 school-local days - 89 vs 90 at the midnight edge', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('grace');
    // withdrawn_at is a UTC instant. Student A withdrew at 23:55 school time
    // 90 days ago (07:55 UTC the NEXT day - a UTC-date count says 89);
    // student B at 00:05 school time 89 days ago.
    const withdrawAt = async (studentId: string, daysAgo: number, localTime: string) =>
      pool.query(
        `UPDATE enrollments SET status = 'withdrawn', withdrawn_reason = 'Moved away',
           withdrawn_at = ((((now() AT TIME ZONE $2)::date - $3::int) + $4::time) AT TIME ZONE $2) AT TIME ZONE 'UTC'
         WHERE student_id = $1`,
        [studentId, SCHOOL_TZ, daysAgo, localTime]
      );
    const a = await makeStudent(tid);
    const b = await makeStudent(tid);
    await withdrawAt(a.studentId, 90, '23:55');
    await withdrawAt(b.studentId, 89, '00:05');

    const { entries } = await studentService.getArchiveReadyWorklist(tid);
    expect(entries.map((e) => e.studentId)).toEqual([a.studentId]);
    const expectedDate = (await pool.query(`SELECT ((now() AT TIME ZONE $1)::date - 90)::text AS d`, [SCHOOL_TZ])).rows[0].d;
    expect(entries[0]).toMatchObject({ reason: 'withdrawn', reasonDate: expectedDate, withdrawnReason: 'Moved away' });
  });

  it('worklist: mixed completed + withdrawn needs every enrollment to clear its own rule; one active enrollment blocks', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('mixed');
    const withdrawDaysAgo = (studentId: string, days: number) =>
      pool.query(
        `UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now() - make_interval(days => $2::int)
         WHERE student_id = $1 AND program_type = 'driver_training'`,
        [studentId, days]
      );
    const completeDeLastYear = (enrollmentId: string) =>
      pool.query(
        `UPDATE enrollments SET status = 'completed', completed = true, completed_at = now() - interval '400 days' WHERE id = $1`,
        [enrollmentId]
      );

    // Both cleared: DE completed last year + BTW withdrawn 120 days ago.
    const cleared = await makeStudent(tid);
    await completeDeLastYear(await addDeEnrollment(cleared.studentId, 0, tid));
    await withdrawDaysAgo(cleared.studentId, 120);
    // BTW withdrawn only 10 days ago blocks the DE completion.
    const recent = await makeStudent(tid);
    await completeDeLastYear(await addDeEnrollment(recent.studentId, 0, tid));
    await withdrawDaysAgo(recent.studentId, 10);
    // An active BTW enrollment blocks outright.
    const active = await makeStudent(tid);
    await completeDeLastYear(await addDeEnrollment(active.studentId, 0, tid));

    const { entries } = await studentService.getArchiveReadyWorklist(tid);
    expect(entries.map((e) => e.studentId)).toEqual([cleared.studentId]);
  });

  it('worklist: never lists an owing student, and the waiting count + Who owes you + totals all match', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('owing');
    const instructor = await makeInstructor(tid);
    const adminOfTid = await makeUser(tid, 'admin');
    const owing = await makeStudent(tid);
    await addLessonOn(owing.enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 150, tid, instructor });
    await closeOut(owing.studentId, {}, tid, adminOfTid);
    const settled = await makeStudent(tid);
    await addLessonOn(settled.enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 80, tid, instructor });
    await addPayment(settled.enrollmentId, 80, tid);
    await pool.query(
      `UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now() - interval '200 days' WHERE id = $1`,
      [settled.enrollmentId]
    );
    const stillActive = await makeStudent(tid);
    await addLessonOn(stillActive.enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 60, tid, instructor });

    const worklist = await studentService.getArchiveReadyWorklist(tid);
    expect(worklist.entries.map((e) => e.studentId)).toEqual([settled.studentId]);
    expect(worklist.waitingOnBalance.count).toBe(1);

    const owes = await reporting.getWhoOwesYou(tid);
    const listTotal = owes.reduce((sum, r) => sum + r.amountOwed, 0);
    const summary = await reporting.getPaymentPeriodSummary(tid, '2026-01-01', '2026-12-31');
    const students = (await studentService.getAllStudents(tid, 1, 50)).students;
    const studentsTotal = students.reduce((sum, s) => sum + (s.paymentSummary?.outstandingBalance ?? 0), 0);
    expect(listTotal).toBe(210);
    expect(summary.outstanding).toBe(210);
    expect(studentsTotal).toBe(210);
  });

  // ---------------------------------------------------------------------
  // Restore, delete
  // ---------------------------------------------------------------------

  it('restore from archive works and never removes the drop or write-off rows', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 70 });
    await closeOut(studentId);
    await writeOff(studentId, 'goodwill');
    await studentService.archiveStudent(studentId, tenantId, adminId);
    const sealed = await studentRow(studentId);
    expect(sealed.archived_at).toBeInstanceOf(Date);

    const restored = await studentService.restoreStudent(studentId, tenantId);
    expect(restored.archivedAt).toBeNull();
    const after = await studentRow(studentId);
    expect(after.archive_hash).toBe(sealed.archive_hash); // the seal stays as proof
    expect(await closeOutRows(studentId)).toHaveLength(1);
    expect(await writeOffRows(enrollmentId)).toHaveLength(1);
    expect((await pool.query('SELECT status, close_out_id FROM enrollments WHERE id = $1', [enrollmentId])).rows[0].status).toBe(
      'withdrawn'
    );

    // Back in the lists as dropped, and a write-off can now be reversed.
    const student = await studentService.getStudentById(studentId, tenantId);
    expect(student?.closeOut).toMatchObject({ reasonCode: 'moved_away', amountKeptOwed: 70, archived: false });
    expect(student?.lifecycleStatus).toBe('dropped');
    const [woRow] = await writeOffRows(enrollmentId);
    await closeOutService.reverseWriteOff(tenantId, woRow.id, adminId, { reasonCode: 'family_paid' });
    expect(student && (await studentService.getStudentById(studentId, tenantId))?.paymentSummary?.outstandingBalance).toBe(70);
  });

  it('reversing a write-off of an archived student is refused (restore first)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 70 });
    await closeOut(studentId);
    await writeOff(studentId, 'goodwill');
    await studentService.archiveStudent(studentId, tenantId, adminId);
    const [row] = await writeOffRows(enrollmentId);
    await expect(
      closeOutService.reverseWriteOff(tenantId, row.id, adminId, { reasonCode: 'family_paid' })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await writeOffRows(enrollmentId)).toHaveLength(1);
  });

  it('§66 delete: drops and write-offs are history - a dropped student can never be deleted, and the 409 names them', async () => {
    if (!TEST_DATABASE_URL) return;
    // A brand-new student dropped as a duplicate: no lessons, no payments.
    const dup = await makeStudent();
    await closeOut(dup.studentId, { reasonCode: 'duplicate_record' });
    expect((await studentRow(dup.studentId)).archived_at).toBeNull(); // the drop didn't archive
    await expect(studentService.deleteStudent(dup.studentId, tenantId)).rejects.toMatchObject({
      statusCode: 409,
      meta: expect.objectContaining({
        blockers: expect.arrayContaining([
          { kind: 'withdrawn_enrollments', count: 1 },
          { kind: 'close_outs', count: 1 },
        ]),
        canCloseOut: false,
      }),
    });
    expect(await studentRow(dup.studentId)).toBeDefined();

    // Write-offs are named too.
    const wo = await makeStudent();
    await addLessonOn(wo.enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 50 });
    await closeOut(wo.studentId);
    await writeOff(wo.studentId, 'goodwill');
    await expect(studentService.deleteStudent(wo.studentId, tenantId)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('a written-off balance'),
    });
    expect(await writeOffRows(wo.enrollmentId)).toHaveLength(1);
  });

  it('the §66 blocked-delete 409 offers "Drop instead" for a student with an active enrollment and history', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 50 });
    await expect(studentService.deleteStudent(studentId, tenantId)).rejects.toMatchObject({
      statusCode: 409,
      message: "This student has a lesson, which must be kept, so they can't be deleted.",
      meta: { blockers: [{ kind: 'lessons', count: 1 }], canArchive: false, canCloseOut: true },
    });
  });

  // ---------------------------------------------------------------------
  // One balance everywhere
  // ---------------------------------------------------------------------

  it('every balance screen agrees: student record, Students list, Who owes you, period total, receipt, history, quick amounts, close-out preview', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('agree');
    const instructor = await makeInstructor(tid);
    const { studentId, enrollmentId: btwId } = await makeStudent(tid);
    const deId = await addDeEnrollment(studentId, 150, tid);
    await addLessonOn(btwId, '2026-09-01', '09:00:00', { status: 'completed', cost: 100, tid, instructor });
    await addLessonOn(btwId, '2026-09-08', '09:00:00', { status: 'completed', cost: 100, tid, instructor });
    await addLessonOn(btwId, '2026-09-15', '09:00:00', { status: 'cancelled', cost: 100, tid, instructor });
    await addLessonFromNow(btwId, 7 * 24 * 60, { cost: 100, tid, instructor });
    const p1 = await addPayment(btwId, 120, tid);
    await pool.query(
      `INSERT INTO payment_adjustments (tenant_id, payment_id, adjustment_type, amount, reason_code) VALUES ($1, $2, 'refund', 20, 'overpaid')`,
      [tid, p1]
    );
    await addPayment(deId, 50, tid);
    // A write-off recorded directly (the balance formula must subtract it everywhere).
    await pool.query(
      `INSERT INTO balance_write_offs (tenant_id, enrollment_id, entry_type, amount, reason_code) VALUES ($1, $2, 'write_off', 30, 'goodwill')`,
      [tid, btwId]
    );

    // BTW: cost 300 (2 completed + 1 scheduled), net paid 100, written off 30 -> 170.
    // DE: 150 - 50 -> 100. Student total 270.
    const btwOwed = 170;
    const total = 270;

    const record = await studentService.getStudentById(studentId, tid);
    const btw = record?.enrollments?.find((e) => e.id === btwId);
    expect(btw?.paymentSummary).toMatchObject({ outstandingBalance: btwOwed, writtenOff: 30, totalPaid: 100 });
    expect(record?.paymentSummary?.outstandingBalance).toBe(total);
    const listed = (await studentService.getAllStudents(tid, 1, 50)).students.find((s) => s.id === studentId);
    expect(listed?.paymentSummary?.outstandingBalance).toBe(total);
    const owes = await reporting.getWhoOwesYou(tid);
    // Who owes you lists enrollments with a completed lesson (DE has none) -
    // the BTW row carries exactly the shared figure.
    expect(owes.find((r) => r.enrollmentId === btwId)?.amountOwed).toBe(btwOwed);
    expect((await reporting.getPaymentPeriodSummary(tid, '2026-01-01', '2026-12-31')).outstanding).toBe(total);
    const receipt = await reporting.getPaymentReceiptData(tid, p1);
    expect(receipt?.enrollmentOutstandingBalance).toBe(btwOwed);
    const history = await reporting.getPaymentHistoryRunningBalance(tid, studentId);
    const last = [...history.values()].pop();
    expect(last?.balanceAfter).toBe(total);
    const quick = await paymentService.getPaymentQuickAmounts(tid, studentId);
    expect(quick.remainingCourse).toBe(btwOwed);
    // Close out shows the same formula over the lessons that will remain:
    // the one future $100 lesson it is about to cancel no longer counts.
    expect((await closeOutService.getCloseOutPreview(tid, studentId)).totalOwed).toBe(total - 100);
  });

  it('a drop never leaves owed (or lets a write-off cover) the cost of the future lessons it cancels', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 100 });
    await addLessonFromNow(enrollmentId, 2 * 24 * 60, { cost: 100 });
    await addLessonFromNow(enrollmentId, 4 * 24 * 60, { cost: 100 });
    // Before: the shared balance counts both scheduled lessons (300 owed).
    const before = await studentService.getStudentById(studentId, tenantId);
    expect(before?.paymentSummary?.outstandingBalance).toBe(300);

    const p = await preview(studentId);
    expect(p.totalOwed).toBe(100);
    const result = await closeOut(studentId);
    expect(result).toMatchObject({ amountOwed: 100, lessonsCancelled: 2 });
    expect((await studentService.getStudentById(studentId, tenantId))?.balance).toMatchObject({ owed: 100, credit: 0 });
    expect((await writeOff(studentId, 'uncollectable')).amountWrittenOff).toBe(100);
    expect((await writeOffRows(enrollmentId)).map((r) => Number(r.amount))).toEqual([100]);
  });

  // ---------------------------------------------------------------------
  // HTTP: role gates and cross-tenant 404
  // ---------------------------------------------------------------------

  it('role gates: owner/admin can preview and drop; staff and instructor get 403 and nothing changes', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    const future = await addLessonFromNow(enrollmentId, 3 * 24 * 60);

    for (const [userId, role] of [[staffId, 'staff'], [instructorUserId, 'instructor']]) {
      const auth = `Bearer ${token(userId, role)}`;
      expect((await request(app).get(`/api/v1/students/${studentId}/close-out`).set('Authorization', auth)).status).toBe(403);
      const post = await request(app)
        .post(`/api/v1/students/${studentId}/close-out`)
        .set('Authorization', auth)
        .send(dialogPayload({ expectedFutureLessonIds: [future] }));
      expect(post.status).toBe(403);
      const wo = await request(app)
        .post(`/api/v1/students/${studentId}/write-off`)
        .set('Authorization', auth)
        .send({ reasonCode: 'goodwill', expectedOutstanding: 0 });
      expect(wo.status).toBe(403);
      const rev = await request(app)
        .post(`/api/v1/write-offs/${crypto.randomUUID()}/reverse`)
        .set('Authorization', auth)
        .send({ reasonCode: 'family_paid' });
      expect(rev.status).toBe(403);
    }
    // Staff may read a student's write-offs (same audience as payment history); instructors may not.
    expect(
      (await request(app).get(`/api/v1/students/${studentId}/write-offs`).set('Authorization', `Bearer ${token(staffId, 'staff')}`)).status
    ).toBe(200);
    expect(
      (await request(app).get(`/api/v1/students/${studentId}/write-offs`).set('Authorization', `Bearer ${token(instructorUserId, 'instructor')}`))
        .status
    ).toBe(403);
    expect(await closeOutRows(studentId)).toHaveLength(0);
    expect((await lessonStatus(future)).status).toBe('scheduled');

    const ownerPreview = await request(app)
      .get(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', `Bearer ${token(ownerId, 'owner')}`);
    expect(ownerPreview.status).toBe(200);
    expect(ownerPreview.body.data.futureLessons.map((l: { id: string }) => l.id)).toEqual([future]);

    const res = await request(app)
      .post(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', `Bearer ${token(adminId, 'admin')}`)
      .send(dialogPayload({ reasonCode: 'switched_school', expectedFutureLessonIds: [future] }));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, data: { amountOwed: 0, amountCredit: 0, lessonsCancelled: 1 } });
    expect(res.body.message).toBe('Student dropped. Settle any balance from the Balance box.');
    expect(await closeOutRows(studentId)).toHaveLength(1);
    expect((await studentRow(studentId)).archived_at).toBeNull();
  });

  it('cross-tenant: another school\'s admin gets 404 (never 403) on every close-out route, and nothing changes', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 60 });
    await closeOut(studentId); // leaves $60 owed
    const { writeOffIds } = await closeOutService.writeOffStudentBalance(tenantId, studentId, adminId, {
      reasonCode: 'uncollectable',
      expectedOutstanding: 60,
    });
    const auth = `Bearer ${token(otherAdminId, 'admin', otherTenantId)}`;

    expect((await request(app).get(`/api/v1/students/${studentId}/close-out`).set('Authorization', auth)).status).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/v1/students/${studentId}/close-out`)
          .set('Authorization', auth)
          .send(dialogPayload())
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/v1/students/${studentId}/write-off`)
          .set('Authorization', auth)
          .send({ reasonCode: 'goodwill', expectedOutstanding: 0 })
      ).status
    ).toBe(404);
    expect((await request(app).get(`/api/v1/students/${studentId}/write-offs`).set('Authorization', auth)).status).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/v1/write-offs/${writeOffIds[0]}/reverse`)
          .set('Authorization', auth)
          .send({ reasonCode: 'family_paid' })
      ).status
    ).toBe(404);

    expect(await closeOutRows(studentId)).toHaveLength(1);
    expect(await writeOffRows(enrollmentId)).toHaveLength(1);
  });

  it('HTTP: a bad reason code is a 400 at the route, before the service', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId } = await makeStudent();
    const res = await request(app)
      .post(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', `Bearer ${token(adminId, 'admin')}`)
      .send(dialogPayload({ reasonCode: 'graduated' }));
    expect(res.status).toBe(400);
    expect(await closeOutRows(studentId)).toHaveLength(0);
  });

  // ---------------------------------------------------------------------
  // HTTP with the EXACT payloads the real screens send (nulls included).
  // Copied from DropStudentDialog.tsx, WriteOffDialog.tsx,
  // DeleteStudentDialog.tsx and frontend/src/api/students.ts - a route test
  // with a tidier body than the UI sends is how "Keep owed" once shipped
  // broken (writeOffReasonCode: null was rejected by the optional validator).
  // ---------------------------------------------------------------------

  /** DropStudentDialog's dropMutation body, field for field. */
  function dialogPayload(overrides: Record<string, unknown> = {}) {
    return {
      reasonCode: 'moved_away',
      note: null,
      expectedOutstanding: 0,
      expectedCredit: 0,
      expectedFutureLessonIds: [] as string[],
      lateFeeLessonIds: [] as string[],
      notifyStudent: false,
      ...overrides,
    };
  }

  it('real payload: DropStudentDialog with money owed succeeds, leaves it owed, writes nothing off and does not archive', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 60 });
    const future = await addLessonFromNow(enrollmentId, 3 * 24 * 60);
    const auth = `Bearer ${token(ownerId, 'owner')}`;

    const previewRes = await request(app).get(`/api/v1/students/${studentId}/close-out`).set('Authorization', auth);
    expect(previewRes.status).toBe(200);
    expect(Number(previewRes.body.data.totalOwed)).toBe(60);

    const res = await request(app)
      .post(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', auth)
      .send(dialogPayload({ expectedOutstanding: 60, expectedFutureLessonIds: [future] }));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, data: { amountOwed: 60, amountCredit: 0, lessonsCancelled: 1 } });
    expect(await writeOffRows(enrollmentId)).toHaveLength(0);
    expect((await studentRow(studentId)).archived_at).toBeNull();
  });

  it('real payload: nothing owed, no upcoming lessons (expectedOutstanding 0, empty id lists) succeeds and does NOT archive', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId } = await makeStudent();
    const res = await request(app)
      .post(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', `Bearer ${token(adminId, 'admin')}`)
      .send(dialogPayload({ reasonCode: 'duplicate_record' }));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ lessonsCancelled: 0, amountOwed: 0, amountCredit: 0 });
    expect((await studentRow(studentId)).archived_at).toBeNull();
  });

  it('real payload: a prepaid student dropped before any lesson shows the credit, and expectedCredit is checked', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addPayment(enrollmentId, 200);
    await addLessonFromNow(enrollmentId, 3 * 24 * 60);
    const auth = `Bearer ${token(ownerId, 'owner')}`;
    const previewRes = await request(app).get(`/api/v1/students/${studentId}/close-out`).set('Authorization', auth);
    expect(previewRes.body.data).toMatchObject({ totalOwed: 0, totalCredit: 200, balanceUnknown: false });
    const ids = previewRes.body.data.futureLessons.map((l: { id: string }) => l.id);

    // A stale credit figure (the string Postgres would send is fine too).
    const stale = await request(app)
      .post(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', auth)
      .send(dialogPayload({ expectedCredit: '150.00', expectedFutureLessonIds: ids }));
    expect(stale.status).toBe(409);
    expect(await closeOutRows(studentId)).toHaveLength(0);

    const res = await request(app)
      .post(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', auth)
      .send(dialogPayload({ expectedCredit: 200, expectedFutureLessonIds: ids }));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ amountOwed: 0, amountCredit: 200, lessonsCancelled: 1 });
  });

  it('real payload: an old client still sending balanceAction "write_off" is refused (400) and nothing is written', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 80 });
    const res = await request(app)
      .post(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', `Bearer ${token(ownerId, 'owner')}`)
      .send(dialogPayload({ balanceAction: 'write_off', writeOffReasonCode: 'goodwill', writeOffNote: null, expectedOutstanding: 80 }));
    expect(res.status).toBe(400);
    expect(await closeOutRows(studentId)).toHaveLength(0);
    expect(await writeOffRows(enrollmentId)).toHaveLength(0);
  });

  it('real payload: "Other" with a note, a ticked late fee, notify on', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 80 });
    const soon = await addLessonFromNow(enrollmentId, 6 * 60);
    const res = await request(app)
      .post(`/api/v1/students/${studentId}/close-out`)
      .set('Authorization', `Bearer ${token(ownerId, 'owner')}`)
      .send(
        dialogPayload({
          reasonCode: 'other',
          note: 'Family relocating',
          expectedOutstanding: 80,
          expectedFutureLessonIds: [soon],
          lateFeeLessonIds: [soon],
          notifyStudent: true,
        })
      );
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ amountOwed: 80, feeFlagsCreated: 1, studentNotified: true });
  });

  it('real payload: a non-allowed or empty write-off reason on the Balance box write-off is a 400', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 30 });
    await closeOut(studentId);
    const auth = `Bearer ${token(ownerId, 'owner')}`;
    for (const reasonCode of ['', 'forgiven', 7]) {
      const res = await request(app)
        .post(`/api/v1/students/${studentId}/write-off`)
        .set('Authorization', auth)
        .send({ reasonCode, note: null, expectedOutstanding: 30 });
      expect(res.status).toBe(400);
    }
    expect(await writeOffRows(enrollmentId)).toHaveLength(0);
  });

  it('real payload: WriteOffDialog write-off and reversal (null notes), and the write-offs list', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent();
    await addLessonOn(enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 45 });
    const auth = `Bearer ${token(ownerId, 'owner')}`;
    expect(
      (await request(app).post(`/api/v1/students/${studentId}/close-out`).set('Authorization', auth).send(dialogPayload({ expectedOutstanding: 45 })))
        .status
    ).toBe(200);

    const wo = await request(app)
      .post(`/api/v1/students/${studentId}/write-off`)
      .set('Authorization', auth)
      .send({ reasonCode: 'uncollectable', note: null, expectedOutstanding: 45 });
    expect(wo.status).toBe(200);
    expect(Number(wo.body.data.amountWrittenOff)).toBe(45);

    const list = await request(app).get(`/api/v1/students/${studentId}/write-offs`).set('Authorization', auth);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const rev = await request(app)
      .post(`/api/v1/write-offs/${list.body.data[0].id}/reverse`)
      .set('Authorization', auth)
      .send({ reasonCode: 'family_paid', note: null });
    expect(rev.status).toBe(200);
    expect(await writeOffRows(enrollmentId)).toHaveLength(2);
  });

  it('real payload: DeleteStudentDialog DELETE (no body) - a typo student is deleted, one with history gets the 409 with meta', async () => {
    if (!TEST_DATABASE_URL) return;
    const auth = `Bearer ${token(ownerId, 'owner')}`;
    const typo = await makeStudent();
    const del = await request(app).delete(`/api/v1/students/${typo.studentId}`).set('Authorization', auth);
    expect(del.status).toBe(200);

    const kept = await makeStudent();
    await addLessonOn(kept.enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 45 });
    const blocked = await request(app).delete(`/api/v1/students/${kept.studentId}`).set('Authorization', auth);
    expect(blocked.status).toBe(409);
    expect(blocked.body.meta).toMatchObject({ canCloseOut: true });
  });

  // ---------------------------------------------------------------------
  // closeOutAvailable: the list and the record offer Close out exactly when
  // the server would accept it (same rule, closeOutUnavailableReasonFor).
  // ---------------------------------------------------------------------

  it('closeOutAvailable matches the server rule on the record and the list: active yes; completed, closed out, archived no', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('availability');
    const admin = await makeUser(tid, 'admin');
    const active = await makeStudent(tid);
    const completed = await makeStudent(tid);
    await pool.query(
      `UPDATE enrollments SET status = 'completed', completed = true, completed_at = now() WHERE id = $1`,
      [completed.enrollmentId]
    );
    const closedOut = await makeStudent(tid);
    await closeOut(closedOut.studentId, {}, tid, admin);
    // Withdrawn the old way (plain Withdraw), then closed out: the close-out
    // links no enrollment, yet the student is still "already closed out".
    const legacy = await makeStudent(tid);
    await pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [legacy.enrollmentId]);
    const legacyAvailableBefore = (await studentService.getStudentById(legacy.studentId, tid))?.closeOutAvailable;
    await closeOut(legacy.studentId, {}, tid, admin);

    const expected: Record<string, boolean> = {
      [active.studentId]: true,
      [completed.studentId]: false,
      [closedOut.studentId]: false,
      [legacy.studentId]: false,
    };
    const list = (await studentService.getAllStudents(tid, 1, 50)).students;
    for (const [id, available] of Object.entries(expected)) {
      const record = await studentService.getStudentById(id, tid);
      const serverSays = (await preview(id, tid)).available;
      expect(record?.closeOutAvailable).toBe(available);
      expect(serverSays).toBe(available);
      const row = list.find((s) => s.id === id);
      if (row) expect(row.closeOutAvailable).toBe(available);
    }
    expect(legacyAvailableBefore).toBe(true);
    // The legacy close-out is now shown on the record (it used to be missed).
    expect((await studentService.getStudentById(legacy.studentId, tid))?.closeOut?.reasonCode).toBe('moved_away');
    // The active student is in the (non-archived) list with the flag.
    expect(list.find((s) => s.id === active.studentId)?.closeOutAvailable).toBe(true);
  });

  it('Who owes you rows offer Close out / Write off exactly as the server would accept them, with the student-level total', async () => {
    if (!TEST_DATABASE_URL) return;
    const tid = await makeTenant('owes-menu');
    const admin = await makeUser(tid, 'admin');
    // Still enrolled, owing: Close out yes, Write off no.
    const active = await makeStudent(tid);
    await addLessonOn(active.enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 70, tid, instructor: await makeInstructor(tid) });
    // Closed out with the balance kept owed, on two enrollments: Close out no, Write off yes.
    const kept = await makeStudent(tid);
    const keptInstructor = await makeInstructor(tid);
    await addLessonOn(kept.enrollmentId, '2026-10-01', '09:00:00', { status: 'completed', cost: 50, tid, instructor: keptInstructor });
    const keptDe = await addDeEnrollment(kept.studentId, 30, tid);
    await closeOut(kept.studentId, {}, tid, admin);

    const rows = await reporting.getWhoOwesYou(tid);
    const activeRow = rows.find((r) => r.studentId === active.studentId)!;
    expect(activeRow).toMatchObject({ closeOutAvailable: true, writeOffAvailable: false, studentAmountOwed: 70 });
    const keptRows = rows.filter((r) => r.studentId === kept.studentId);
    expect(keptRows.map((r) => r.enrollmentId).sort()).toEqual([kept.enrollmentId, keptDe].sort());
    for (const r of keptRows) {
      expect(r).toMatchObject({ closeOutAvailable: false, writeOffAvailable: true, studentAmountOwed: 80 });
    }
    // The server agrees: the write-off of the student-level total is accepted.
    const { amountWrittenOff } = await closeOutService.writeOffStudentBalance(tid, kept.studentId, admin, {
      reasonCode: 'goodwill',
      expectedOutstanding: keptRows[0].studentAmountOwed,
    });
    expect(amountWrittenOff).toBe(80);
    expect((await reporting.getWhoOwesYou(tid)).some((r) => r.studentId === kept.studentId)).toBe(false);
  });
});

