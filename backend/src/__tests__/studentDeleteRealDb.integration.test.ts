import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof that deleting a student can never destroy records
 * that must be kept (fix/student-delete-safe, docs/ARCHITECTURE.md §66).
 *
 * Before this fix studentService.deleteStudent ran a bare
 * `DELETE FROM students`, and the foreign keys cascade students ->
 * enrollments -> lessons/payments/fee_flags/de_attendance (and
 * students -> invoices/payment_plans/lesson_invites/follow_ups/...), so a
 * student with lessons and payments vanished together with all of them.
 * Every "records" test below counts rows in every related table before and
 * after, and fails on the old code because those counts drop to zero.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Run against
 * a throwaway local Postgres (UTC) with every migration applied:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<db> \
 *     npx vitest run src/__tests__/studentDeleteRealDb.integration.test.ts
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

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

// Every table that holds a student's records, counted per student.
const RECORD_COUNTS: Record<string, string> = {
  students: 'SELECT count(*) FROM students WHERE id = $1',
  enrollments: 'SELECT count(*) FROM enrollments WHERE student_id = $1',
  lessons: 'SELECT count(*) FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id WHERE e.student_id = $1',
  payments: 'SELECT count(*) FROM payments p JOIN enrollments e ON e.id = p.enrollment_id WHERE e.student_id = $1',
  payment_adjustments: `SELECT count(*) FROM payment_adjustments a JOIN payments p ON p.id = a.payment_id
                        JOIN enrollments e ON e.id = p.enrollment_id WHERE e.student_id = $1`,
  certificates: 'SELECT count(*) FROM certificates c JOIN enrollments e ON e.id = c.enrollment_id WHERE e.student_id = $1',
  de_attendance: 'SELECT count(*) FROM de_attendance a JOIN enrollments e ON e.id = a.enrollment_id WHERE e.student_id = $1',
  de_cohort_enrollments: `SELECT count(*) FROM de_cohort_enrollments ce JOIN enrollments e ON e.id = ce.enrollment_id
                          WHERE e.student_id = $1`,
  fee_flags: 'SELECT count(*) FROM fee_flags WHERE student_id = $1',
  invoices: 'SELECT count(*) FROM invoices WHERE student_id = $1',
  payment_plans: 'SELECT count(*) FROM payment_plans WHERE student_id = $1',
  lesson_invites: 'SELECT count(*) FROM lesson_invites WHERE student_id = $1',
  follow_ups: 'SELECT count(*) FROM follow_ups WHERE student_id = $1',
  leads: 'SELECT count(*) FROM leads WHERE converted_to_student_id = $1',
  student_guardians: 'SELECT count(*) FROM student_guardians WHERE student_id = $1',
};

