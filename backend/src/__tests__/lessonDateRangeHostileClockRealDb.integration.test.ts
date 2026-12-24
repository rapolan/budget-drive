import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { Request, Response } from 'express';
import { Pool } from 'pg';

/**
 * Real-Postgres proof that GET /lessons/date-range gives back exactly the days
 * asked for, whatever zone the server process runs in (docs/ARCHITECTURE.md
 * §105). A calendar day must never travel through a JS Date: `new
 * Date('2027-03-15')` is UTC midnight, which pg writes in the process's own
 * zone (the day before, west of UTC), and a DATE column read back as a Date
 * serializes as the day before, east of UTC.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const parseDbUrl = (url: string) => {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
};

describe('real-Postgres: /lessons/date-range is exact in any server zone', () => {
  const realTz = process.env.TZ;
  let pool: Pool;
  let controller: typeof import('../controllers/lessonController');
  let tenantId: string;
  let otherTenantId: string;

  /** Seeds one school with a lesson on each date. */
  async function seedSchool(name: string, dates: string[]) {
    const slug = `${name}-${Date.now()}`;
    const one = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rows[0].id as string;
    const tenant = await one(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, 'range@example.com', 'active', 'basic') RETURNING id`,
      [name, slug]
    );
    const instructor = await one(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status) VALUES ($1, 'Range Instructor', $2, '555-0100', '2026-01-01', 'active') RETURNING id`,
      [tenant, `${slug}@example.com`]
    );
    const vehicle = await one(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, '2030-01-01', '2030-01-01', 'active') RETURNING id`,
      [tenant, slug.slice(-20)]
    );
    const student = await one(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth) VALUES ($1, 'Range Student', 'Range', 'Student', '2008-01-01') RETURNING id`,
      [tenant]
    );
    const enrollment = await one(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required) VALUES ($1, $2, 'driver_training', 'active', 30) RETURNING id`,
      [tenant, student]
    );
    for (const date of dates) {
      await pool.query(
        `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, vehicle_id, date, start_time, end_time, duration, lesson_type, status, cost)
         VALUES ($1, $2, $3, $4, $5, '19:00', '21:00', 120, 'behind_wheel', 'scheduled', 50)`,
        [tenant, enrollment, instructor, vehicle, date]
      );
    }
    return tenant;
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    controller = await import('../controllers/lessonController');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    // Around both daylight-saving changes and New Year, each with the day
    // before the week and the day after it.
    tenantId = await seedSchool('date-range-a', [
      '2027-03-07', '2027-03-08', '2027-03-14', '2027-03-15',
      '2027-10-31', '2027-11-01', '2027-11-07', '2027-11-08',
      '2027-12-26', '2027-12-27', '2028-01-01', '2028-01-02', '2028-01-03',
    ]);
    otherTenantId = await seedSchool('date-range-b', ['2027-03-10']);
  });

  afterEach(() => {
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM lessons WHERE tenant_id IN ($1, $2)', [tenantId, otherTenantId]);
    await pool.query('DELETE FROM tenants WHERE id IN ($1, $2)', [tenantId, otherTenantId]);
    await pool.end();
  });

  /** What the browser gets: the days, read the way the frontend reads them. */
  async function ask(query: Record<string, string>) {
    let status = 200;
    const sent = await new Promise<any>((resolve, reject) => {
      const res = {
        status: (code: number) => ((status = code), res),
        json: (body: unknown) => resolve(JSON.parse(JSON.stringify(body))),
      };
      (controller.getLessonsByDateRange as any)({ query, tenantId } as unknown as Request, res as unknown as Response, reject);
    });
    return { status, days: sent.data?.map((l: { date: string }) => l.date.slice(0, 10)), body: sent };
  }

  describe.each(['UTC', 'America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'])('server in %s', (zone) => {
    it.each([
      ['spring forward', '2027-03-08', '2027-03-14', ['2027-03-08', '2027-03-14']],
      ['fall back', '2027-11-01', '2027-11-07', ['2027-11-01', '2027-11-07']],
      ['New Year', '2027-12-27', '2028-01-02', ['2027-12-27', '2028-01-01', '2028-01-02']],
      ['a single day', '2027-03-15', '2027-03-15', ['2027-03-15']],
    ])('%s: the first and last day are exact', async (_name, startDate, endDate, expected) => {
      if (!TEST_DATABASE_URL) return;
      process.env.TZ = zone;
      expect((await ask({ startDate, endDate })).days).toEqual(expected);
    });
  });

  it("never returns another school's lessons, and still names the student", async () => {
    if (!TEST_DATABASE_URL) return;
    const { days, body } = await ask({ startDate: '2027-03-08', endDate: '2027-03-14' });
    expect(days).not.toContain('2027-03-10');
    expect(body.data[0]).toMatchObject({ studentName: 'Range Student', startTime: '19:00:00', tenantId });
  });

  it('refuses something that is not a date with a 400', async () => {
    if (!TEST_DATABASE_URL) return;
    expect((await ask({ startDate: 'soon', endDate: '2027-03-14' })).status).toBe(400);
    expect((await ask({ startDate: '2027-02-31', endDate: '2027-03-14' })).status).toBe(400);
  });
});
