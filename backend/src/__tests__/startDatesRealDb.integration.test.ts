import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * Real-Postgres proof that a program and an instructor start on the school's
 * day, not the server's (docs/ARCHITECTURE.md § Tenant Timezone Authority):
 * 9:30 PM on the last day of February in Los Angeles is already March in UTC.
 */
describe.runIf(TEST_DATABASE_URL)('real-Postgres: start dates late in the evening', () => {
  let pool: Pool;
  let appPool: Pool;
  let students: typeof import('../services/studentService');
  let enrollments: typeof import('../services/enrollmentService');
  let instructors: typeof import('../services/instructorService');
  let school: BookingSchool;

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    students = await import('../services/studentService');
    enrollments = await import('../services/enrollmentService');
    instructors = await import('../services/instructorService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    school = await createBookingSchool(pool);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-01T05:30:00Z') });
  });

  afterAll(async () => {
    vi.useRealTimers();
    await school.remove();
    await pool.end();
    await appPool.end();
  });

  let n = 0;
  const person = () => ({
    fullName: 'Fake Person', dateOfBirth: '1995-05-05', email: `start-${process.pid}-${Date.now()}-${++n}@example.com`,
    phone: '2135550100', address: '1 Fake St', emergencyContactPhone: '2135550101',
  });
  const started = async (studentId: string) =>
    (await pool.query('SELECT program_type, enrollment_date::text AS day FROM enrollments WHERE student_id = $1 ORDER BY program_type DESC', [studentId]))
      .rows.map((r) => [r.program_type, r.day]);

  it('a new student, and a second program', async () => {
    const student = await students.createStudent(school.tenantId, person() as never);
    expect(await started(student.id)).toEqual([['driver_training', '2027-02-28']]);
    await enrollments.createEnrollment(student.id, school.tenantId, {
      programType: 'driver_education', deDeliveryMode: 'online',
    } as never);
    expect(await started(student.id)).toEqual([['driver_training', '2027-02-28'], ['driver_education', '2027-02-28']]);
  });

  it('a new student who starts with driver education', async () => {
    const student = await students.createStudent(school.tenantId, person() as never, undefined, { programType: 'driver_education', deDeliveryMode: 'online' });
    expect(await started(student.id)).toEqual([['driver_education', '2027-02-28']]);
  });

  it('an instructor saved without a hire date', async () => {
    const made = await instructors.createInstructor(school.tenantId, { fullName: 'Fake Teacher', email: person().email, phone: '2135550102' } as never);
    const { rows } = await pool.query('SELECT hire_date::text AS day FROM instructors WHERE id = $1', [made.id]);
    expect(rows[0].day).toBe('2027-02-28');
  });
});