describe('real-Postgres: student delete never destroys records (fix/student-delete-safe)', () => {
  let pool: Pool;
  let studentService: typeof import('../services/studentService');

  let tenantId: string;
  let otherTenantId: string;
  let instructorId: string;

  async function counts(studentId: string) {
    const out: Record<string, number> = {};
    for (const [table, sql] of Object.entries(RECORD_COUNTS)) {
      out[table] = Number((await pool.query(sql, [studentId])).rows[0].count);
    }
    return out;
  }

  /** A student exactly as the app creates one: student + one empty enrollment. */
  async function makeStudent(tid: string, name = 'Typo Student'): Promise<{ studentId: string; enrollmentId: string }> {
    const student = await studentService.createStudent(tid, {
      fullName: name,
      firstName: name,
      lastName: 'Test',
      phone: '555-0100',
    });
    const enrollment = await pool.query(
      'SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2',
      [student.id, tid]
    );
    expect(enrollment.rows).toHaveLength(1);
    return { studentId: student.id, enrollmentId: enrollment.rows[0].id };
  }

  async function addLesson(enrollmentId: string, status: string, tid = tenantId) {
    const result = await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
       VALUES ($1, $2, $3, 'behind_wheel', '2026-11-10', '10:00', '12:00', 2, 0, $4)
       RETURNING id`,
      [tid, enrollmentId, instructorId, status]
    );
    return result.rows[0].id as string;
  }

  async function addPayment(enrollmentId: string, tid = tenantId) {
    const result = await pool.query(
      `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
       VALUES ($1, $2, '2026-11-10', 100, 'cash', 'lesson_payment', 'confirmed')
       RETURNING id`,
      [tid, enrollmentId]
    );
    return result.rows[0].id as string;
  }

  async function expectBlocked(studentId: string, code: string) {
    const before = await counts(studentId);
    await expect(studentService.deleteStudent(studentId, tenantId)).rejects.toMatchObject({
      statusCode: 409,
      code,
      message: expect.stringMatching(/^This student has .+, which must be kept, so they can't be deleted\.$/),
      meta: expect.objectContaining({ blockers: expect.any(Array) }),
    });
    expect(await counts(studentId)).toEqual(before);
    expect(before.students).toBe(1);
  }

  // payment_adjustments is append-only at the DB level (migration 007's
  // trigger); test teardown disables it for one statement inside one
  // transaction, same pattern as adjustmentServiceRealDb.integration.test.ts.
  async function deleteAdjustments(tid: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('ALTER TABLE payment_adjustments DISABLE TRIGGER ALL');
      await client.query('DELETE FROM payment_adjustments WHERE tenant_id = $1', [tid]);
      await client.query('ALTER TABLE payment_adjustments ENABLE TRIGGER ALL');
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // Certificates are guarded since §73 (migration 015: never deleted) -
  // test teardown only. Triggers off for THIS transaction only
  // (session_replication_role) - no ALTER TABLE, whose exclusive lock on
  // certificates could deadlock with other real-DB files in parallel.
  async function deleteCertificates(tid: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query('DELETE FROM certificates WHERE tenant_id = $1', [tid]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function cleanTenantData(tid: string) {
    await deleteAdjustments(tid);
    await deleteCertificates(tid);
    await pool.query('DELETE FROM leads WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM follow_ups WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM de_cohorts WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM students WHERE tenant_id = $1', [tid]);
    await pool.query('DELETE FROM guardians WHERE tenant_id = $1', [tid]);
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    const { vi } = await import('vitest');
    vi.resetModules();
    studentService = await import('../services/studentService');

    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const stamp = Date.now();
    tenantId = (await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Student Delete Test School', $1, 'student-delete-test@example.com', 'active', 'basic') RETURNING id`,
      [`student-delete-test-${stamp}`]
    )).rows[0].id;
    otherTenantId = (await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Student Delete Other School', $1, 'student-delete-other@example.com', 'active', 'basic') RETURNING id`,
      [`student-delete-other-${stamp}`]
    )).rows[0].id;
    instructorId = (await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date)
       VALUES ($1, 'Delete Test Instructor', 'delete-test-instructor@example.com', '555-0199', '2026-01-01') RETURNING id`,
      [tenantId]
    )).rows[0].id;
  });

  afterEach(async () => {
    if (!TEST_DATABASE_URL) return;
    await cleanTenantData(tenantId);
    await cleanTenantData(otherTenantId);
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of [tenantId, otherTenantId]) {
      if (!tid) continue;
      await cleanTenantData(tid);
      await pool.query('DELETE FROM instructors WHERE tenant_id = $1', [tid]);
      await pool.query('DELETE FROM tenant_settings WHERE tenant_id = $1', [tid]);
      await pool.query('DELETE FROM tenants WHERE id = $1', [tid]);
    }
    await pool.end();
  });

  // ---- deletable ------------------------------------------------------

  it('deletes a brand-new typo student (student + its one empty enrollment)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId } = await makeStudent(tenantId);

    await studentService.deleteStudent(studentId, tenantId);

    const after = await counts(studentId);
    expect(after.students).toBe(0);
    expect(after.enrollments).toBe(0);
  });

  it('sibling sharing a guardian: the student and their link go, the guardian and the sibling stay', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId: typo } = await makeStudent(tenantId, 'Typo Sibling');
    const { studentId: sibling } = await makeStudent(tenantId, 'Real Sibling');
    const guardianId = (await pool.query(
      `INSERT INTO guardians (tenant_id, first_name, last_name, phone) VALUES ($1, 'Shared', 'Parent', '555-0111') RETURNING id`,
      [tenantId]
    )).rows[0].id;
    for (const sid of [typo, sibling]) {
      await pool.query(
        'INSERT INTO student_guardians (tenant_id, student_id, guardian_id) VALUES ($1, $2, $3)',
        [tenantId, sid, guardianId]
      );
    }
    const siblingBefore = await counts(sibling);

    await studentService.deleteStudent(typo, tenantId);

    expect((await counts(typo)).students).toBe(0);
    expect((await counts(typo)).student_guardians).toBe(0);
    expect((await pool.query('SELECT count(*) FROM guardians WHERE id = $1', [guardianId])).rows[0].count).toBe('1');
    expect(await counts(sibling)).toEqual(siblingBefore);
    expect(siblingBefore.student_guardians).toBe(1);
  });

  // ---- blocked: anything under an enrollment ---------------------------

  it.each(['completed', 'scheduled', 'cancelled', 'no_show'])(
    'blocks a student with only a %s lesson - 409, nothing deleted',
    async (status) => {
      if (!TEST_DATABASE_URL) return;
      const { studentId, enrollmentId } = await makeStudent(tenantId);
      await addLesson(enrollmentId, status);
      await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
    }
  );

  it('blocks a student with lessons AND payments - the exact case the old code erased', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    await addLesson(enrollmentId, 'completed');
    await addLesson(enrollmentId, 'scheduled');
    await addPayment(enrollmentId);
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
    const after = await counts(studentId);
    expect(after.lessons).toBe(2);
    expect(after.payments).toBe(1);
  });

  it('blocks a student with only a payment', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    await addPayment(enrollmentId);
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
  });

  it('blocks a student with only a voided payment (payment + void adjustment both kept)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    const paymentId = await addPayment(enrollmentId);
    await pool.query(
      `INSERT INTO payment_adjustments (tenant_id, payment_id, adjustment_type, amount, reason_code)
       VALUES ($1, $2, 'void', 100, 'entered_in_error')`,
      [tenantId, paymentId]
    );
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
    expect((await counts(studentId)).payment_adjustments).toBe(1);
  });

  it('blocks a completed student with a certificate, and says Archive is possible', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    await addLesson(enrollmentId, 'completed');
    await pool.query(
      `UPDATE enrollments SET status = 'completed', completed = true, completed_at = '2026-11-20 18:00' WHERE id = $1`,
      [enrollmentId]
    );
    await pool.query(
      `INSERT INTO certificates (tenant_id, enrollment_id, serial_number, form_type, issue_date, status)
       VALUES ($1, $2, $3, 'DL 400C', '2026-11-21', 'issued')`,
      [tenantId, enrollmentId, `SER-${Date.now()}`]
    );
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CAN_ARCHIVE);
  });

  it('blocks a student with only a void certificate', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    await pool.query(
      `INSERT INTO certificates (tenant_id, enrollment_id, serial_number, form_type, issue_date, status)
       VALUES ($1, $2, $3, 'DL 400C', '2026-11-21', 'void')`,
      [tenantId, enrollmentId, `SER-VOID-${Date.now()}`]
    );
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
  });

  it('blocks a student with DE cohort membership, and with DE attendance', async () => {
    if (!TEST_DATABASE_URL) return;
    const cohortId = (await pool.query(
      `INSERT INTO de_cohorts (tenant_id, name, capacity) VALUES ($1, 'Delete Test Cohort', 20) RETURNING id`,
      [tenantId]
    )).rows[0].id;
    const sessionId = (await pool.query(
      `INSERT INTO de_cohort_sessions (tenant_id, cohort_id, curriculum_day, session_date) VALUES ($1, $2, 1, '2026-11-10') RETURNING id`,
      [tenantId, cohortId]
    )).rows[0].id;

    const member = await makeStudent(tenantId, 'Cohort Member');
    await pool.query(
      'INSERT INTO de_cohort_enrollments (tenant_id, cohort_id, enrollment_id) VALUES ($1, $2, $3)',
      [tenantId, cohortId, member.enrollmentId]
    );
    await expectBlocked(member.studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);

    const attendee = await makeStudent(tenantId, 'Attendee');
    await pool.query(
      'INSERT INTO de_attendance (tenant_id, enrollment_id, session_id) VALUES ($1, $2, $3)',
      [tenantId, attendee.enrollmentId, sessionId]
    );
    await expectBlocked(attendee.studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
  });

  it('blocks a student with a fee flag', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    const lessonId = await addLesson(enrollmentId, 'no_show');
    await pool.query(
      `INSERT INTO fee_flags (tenant_id, student_id, enrollment_id, lesson_id, reason, amount, payee)
       VALUES ($1, $2, $3, $4, 'no_show', 50, 'instructor')`,
      [tenantId, studentId, enrollmentId, lessonId]
    );
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
  });

  // ---- blocked: the enrollment itself is not empty ---------------------

  // §67: a student whose enrollments are all withdrawn, owing nothing, can
  // now be archived (and, never closed out, can still be closed out).
  it('blocks a student whose enrollment is withdrawn, offering Archive and Close out instead', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    await pool.query(
      `UPDATE enrollments SET status = 'withdrawn', withdrawn_at = '2026-11-01', withdrawn_reason = 'Moved' WHERE id = $1`,
      [enrollmentId]
    );
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CAN_ARCHIVE);
    await expect(studentService.deleteStudent(studentId, tenantId)).rejects.toMatchObject({
      message: "This student has a withdrawn enrollment, which must be kept, so they can't be deleted.",
      meta: { blockers: [{ kind: 'withdrawn_enrollments', count: 1 }], canArchive: true, canCloseOut: true },
    });
  });

  it.each([
    ['completed then reopened', `reopened_at = '2026-11-02', completion_hash = 'abc'`],
    ['manual hours recorded', 'manual_completed_hours = 2'],
    ['external DE completed', `external_de_completed = true, external_de_completed_date = '2026-10-01'`],
    ['payment arrangement set', `payment_arrangement_set_at = '2026-11-01', payment_arrangement_note = 'Pays Fridays'`],
    ['inactive status', `status = 'inactive'`],
  ])('blocks a student whose enrollment is %s', async (_label, setClause) => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    await pool.query(`UPDATE enrollments SET ${setClause} WHERE id = $1`, [enrollmentId]);
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
  });

  // ---- blocked: student-level history ----------------------------------

  it.each([
    ['an invoice', `INSERT INTO invoices (tenant_id, student_id, invoice_number, issue_date, due_date, subtotal, total_amount, balance_due)
                    VALUES ($1, $2, 'INV-DEL-1', '2026-11-01', '2026-11-15', 100, 100, 100)`],
    ['a payment plan', `INSERT INTO payment_plans (tenant_id, student_id, total_amount, installment_amount, num_installments, frequency, start_date)
                        VALUES ($1, $2, 300, 100, 3, 'monthly', '2026-11-01')`],
    ['a follow-up', `INSERT INTO follow_ups (tenant_id, student_id, entity_type, scheduled_date) VALUES ($1, $2, 'student', '2026-12-10')`],
    ['a converted lead', `INSERT INTO leads (tenant_id, full_name, phone, converted_to_student_id) VALUES ($1, 'Lead Person', '555-0122', $2)`],
    ['an archive hold', `UPDATE students SET archive_held = true, archive_held_at = now(), archive_hold_reason = 'x' WHERE tenant_id = $1 AND id = $2`],
    ['an archive seal', `UPDATE students SET archive_hash = 'deadbeef' WHERE tenant_id = $1 AND id = $2`],
  ])('blocks a student with %s', async (_label, sql) => {
    if (!TEST_DATABASE_URL) return;
    const { studentId } = await makeStudent(tenantId);
    await pool.query(sql, [tenantId, studentId]);
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
  });

  it('blocks a student with a lesson invite', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);
    const lessonId = await addLesson(enrollmentId, 'scheduled');
    await pool.query(
      `INSERT INTO lesson_invites (tenant_id, student_id, lesson_id, token, expires_at)
       VALUES ($1, $2, $3, $4, '2026-12-31')`,
      [tenantId, studentId, lessonId, `tok-${Date.now()}`]
    );
    await expectBlocked(studentId, studentService.STUDENT_HAS_RECORDS_CANNOT_ARCHIVE);
  });

  // ---- tenant isolation -------------------------------------------------

  it("another school's student is a 404 and nothing of theirs is touched", async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId: emptyOther } = await makeStudent(otherTenantId, 'Other Empty');
    const before = await counts(emptyOther);

    await expect(studentService.deleteStudent(emptyOther, tenantId)).rejects.toMatchObject({ statusCode: 404 });

    expect(await counts(emptyOther)).toEqual(before);
    expect(before.students).toBe(1);
  });

  it('an unknown id is a 404', async () => {
    if (!TEST_DATABASE_URL) return;
    await expect(
      studentService.deleteStudent('00000000-0000-0000-0000-000000000000', tenantId)
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // ---- concurrency --------------------------------------------------------

  it('a payment being recorded at the same moment is seen and blocks the delete (check + delete are one locked transaction)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudent(tenantId);

    // Another session inserts a payment but has not committed yet. Its
    // foreign-key check holds FOR KEY SHARE on the enrollment row.
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query(
        `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
         VALUES ($1, $2, '2026-11-10', 100, 'cash', 'lesson_payment', 'confirmed')`,
        [tenantId, enrollmentId]
      );

      // The delete must wait for that lock rather than check-then-cascade.
      let settled = false;
      const deletion = studentService.deleteStudent(studentId, tenantId).finally(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);

      await other.query('COMMIT');
      await expect(deletion).rejects.toMatchObject({ statusCode: 409 });
    } finally {
      other.release();
    }

    const after = await counts(studentId);
    expect(after.students).toBe(1);
    expect(after.payments).toBe(1);
  });
});
