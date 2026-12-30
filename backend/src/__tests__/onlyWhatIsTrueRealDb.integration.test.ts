import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool } from './fixtures/correctionSchool';

/**
 * docs/ARCHITECTURE.md §23. What tells the app that BSV is off, and a car
 * whose dates aren't known yet. Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.runIf(TEST_DATABASE_URL)('real-Postgres: only what is true', () => {
  let pool: Pool;
  let app: Express;
  let school: CorrectionSchool;
  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!), { JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long' });
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    app = (await import('../app')).default;
    school = await createCorrectionSchool(pool, app);
  });
  afterAll(async () => {
    await school.removeAll();
    await pool.end();
  });

  describe('GET /tenant/settings says whether BSV is on, from the server and not from the school', () => {
    it.each(['owner', 'admin', 'staff', 'viewer', 'instructor'] as const)('%s', async (role) => {
      // The school had switched on everything it could.
      await pool.query('UPDATE tenant_settings SET enable_blockchain = true, enable_blockchain_payments = true WHERE tenant_id = $1', [school.tenantId]);
      const answer = await school.send('get', '/tenant/settings', role);
      expect(answer.status).toBe(200);
      expect(answer.body.data.bsvEnabled).toBe(false);
    });

    it('and a school can\'t send it', async () => {
      await school.send('put', '/tenant/settings', 'owner', { businessName: 'Riverside', bsvEnabled: true });
      expect((await school.send('get', '/tenant/settings', 'owner')).body.data.bsvEnabled).toBe(false);
    });
  });

  // Exactly what VehicleModal sends when a car with nothing filled in is opened and saved.
  const FORM = {
    ownershipType: 'school_owned', ownerInstructorId: null, make: 'Toyota', model: 'Corolla', year: 2026, licensePlate: '', vin: '', color: 'Blue', registrationExpiration: '',
    insuranceProvider: '', insurancePolicyNumber: '', insuranceExpiration: '', currentMileage: 0, notes: '',
  };
  const DATES = ['registrationExpiration', 'insuranceExpiration'] as const;

  describe('PUT /vehicles/:id', () => {
    let id: string;
    const stored = async () =>
      (await pool.query('SELECT registration_expiration::text AS "registrationExpiration", insurance_expiration::text AS "insuranceExpiration", color FROM vehicles WHERE id = $1', [id])).rows[0];
    beforeEach(async () => {
      const made = await school.send('post', '/vehicles', 'staff', { ...FORM, color: '' });
      expect(made.status).toBe(201);
      id = made.body.data.id;
    });

    it('a car without a registration and an insurance date can be edited', async () => {
      const answer = await school.send('put', `/vehicles/${id}`, 'staff', FORM);
      expect(answer.status).toBe(200);
      expect(await stored()).toEqual({ registrationExpiration: null, insuranceExpiration: null, color: 'Blue' });
    });

    it('nor do two cars without a plate stand in each other\'s way', async () => {
      const second = (await school.send('post', '/vehicles', 'staff', FORM)).body.data.id;
      for (const car of [id, second]) expect((await school.send('put', `/vehicles/${car}`, 'staff', FORM)).status).toBe(200);
      expect((await pool.query('SELECT license_plate FROM vehicles WHERE id = ANY($1::uuid[])', [[id, second]])).rows).toEqual([{ license_plate: null }, { license_plate: null }]);
    });

    it.each(DATES)('%s: a date is kept, the other stays empty, and a cleared one is saved as empty', async (date) => {
      const other = DATES.find((d) => d !== date)!;
      expect((await school.send('put', `/vehicles/${id}`, 'staff', { ...FORM, [date]: '2027-05-01' })).status).toBe(200);
      expect(await stored()).toMatchObject({ [date]: '2027-05-01', [other]: null });
      expect((await school.send('put', `/vehicles/${id}`, 'staff', { color: 'Red' })).status).toBe(200);
      expect(await stored()).toMatchObject({ [date]: '2027-05-01', color: 'Red' });
      expect((await school.send('put', `/vehicles/${id}`, 'staff', FORM)).status).toBe(200);
      expect(await stored()).toMatchObject({ [date]: null });
    });
  });
});
