import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { createBookingSchool, parseDbUrl, type BookingSchool } from './fixtures/bookingSchool';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** Real-Postgres proof that a class is saved with all four days, or not at all (docs/ARCHITECTURE.md §17). */
describe.runIf(TEST_DATABASE_URL)('real-Postgres: a new class', () => {
  let pool: Pool;
  let appPool: Pool;
  let classroom: typeof import('../services/classroomService');
  let school: BookingSchool;

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    classroom = await import('../services/classroomService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    school = await createBookingSchool(pool);
  });

  afterAll(async () => {
    await school.remove();
    await pool.end();
    await appPool.end();
  });

  // The New class window's own payload.
  const days = (third: object) => ([1, 2, 3, 4] as const).map((curriculumDay) => ({
    curriculumDay, sessionDate: `2027-02-0${curriculumDay}`, startTime: '08:00', endTime: '14:00', ...(curriculumDay === 3 && third),
  }));
  const create = (name: string, third: object = {}) =>
    classroom.createCohort(school.tenantId, { name, teacherInstructorId: null, capacity: 20, sessions: days(third) });
  const saved = async (name: string) =>
    (await pool.query('SELECT id FROM de_cohorts WHERE tenant_id = $1 AND name = $2', [school.tenantId, name])).rows.length;

  it('saves the class and its four days', async () => {
    const made = await create('Good');
    expect(made.sessions.map((s) => s.curriculumDay)).toEqual([1, 2, 3, 4]);
    expect(await saved('Good')).toBe(1);
  });

  it('a day the database refuses: no class with only two days stays behind', async () => {
    await expect(create('Bad time', { startTime: '25:99' })).rejects.toThrow();
    expect(await saved('Bad time')).toBe(0);
  });

  it('a date that does not exist: says which day, and saves nothing', async () => {
    await expect(create('Bad date', { sessionDate: '2027-02-30' })).rejects.toMatchObject({
      statusCode: 400, message: 'Day 3 needs a real date (YYYY-MM-DD)',
    });
    expect(await saved('Bad date')).toBe(0);
  });
});
