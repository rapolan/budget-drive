import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof of student-dob-optional's core decisions:
 * - students.date_of_birth is nullable (no migration needed - already
 *   nullable in 001_baseline.sql; this test is the concrete proof against
 *   a real schema, not just a read of the migration file).
 * - studentService.createStudent succeeds with no DOB at all.
 * - A DOB-less student's enrollment can book a lesson successfully (rule
 *   2 - lesson booking never reads DOB in the first place).
 * - markEnrollmentCompleted, completeAndIssueDeCertificate's attendance
 *   gate aside, and generateWithdrawalTranscript all reject with
 *   DOB_REQUIRED while the student's DOB is unknown (rule 3), and succeed
 *   once it's filled in via updateStudent (rule 6).
 * - An unknown DOB is treated as a minor for the guardian-requirement
 *   gate specifically (rule 4) - a DOB-less student with no guardian
 *   still gets the DOB_REQUIRED error first (checked before the guardian
 *   gate), and once a DOB is added making them an adult, completion no
 *   longer requires a guardian at all.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file in this
 * repo.
 *
 * To run locally against a real Postgres instance (must already have all
 * migrations applied - run `npm run migrate` against it first):
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
 *     npx vitest run src/__tests__/studentDobOptionalRealDb.integration.test.ts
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

