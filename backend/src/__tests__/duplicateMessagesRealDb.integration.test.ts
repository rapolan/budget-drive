import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * Real-Postgres proof that a second one of something there may be only one of
 * is a 409 in words, not "Internal server error" (docs/ARCHITECTURE.md §95).
 */
describe.runIf(TEST_DATABASE_URL)('real-Postgres: a duplicate says what is wrong', () => {
  let pool: Pool;
  let appPool: Pool;
  let school: BookingSchool;
  let services: {
    vehicles: typeof import('../services/vehicleService');
    instructors: typeof import('../services/instructorService');
    links: typeof import('../services/studentGuardianService');
    errorHandler: typeof import('../middleware/errorHandler').errorHandler;
  };

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    services = {
      vehicles: await import('../services/vehicleService'),
      instructors: await import('../services/instructorService'),
      links: await import('../services/studentGuardianService'),
      errorHandler: (await import('../middleware/errorHandler')).errorHandler,
    };
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    school = await createBookingSchool(pool);
  });

  afterAll(async () => {
    await school.remove();
    await pool.end();
    await appPool.end();
  });

  /** What the person gets: the error as the app's own error handler answers it. */
  async function answer(work: Promise<unknown>) {
    const error = await work.then(() => { throw new Error('nothing was refused'); }, (e) => e);
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    services.errorHandler(error, { method: 'POST', path: '/', headers: {} } as never, { status, locals: {} } as never, vi.fn());
    return [(status.mock.calls as unknown[][])[0][0], json.mock.calls[0][0].error];
  }

  it('a license plate, new and edited', async () => {
    const { vehicles } = services;
    const add = (licensePlate: string) => vehicles.createVehicle(school.tenantId, { ownershipType: 'school_owned', licensePlate });
    await add('FAKE1');
    const other = await add('FAKE2');
    const words = [409, 'Another vehicle already has this license plate.'];
    expect(await answer(add('FAKE1'))).toEqual(words);
    expect(await answer(vehicles.updateVehicle(other.id, school.tenantId, { licensePlate: 'FAKE1' } as never))).toEqual(words);
  });

  it("an instructor's email", async () => {
    const add = () => services.instructors.createInstructor(school.tenantId, {
      fullName: 'Fake Teacher', email: 'same.teacher@example.com', phone: '2135550100', hireDate: '2026-01-01',
    } as never);
    await add();
    expect(await answer(add())).toEqual([409, 'Another instructor already has this email.']);
  });

  it('a guardian linked twice, and a second active driver training program', async () => {
    const studentId = await school.student();
    const { rows: [guardian] } = await pool.query(
      `INSERT INTO guardians (tenant_id, first_name, last_name, phone) VALUES ($1, 'Fake', 'Parent', '2135550100') RETURNING id`, [school.tenantId]);
    const link = () => services.links.linkGuardianToStudent(studentId, guardian.id, school.tenantId, { relationship: 'mother' });
    await link();
    expect(await answer(link())).toEqual([409, 'This guardian is already linked to this student.']);
    // Two at the same moment, or a finished program that is opened again: only the index sees those.
    const second = () => pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required) VALUES ($1, $2, 'driver_training', 'active', 6)`,
      [school.tenantId, studentId]);
    expect(await answer(second()))
      .toEqual([409, 'This student already has an active driver training program.']);
  });

  it('any other refusal of the database stays a plain 500', async () => {
    const other = Object.assign(new Error('duplicate key'), { code: '23505', constraint: 'some_other_index' });
    expect(await answer(Promise.reject(other))).toEqual([500, 'Internal server error']);
  });
});
