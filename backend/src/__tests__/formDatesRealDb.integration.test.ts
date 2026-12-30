import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof that no date of the instructor and student forms can give
 * a 500: an emptied one is saved as none, and the hire date, which an instructor
 * always has, asks for one. Bodies are InstructorModal's and StudentModal's own.
 * Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the dates of the instructor and student forms', () => {
  let pool: Pool;
  let appPool: Pool;
  let s: CorrectionSchool;

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    const app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    s = await createCorrectionSchool(pool, app);
  });
  afterAll(async () => {
    await s.removeAll();
    await pool.end();
    await appPool.end();
  });

  /** What InstructorModal sends. */
  const form = (more: object = {}) => ({
    fullName: 'Fay Fake', firstName: 'Fay', middleName: '', lastName: 'Fake', email: `fay-${Math.random()}@example.com`, phone: '555-0100',
    dateOfBirth: '1990-02-03', addressLine1: '', addressLine2: '', city: '', state: '', zipCode: '', instructorLicenseNumber: '', instructorLicenseExpiration: '2028-01-02',
    isDeTeacher: false, deCredentialNumber: '', deCredentialExpiration: '2028-03-04', employmentType: 'w2_employee', hireDate: '2024-05-06', hourlyRate: null, notes: '', ...more,
  });
  const days = async (id: string) =>
    (await pool.query(`SELECT hire_date::text AS hired, date_of_birth::text AS born, instructor_license_expiration::text AS license, de_credential_expiration::text AS credential FROM instructors WHERE id = $1`, [id])).rows[0];
  const FULL = { hired: '2024-05-06', born: '1990-02-03', license: '2028-01-02', credential: '2028-03-04' };
  const made = async () => (await s.send('post', '/instructors', 'owner', form())).body.data.id as string;

  it('an emptied hire date is asked for, and nothing is saved', async () => {
    const id = await made();
    for (const role of ['owner', 'staff'] as const) {
      const res = await s.send('put', `/instructors/${id}`, role, form({ hireDate: '', dateOfBirth: '' }));
      expect([role, res.status, res.body.error]).toEqual([role, 400, 'Enter a hire date.']);
    }
    expect(await days(id)).toEqual(FULL);
  });

  it.each(['2026-02-31', 'soon', '05/06/2024', 20240506])('%s is no hire date, new or changed', async (hireDate) => {
    const id = await made();
    for (const res of [await s.send('put', `/instructors/${id}`, 'owner', form({ hireDate })), await s.send('post', '/instructors', 'owner', form({ hireDate }))]) {
      expect([res.status, res.body.error]).toEqual([400, 'The hire date must be a real date (YYYY-MM-DD).']);
    }
    expect(await days(id)).toEqual(FULL);
  });

  it('null or left out is not given: the hire date stays', async () => {
    const id = await made();
    expect((await s.send('put', `/instructors/${id}`, 'owner', form({ hireDate: null }))).status).toBe(200);
    expect((await s.send('put', `/instructors/${id}`, 'owner', { notes: 'x' })).status).toBe(200);
    expect(await days(id)).toEqual(FULL);
    expect((await s.send('put', `/instructors/${id}`, 'owner', form({ hireDate: '2024-06-07' }))).status).toBe(200);
    expect(await days(id)).toEqual({ ...FULL, hired: '2024-06-07' });
  });

  it('who may is asked first', async () => {
    const id = await made();
    expect((await s.send('put', `/instructors/${id}`, 'viewer', form({ hireDate: '' }))).status).toBe(403);
  });

  it('every other date of an instructor can be emptied, and a new one can start without any', async () => {
    const id = await made();
    expect((await s.send('put', `/instructors/${id}`, 'owner', form({ dateOfBirth: '', instructorLicenseExpiration: '', deCredentialExpiration: '' }))).status).toBe(200);
    expect(await days(id)).toEqual({ hired: '2024-05-06', born: null, license: null, credential: null });
    for (const none of ['', null]) {
      const res = await s.send('post', '/instructors', 'owner', form({ dateOfBirth: none, instructorLicenseExpiration: none, deCredentialExpiration: none, hireDate: none }));
      expect(res.status).toBe(201);
      expect(await days(res.body.data.id)).toMatchObject({ hired: expect.any(String), born: null, license: null, credential: null });
    }
  });

  it('the dates of a student', async () => {
    const id = await s.student();
    for (const none of ['', null]) {
      const res = await s.send('put', `/students/${id}`, 'owner', { dateOfBirth: none, learnerPermitIssueDate: none, learnerPermitExpiration: none });
      expect([none, res.status]).toEqual([none, 200]);
    }
  });
});
