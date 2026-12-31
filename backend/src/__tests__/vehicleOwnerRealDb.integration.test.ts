import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** Real-Postgres proof that a changed owner of a car is saved (docs/ARCHITECTURE.md §118). */
describe.runIf(TEST_DATABASE_URL)('real-Postgres: changing who owns a car', () => {
  let pool: Pool;
  let appPool: Pool;
  let vehicles: typeof import('../services/vehicleService');
  let school: BookingSchool;

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    vehicles = await import('../services/vehicleService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    school = await createBookingSchool(pool);
  });

  afterAll(async () => {
    await school.remove();
    await pool.end();
    await appPool.end();
  });

  // What the Edit vehicle window sends: every box, changed or not.
  const edit = (id: string, change: object) =>
    vehicles.updateVehicle(id, school.tenantId, {
      make: 'Toyota', model: 'Corolla', year: 2024, vin: '', color: '', registrationExpiration: '', insuranceProvider: '',
      insurancePolicyNumber: '', insuranceExpiration: '', currentMileage: 0, notes: '', ...change,
    } as never);
  const owner = async (id: string) => {
    const { rows } = await pool.query('SELECT ownership_type, owner_instructor_id FROM vehicles WHERE id = $1', [id]);
    return [rows[0].ownership_type, rows[0].owner_instructor_id];
  };

  it('from the school to an instructor, to another instructor, and back', async () => {
    const [car, a, b] = [await school.car(), await school.instructor(), await school.instructor()];
    await edit(car, { ownershipType: 'instructor_owned', ownerInstructorId: a });
    expect(await owner(car)).toEqual(['instructor_owned', a]);
    await edit(car, { ownershipType: 'instructor_owned', ownerInstructorId: b });
    expect(await owner(car)).toEqual(['instructor_owned', b]);
    await edit(car, { ownershipType: 'school_owned', ownerInstructorId: null });
    expect(await owner(car)).toEqual(['school_owned', null]);
  });

  it("an instructor's car without an instructor, or with an unknown one: refused, nothing changes", async () => {
    const car = await school.car();
    await expect(edit(car, { ownershipType: 'instructor_owned', ownerInstructorId: null })).rejects.toMatchObject({ statusCode: 400 });
    await expect(edit(car, { ownershipType: 'instructor_owned', ownerInstructorId: '00000000-0000-4000-8000-000000000000' }))
      .rejects.toMatchObject({ statusCode: 404 });
    expect(await owner(car)).toEqual(['school_owned', null]);
  });

  it('a change that does not name the owner leaves it alone', async () => {
    const instructorId = await school.instructor();
    const car = await school.car({ owner: instructorId });
    await vehicles.updateVehicle(car, school.tenantId, { currentMileage: 10 } as never);
    expect(await owner(car)).toEqual(['instructor_owned', instructorId]);
  });
});
