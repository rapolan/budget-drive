import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof that the lesson list endpoints (getAllLessons,
 * getLessonsByInstructor, getLessonsByStatus, getLessonsByDateRange) join
 * `students` tenant-scoped and return `studentName`, so the instructor's
 * My Schedule page (and the other screens sharing the same lookup
 * pattern) can display a lesson's student name without depending on
 * whether that student is on the instructor's current roster.
 *
 * Gated behind TEST_DATABASE_URL, same convention as
 * lessonServiceLastCompletedNoteRealDb.integration.test.ts.
 *
 * To run locally:
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
 *     npx vitest run src/__tests__/lessonServiceStudentNameRealDb.integration.test.ts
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

describe('real-Postgres: lesson list endpoints include studentName', () => {
  let pool: Pool;
  let lessonService: typeof import('../services/lessonService');

  let tenantAId: string;
  let tenantBId: string;
  let instructorAId: string; // the "covering"/current instructor assigned to the LESSON
  let instructorBId: string; // the student's roster-assigned instructor (different from above)
  let vehicleId: string;
  let studentId: string;
  let enrollmentId: string;
  let otherTenantStudentId: string;
  let otherTenantEnrollmentId: string;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    const dbEnv = parseDbUrl(TEST_DATABASE_URL);
    Object.assign(process.env, dbEnv);

    const { vi } = await import('vitest');
    vi.resetModules();
    lessonService = await import('../services/lessonService');

    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const tenantAResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Student Name Test School A', $1, 'student-name-test-a@example.com', 'active', 'basic')
       RETURNING id`,
      [`student-name-test-a-${Date.now()}`]
    );
    tenantAId = tenantAResult.rows[0].id;

    const tenantBResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Student Name Test School B', $1, 'student-name-test-b@example.com', 'active', 'basic')
       RETURNING id`,
      [`student-name-test-b-${Date.now()}`]
    );
    tenantBId = tenantBResult.rows[0].id;

    const instructorAResult = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status)
       VALUES ($1, 'Covering Instructor', $2, '555-0101', CURRENT_DATE, 'active')
       RETURNING id`,
      [tenantAId, `instructor-a-${Date.now()}@example.com`]
    );
    instructorAId = instructorAResult.rows[0].id;

    const instructorBResult = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status)
       VALUES ($1, 'Roster Instructor', $2, '555-0102', CURRENT_DATE, 'active')
       RETURNING id`,
      [tenantAId, `instructor-b-${Date.now()}@example.com`]
    );
    instructorBId = instructorBResult.rows[0].id;

    const vehicleResult = await pool.query(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, CURRENT_DATE + INTERVAL '1 year', CURRENT_DATE + INTERVAL '1 year', 'active')
       RETURNING id`,
      [tenantAId, `SN${Date.now()}`.slice(0, 20)]
    );
    vehicleId = vehicleResult.rows[0].id;

    const studentResult = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
       VALUES ($1, 'Covering Case Student', 'Covering Case', 'Student', '2008-01-01')
       RETURNING id`,
      [tenantAId]
    );
    studentId = studentResult.rows[0].id;

    // Enrollment's assigned_instructor_id is instructorB (the roster
    // join key studentsApi.getByInstructor filters on) - the lesson
    // itself below is assigned to instructorA, simulating a covering
    // instructor/reassignment where the student is NOT on instructorA's
    // own roster.
    const enrollmentResult = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, assigned_instructor_id)
       VALUES ($1, $2, 'driver_training', 'active', 30, $3)
       RETURNING id`,
      [tenantAId, studentId, instructorBId]
    );
    enrollmentId = enrollmentResult.rows[0].id;

    const otherTenantStudentResult = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
       VALUES ($1, 'Other Tenant Student', 'Other Tenant', 'Student', '2008-01-01')
       RETURNING id`,
      [tenantBId]
    );
    otherTenantStudentId = otherTenantStudentResult.rows[0].id;

    const otherTenantEnrollmentResult = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
       VALUES ($1, $2, 'driver_training', 'active', 30)
       RETURNING id`,
      [tenantBId, otherTenantStudentId]
    );
    otherTenantEnrollmentId = otherTenantEnrollmentResult.rows[0].id;
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM lessons WHERE tenant_id IN ($1, $2)', [tenantAId, tenantBId]);
    await pool.query('DELETE FROM tenants WHERE id IN ($1, $2)', [tenantAId, tenantBId]);
    await pool.end();
  });

  afterEach(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM lessons WHERE tenant_id IN ($1, $2)', [tenantAId, tenantBId]);
  });

  async function makeLesson(opts: {
    tenantId: string;
    enrollmentId: string;
    instructorId: string;
    date: string;
    status?: string;
  }) {
    const result = await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, vehicle_id, date, start_time, end_time, duration, lesson_type, status, cost)
       VALUES ($1, $2, $3, $4, $5, '09:00:00', '10:00:00', 60, 'behind_wheel', $6, 50)
       RETURNING id`,
      [opts.tenantId, opts.enrollmentId, opts.instructorId, vehicleId, opts.date, opts.status ?? 'scheduled']
    );
    return result.rows[0].id as string;
  }

  it('getLessonsByInstructor returns studentName for a lesson whose student is on a DIFFERENT instructor\'s roster (covering/reassigned)', async () => {
    if (!TEST_DATABASE_URL) return;

    await makeLesson({ tenantId: tenantAId, enrollmentId, instructorId: instructorAId, date: '2027-09-01' });

    const lessons = await lessonService.getLessonsByInstructor(tenantAId, instructorAId);

    expect(lessons).toHaveLength(1);
    expect(lessons[0].studentName).toBe('Covering Case Student');
  });

  it('getAllLessons returns studentName', async () => {
    if (!TEST_DATABASE_URL) return;

    await makeLesson({ tenantId: tenantAId, enrollmentId, instructorId: instructorAId, date: '2027-09-02' });

    const result = await lessonService.getAllLessons(tenantAId, 1, 50);

    expect(result.lessons).toHaveLength(1);
    expect(result.lessons[0].studentName).toBe('Covering Case Student');
  });

  it('getLessonsByStatus returns studentName', async () => {
    if (!TEST_DATABASE_URL) return;

    await makeLesson({ tenantId: tenantAId, enrollmentId, instructorId: instructorAId, date: '2027-09-03', status: 'completed' });

    const lessons = await lessonService.getLessonsByStatus(tenantAId, 'completed');

    expect(lessons).toHaveLength(1);
    expect(lessons[0].studentName).toBe('Covering Case Student');
  });

  it('getLessonsByDateRange returns studentName', async () => {
    if (!TEST_DATABASE_URL) return;

    await makeLesson({ tenantId: tenantAId, enrollmentId, instructorId: instructorAId, date: '2027-09-04' });

    const lessons = await lessonService.getLessonsByDateRange(
      tenantAId,
      new Date('2027-09-01'),
      new Date('2027-09-30')
    );

    expect(lessons).toHaveLength(1);
    expect(lessons[0].studentName).toBe('Covering Case Student');
  });

  it('never returns a student name belonging to a different tenant (tenant isolation)', async () => {
    if (!TEST_DATABASE_URL) return;

    await makeLesson({ tenantId: tenantAId, enrollmentId, instructorId: instructorAId, date: '2027-09-05' });
    await makeLesson({ tenantId: tenantBId, enrollmentId: otherTenantEnrollmentId, instructorId: instructorAId, date: '2027-09-05' });

    const tenantALessons = await lessonService.getLessonsByInstructor(tenantAId, instructorAId);

    expect(tenantALessons).toHaveLength(1);
    expect(tenantALessons[0].studentName).toBe('Covering Case Student');
    expect(tenantALessons.some((l) => l.studentName === 'Other Tenant Student')).toBe(false);
  });

  it('never includes any student field beyond the full name (no phone/email/address/balance leak)', async () => {
    if (!TEST_DATABASE_URL) return;

    await makeLesson({ tenantId: tenantAId, enrollmentId, instructorId: instructorAId, date: '2027-09-06' });

    const lessons = await lessonService.getLessonsByInstructor(tenantAId, instructorAId);

    expect(lessons).toHaveLength(1);
    const row = lessons[0] as unknown as Record<string, unknown>;
    expect(row.studentName).toBe('Covering Case Student');
    expect(row).not.toHaveProperty('studentPhone');
    expect(row).not.toHaveProperty('studentEmail');
    expect(row).not.toHaveProperty('studentAddress');
    expect(row).not.toHaveProperty('studentBalance');
    expect(row).not.toHaveProperty('phone');
    expect(row).not.toHaveProperty('email');
    expect(row).not.toHaveProperty('address');
  });
});