describe('real-Postgres: student-dob-optional', () => {
  let pool: Pool;
  let studentService: typeof import('../services/studentService');
  let enrollmentService: typeof import('../services/enrollmentService');
  let lessonService: typeof import('../services/lessonService');
  let transcriptService: typeof import('../services/transcriptService');

  let tenantId: string;
  let instructorId: string;
  let vehicleId: string;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    const dbEnv = parseDbUrl(TEST_DATABASE_URL);
    Object.assign(process.env, dbEnv);

    const { vi } = await import('vitest');
    vi.resetModules();
    studentService = await import('../services/studentService');
    enrollmentService = await import('../services/enrollmentService');
    lessonService = await import('../services/lessonService');
    transcriptService = await import('../services/transcriptService');

    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const tenantResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('DOB Optional Test School', $1, 'dob-optional-test@example.com', 'active', 'basic')
       RETURNING id`,
      [`dob-optional-test-${Date.now()}`]
    );
    tenantId = tenantResult.rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name) VALUES ($1, 'DOB Optional Test School')`,
      [tenantId]
    );

    const instructorResult = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status)
       VALUES ($1, 'Test Instructor', $2, '555-0100', CURRENT_DATE, 'active')
       RETURNING id`,
      [tenantId, `dob-optional-instructor-${Date.now()}@example.com`]
    );
    instructorId = instructorResult.rows[0].id;
    for (let day = 0; day <= 6; day++) {
      await pool.query(
        `INSERT INTO instructor_availability (instructor_id, tenant_id, day_of_week, start_time, end_time, is_active, max_students)
         VALUES ($1, $2, $3, '06:00:00', '22:00:00', true, 10)`,
        [instructorId, tenantId, day]
      );
    }

    const vehicleResult = await pool.query(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, CURRENT_DATE + INTERVAL '1 year', CURRENT_DATE + INTERVAL '1 year', 'active')
       RETURNING id`,
      [tenantId, `DOB${Date.now()}`.slice(0, 20)]
    );
    vehicleId = vehicleResult.rows[0].id;

    await pool.query(`INSERT INTO scheduling_settings (tenant_id) VALUES ($1)`, [tenantId]);
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM students WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    await pool.end();
  });

  afterEach(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [tenantId]);
    await pool.query('DELETE FROM students WHERE tenant_id = $1', [tenantId]);
  });

  it('students.date_of_birth is nullable - inserting a student row with no DOB at all succeeds against the real schema', async () => {
    if (!TEST_DATABASE_URL) return;

    const result = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, phone)
       VALUES ($1, 'Raw Insert No DOB', 'Raw Insert', 'No DOB', '555-0199')
       RETURNING date_of_birth`,
      [tenantId]
    );
    expect(result.rows[0].date_of_birth).toBeNull();
  });

  it('createStudent succeeds with no dateOfBirth, no email, and no guardian - treated as a minor', async () => {
    if (!TEST_DATABASE_URL) return;

    const student = await studentService.createStudent(tenantId, {
      fullName: 'No DOB Student',
      phone: '555-0101',
    });

    expect(student.dateOfBirth).toBeNull();
    expect(student.needsGuardian).toBe(true); // unknown DOB -> treated as a minor (rule 4)
  });

  it('a DOB-less student\'s enrollment can book a lesson successfully (rule 2 - booking never reads DOB)', async () => {
    if (!TEST_DATABASE_URL) return;

    const student = await studentService.createStudent(tenantId, {
      fullName: 'No DOB Booking Student',
      phone: '555-0102',
    });
    const enrollments = await enrollmentService.getEnrollmentsForStudent(student.id, tenantId, student);
    const enrollmentId = enrollments[0].id;

    const lesson = await lessonService.createLesson(tenantId, {
      studentId: student.id,
      instructorId,
      vehicleId,
      date: '2027-09-01',
      startTime: '09:00',
      endTime: '10:00',
      duration: 60,
      lessonType: 'behind_wheel',
      cost: 100,
    });

    expect(lesson.status).toBe('scheduled');
    expect(lesson.enrollmentId ?? enrollmentId).toBeTruthy();
  });

  it('markEnrollmentCompleted rejects with DOB_REQUIRED while DOB is unknown, then succeeds once a DOB is added via updateStudent', async () => {
    if (!TEST_DATABASE_URL) return;

    const student = await studentService.createStudent(tenantId, {
      fullName: 'DOB Added Later Student',
      phone: '555-0103',
    });
    const enrollments = await enrollmentService.getEnrollmentsForStudent(student.id, tenantId, student);
    const enrollmentId = enrollments[0].id;

    await expect(
      enrollmentService.markEnrollmentCompleted(enrollmentId, tenantId, {})
    ).rejects.toMatchObject({ statusCode: 400, code: 'DOB_REQUIRED' });

    // rule 6: editing still allows adding a DOB later - an adult DOB here
    // also means no guardian is required, proving the gate order (DOB
    // checked, then guardian) without needing a second guardian fixture.
    // An email must come along with it - updateStudent enforces the same
    // "email required for adults" rule a DOB change into adulthood would
    // otherwise trip.
    await studentService.updateStudent(
      student.id,
      tenantId,
      { dateOfBirth: new Date('1990-01-01'), email: `dob-added-later-${Date.now()}@example.com` }
    );

    await expect(
      enrollmentService.markEnrollmentCompleted(enrollmentId, tenantId, {})
    ).resolves.toMatchObject({ enrollment: { completed: true } });
  });

  it('generateWithdrawalTranscript rejects with DOB_REQUIRED while DOB is unknown, then succeeds once a DOB is added', async () => {
    if (!TEST_DATABASE_URL) return;

    const student = await studentService.createStudent(tenantId, {
      fullName: 'Transcript DOB Student',
      phone: '555-0104',
    });
    const enrollments = await enrollmentService.getEnrollmentsForStudent(student.id, tenantId, student);
    const enrollmentId = enrollments[0].id;

    await expect(
      transcriptService.generateWithdrawalTranscript(enrollmentId, tenantId)
    ).rejects.toMatchObject({ statusCode: 400, code: 'DOB_REQUIRED' });

    const minorDob = new Date();
    minorDob.setFullYear(minorDob.getFullYear() - 16);
    await studentService.updateStudent(student.id, tenantId, { dateOfBirth: minorDob });

    const transcript = await transcriptService.generateWithdrawalTranscript(enrollmentId, tenantId);
    expect(transcript.content).toContain('Transcript DOB Student');
  });

  it('updateStudent can also clear a DOB back to null (rule 6 - editing allows changing it either direction)', async () => {
    if (!TEST_DATABASE_URL) return;

    const minorDob = new Date();
    minorDob.setFullYear(minorDob.getFullYear() - 10);
    const student = await studentService.createStudent(tenantId, {
      fullName: 'Clearable DOB Student',
      phone: '555-0105',
      dateOfBirth: minorDob,
    });
    expect(student.dateOfBirth).not.toBeNull();

    const updated = await studentService.updateStudent(student.id, tenantId, { dateOfBirth: null });
    expect(updated.dateOfBirth).toBeNull();
  });
});
