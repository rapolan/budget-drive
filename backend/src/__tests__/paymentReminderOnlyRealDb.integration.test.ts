import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof of payment-reminder-only's core decision: booking a
 * lesson is NEVER blocked by payment, under any of the scenarios the old
 * "require payment before booking" feature used to gate on - no payment,
 * partial payment, full payment, a payment arrangement, and a brand-new
 * enrollment's first-ever lesson. Also proves checkPaymentStatus's own
 * `covered` figure agrees with the real net-paid/cost math, and that
 * tenant_settings.require_payment_before_booking (left in the schema,
 * unused) has no effect either way.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file in this
 * repo.
 *
 * To run locally against a real Postgres instance (must already have all
 * migrations applied - run `npm run migrate` against it first):
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
 *     npx vitest run src/__tests__/paymentReminderOnlyRealDb.integration.test.ts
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

describe('real-Postgres: payment-reminder-only - a booking is never refused for missing payment', () => {
  let pool: Pool;
  let lessonService: typeof import('../services/lessonService');
  let paymentStatusService: typeof import('../services/paymentStatusService');

  let realTenantId: string;
  let otherTenantId: string;
  let instructorId: string;
  let vehicleId: string;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    const dbEnv = parseDbUrl(TEST_DATABASE_URL);
    Object.assign(process.env, dbEnv);

    const { vi } = await import('vitest');
    vi.resetModules();
    lessonService = await import('../services/lessonService');
    paymentStatusService = await import('../services/paymentStatusService');

    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const tenantResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Payment Reminder Only Test School', $1, 'payment-reminder-only-test@example.com', 'active', 'basic')
       RETURNING id`,
      [`payment-reminder-only-test-${Date.now()}`]
    );
    realTenantId = tenantResult.rows[0].id;

    // require_payment_before_booking = true on purpose - proving it has NO
    // effect on booking is part of the point (the column stays in the
    // schema, unused; this is the literal proof it's unused).
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, require_payment_before_booking)
       VALUES ($1, 'Payment Reminder Only Test School', true)`,
      [realTenantId]
    );

    const otherTenantResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Payment Reminder Only Test School 2', $1, 'payment-reminder-only-test-2@example.com', 'active', 'basic')
       RETURNING id`,
      [`payment-reminder-only-test-2-${Date.now()}`]
    );
    otherTenantId = otherTenantResult.rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name)
       VALUES ($1, 'Payment Reminder Only Test School 2')`,
      [otherTenantId]
    );

    const instructorResult = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status)
       VALUES ($1, 'Test Instructor', $2, '555-0100', CURRENT_DATE, 'active')
       RETURNING id`,
      [realTenantId, `payment-reminder-only-instructor-${Date.now()}@example.com`]
    );
    instructorId = instructorResult.rows[0].id;
    for (let day = 0; day <= 6; day++) {
      await pool.query(
        `INSERT INTO instructor_availability (instructor_id, tenant_id, day_of_week, start_time, end_time, is_active, max_students)
         VALUES ($1, $2, $3, '06:00:00', '22:00:00', true, 10)`,
        [instructorId, realTenantId, day]
      );
    }

    const vehicleResult = await pool.query(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, CURRENT_DATE + INTERVAL '1 year', CURRENT_DATE + INTERVAL '1 year', 'active')
       RETURNING id`,
      [realTenantId, `PRO${Date.now()}`.slice(0, 20)]
    );
    vehicleId = vehicleResult.rows[0].id;

    await pool.query(`INSERT INTO scheduling_settings (tenant_id) VALUES ($1)`, [realTenantId]);
    await pool.query(`INSERT INTO scheduling_settings (tenant_id) VALUES ($1)`, [otherTenantId]);
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const tid of [realTenantId, otherTenantId]) {
      if (!tid) continue;
      await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [tid]);
      await pool.query('DELETE FROM payments WHERE tenant_id = $1', [tid]);
      await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [tid]);
      await pool.query('DELETE FROM students WHERE tenant_id = $1', [tid]);
      await pool.query('DELETE FROM tenants WHERE id = $1', [tid]);
    }
    await pool.end();
  });

  afterEach(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [realTenantId]);
    await pool.query('DELETE FROM payments WHERE tenant_id = $1', [realTenantId]);
    await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [realTenantId]);
    await pool.query('DELETE FROM students WHERE tenant_id = $1', [realTenantId]);
  });

  async function makeStudentWithEnrollment(label: string, opts: { arrangementSetAt?: Date } = {}) {
    const studentResult = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
       VALUES ($1, $2, $2, 'Test', '2008-01-01')
       RETURNING id`,
      [realTenantId, label]
    );
    const studentId = studentResult.rows[0].id as string;

    const enrollmentResult = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, payment_arrangement_set_at)
       VALUES ($1, $2, 'driver_training', 'active', 30, $3)
       RETURNING id`,
      [realTenantId, studentId, opts.arrangementSetAt ?? null]
    );
    const enrollmentId = enrollmentResult.rows[0].id as string;

    return { studentId, enrollmentId };
  }

  async function bookLesson(studentId: string, date: string, cost: number) {
    return lessonService.createLesson(realTenantId, {
      studentId,
      instructorId,
      vehicleId,
      date,
      startTime: '09:00',
      endTime: '10:00',
      duration: 60,
      lessonType: 'behind_wheel',
      cost,
    });
  }

  it('a brand-new enrollment\'s very first lesson is booked successfully with ZERO payment on file', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId } = await makeStudentWithEnrollment(`First Lesson No Payment ${Date.now()}`);

    const lesson = await bookLesson(studentId, '2027-08-01', 100);
    expect(lesson.status).toBe('scheduled');
  });

  it('a SECOND lesson is booked successfully even with zero credit (never blocked) - checkPaymentStatus correctly reports it as not covered', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudentWithEnrollment(`Second Lesson No Payment ${Date.now()}`);

    await bookLesson(studentId, '2027-08-02', 100);

    // No payment at all - under the old blocking feature this would 409.
    // Under payment-reminder-only, it must succeed.
    const secondLesson = await bookLesson(studentId, '2027-08-03', 100);
    expect(secondLesson.status).toBe('scheduled');

    // The informational status check correctly reports "not covered" -
    // purely informational, the booking above already succeeded.
    const status = await paymentStatusService.checkPaymentStatus(realTenantId, enrollmentId, 100);
    expect(status.covered).toBe(false);
  });

  it('a partially-paid student books successfully, and checkPaymentStatus reports the correct covered/not-covered split', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudentWithEnrollment(`Partial Payment ${Date.now()}`);

    await bookLesson(studentId, '2027-08-04', 100);
    await pool.query(
      `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
       VALUES ($1, $2, CURRENT_DATE, 100.00, 'cash', 'lesson_payment', 'confirmed')`,
      [realTenantId, enrollmentId]
    );

    // Lesson 1 is now covered ($100 paid for $100 of lessons so far) -
    // booking lesson 2 still succeeds regardless either way.
    const secondLesson = await bookLesson(studentId, '2027-08-05', 100);
    expect(secondLesson.status).toBe('scheduled');

    const status = await paymentStatusService.checkPaymentStatus(realTenantId, enrollmentId, 100);
    // $100 paid, $200 of lessons now on the books (lesson 1 + lesson 2) -
    // credit is 0, NOT covered for a 3rd $100 lesson.
    expect(status.covered).toBe(false);
  });

  it('a fully-paid student books successfully, and checkPaymentStatus reports covered', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudentWithEnrollment(`Fully Paid ${Date.now()}`);

    await bookLesson(studentId, '2027-08-06', 100);
    // $300 paid covers lesson 1 ($100) and lesson 2 ($100) below, with
    // $100 of credit left over for the hypothetical 3rd lesson
    // checkPaymentStatus is asked about.
    await pool.query(
      `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
       VALUES ($1, $2, CURRENT_DATE, 300.00, 'cash', 'lesson_payment', 'confirmed')`,
      [realTenantId, enrollmentId]
    );

    const secondLesson = await bookLesson(studentId, '2027-08-07', 100);
    expect(secondLesson.status).toBe('scheduled');

    const status = await paymentStatusService.checkPaymentStatus(realTenantId, enrollmentId, 100);
    expect(status.covered).toBe(true);
  });

  it('a student on a payment arrangement books successfully with $0 paid, and checkPaymentStatus reports hasPaymentArrangement', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId, enrollmentId } = await makeStudentWithEnrollment(`Arrangement ${Date.now()}`, {
      arrangementSetAt: new Date(),
    });

    const first = await bookLesson(studentId, '2027-08-08', 100);
    expect(first.status).toBe('scheduled');
    const second = await bookLesson(studentId, '2027-08-09', 100);
    expect(second.status).toBe('scheduled');

    const status = await paymentStatusService.checkPaymentStatus(realTenantId, enrollmentId, 100);
    expect(status).toMatchObject({ covered: true, hasPaymentArrangement: true });
  });

  it('reschedule (updateLesson) never touches payment status at all - it succeeds with $0 credit', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId } = await makeStudentWithEnrollment(`Reschedule ${Date.now()}`);

    const lesson = await bookLesson(studentId, '2027-08-10', 100);
    const rescheduled = await lessonService.updateLesson(lesson.id, realTenantId, {
      date: '2027-08-11' as unknown as Date,
      startTime: '11:00',
      endTime: '12:00',
    });
    expect(rescheduled.startTime).toBe('11:00:00');
  });

  it('a no-show lesson rebooked with $0 credit still succeeds (never blocked)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId } = await makeStudentWithEnrollment(`No Show Rebook ${Date.now()}`);

    const first = await bookLesson(studentId, '2027-08-12', 100);
    await lessonService.noShowLesson(first.id, realTenantId);

    const rebooked = await bookLesson(studentId, '2027-08-13', 100);
    expect(rebooked.status).toBe('scheduled');
  });

  it('a cancelled lesson rebooked with $0 credit still succeeds (never blocked)', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId } = await makeStudentWithEnrollment(`Cancelled Rebook ${Date.now()}`);

    const first = await bookLesson(studentId, '2027-08-14', 100);
    await lessonService.cancelLesson(first.id, realTenantId);

    const rebooked = await bookLesson(studentId, '2027-08-15', 100);
    expect(rebooked.status).toBe('scheduled');
  });

  it('tenant_settings.require_payment_before_booking = true has NO effect on booking (left in the schema, unused)', async () => {
    if (!TEST_DATABASE_URL) return;
    const settingRow = await pool.query(
      `SELECT require_payment_before_booking FROM tenant_settings WHERE tenant_id = $1`,
      [realTenantId]
    );
    expect(settingRow.rows[0].require_payment_before_booking).toBe(true);

    const { studentId } = await makeStudentWithEnrollment(`Setting True No Effect ${Date.now()}`);
    const first = await bookLesson(studentId, '2027-08-16', 100);
    const second = await bookLesson(studentId, '2027-08-17', 100);
    expect(first.status).toBe('scheduled');
    expect(second.status).toBe('scheduled');
  });

  it('tenant isolation: checkPaymentStatus never reads another tenant\'s payments/lessons', async () => {
    if (!TEST_DATABASE_URL) return;
    const { studentId: studentA, enrollmentId: enrollmentA } = await makeStudentWithEnrollment(`Tenant A Isolation ${Date.now()}`);

    // Tenant B's own student/enrollment, fully paid.
    const studentBResult = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
       VALUES ($1, $2, $2, 'Test', '2008-01-01')
       RETURNING id`,
      [otherTenantId, `Tenant B Isolation ${Date.now()}`]
    );
    const studentB = studentBResult.rows[0].id as string;
    const enrollmentBResult = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
       VALUES ($1, $2, 'driver_training', 'active', 30)
       RETURNING id`,
      [otherTenantId, studentB]
    );
    const enrollmentB = enrollmentBResult.rows[0].id as string;
    await pool.query(
      `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
       VALUES ($1, $2, CURRENT_DATE, 500.00, 'cash', 'lesson_payment', 'confirmed')`,
      [otherTenantId, enrollmentB]
    );

    // Tenant A's own enrollment has no payments - checkPaymentStatus for
    // tenant A must never see tenant B's $500 payment.
    await bookLesson(studentA, '2027-08-18', 100);
    const statusA = await paymentStatusService.checkPaymentStatus(realTenantId, enrollmentA, 100);
    expect(statusA.covered).toBe(false);

    await pool.query('DELETE FROM payments WHERE enrollment_id = $1', [enrollmentB]);
    await pool.query('DELETE FROM enrollments WHERE id = $1', [enrollmentB]);
    await pool.query('DELETE FROM students WHERE id = $1', [studentB]);
  });
});
