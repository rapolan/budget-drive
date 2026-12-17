import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

import { hashPassword, verifyPassword } from '../services/authService';

// fix/backend-bcrypt-6: bcrypt 5 -> 6. Every password hash already stored
// (production's owner, made by `npm run bootstrap:tenant` on bcrypt 5) must
// keep verifying after the upgrade, and new hashes must keep today's cost.
//
// These two hashes were made ONCE with bcrypt 5.1.1 (the version before the
// upgrade) and are committed as fixed strings, so this file keeps proving
// "a bcrypt 5 hash still verifies" whatever version is installed later.
// Neither is a real user's password.
const BCRYPT5_PASSWORD = 'Bcrypt5-Owner-Pass!';
// bcrypt 5 default prefix ($2b$), cost 10 - the form every stored hash has.
const BCRYPT5_HASH_2B = '$2b$10$sVyLGzfvqGbT1VcDPoiULOrlJTh.MsNqemfknfyaSIpTLcwBxl.LG';
// The older $2a$ prefix, cost 10 - in case any hash was made by another tool.
const BCRYPT5_HASH_2A = '$2a$10$RVzO570sQi1PHRq5XwO5x./Kk24bvJhFOd6qZxoYki5x5dfve6XpW';

// authService's SALT_ROUNDS today. A change here is a deliberate decision,
// not a side effect of a library upgrade.
const EXPECTED_COST = 10;

describe('bcrypt upgrade compatibility', () => {
  describe('hashes made by bcrypt 5', () => {
    it.each([
      ['$2b$', BCRYPT5_HASH_2B],
      ['$2a$', BCRYPT5_HASH_2A],
    ])('a %s hash still verifies with the right password', async (_prefix, hash) => {
      expect(await verifyPassword(BCRYPT5_PASSWORD, hash)).toBe(true);
    });

    it.each([
      ['$2b$', BCRYPT5_HASH_2B],
      ['$2a$', BCRYPT5_HASH_2A],
    ])('a %s hash still refuses a wrong password', async (_prefix, hash) => {
      expect(await verifyPassword('Bcrypt5-Owner-Pass?', hash)).toBe(false);
      expect(await verifyPassword('', hash)).toBe(false);
    });
  });

  describe('hashes made by the installed bcrypt', () => {
    it('hashPassword makes a $2b$ hash at cost 10 that verifies, and refuses a wrong password', async () => {
      const hash = await hashPassword('New-Password-After-Upgrade-1');

      expect(hash).toMatch(/^\$2b\$\d{2}\$/);
      expect(hash).toHaveLength(60);
      expect(bcrypt.getRounds(hash)).toBe(EXPECTED_COST);
      expect(await verifyPassword('New-Password-After-Upgrade-1', hash)).toBe(true);
      expect(await verifyPassword('New-Password-After-Upgrade-2', hash)).toBe(false);
    });

    it('the stored bcrypt 5 hashes have that same cost, so old and new hashes cost the same to check', () => {
      expect(bcrypt.getRounds(BCRYPT5_HASH_2B)).toBe(EXPECTED_COST);
      expect(bcrypt.getRounds(BCRYPT5_HASH_2A)).toBe(EXPECTED_COST);
    });
  });

  describe('POST /api/v1/auth/login for an existing user whose hash was made by bcrypt 5', () => {
    beforeEach(() => {
      resetMockQuery();
    });

    const existingOwnerRow = {
      id: 'user-1',
      email: 'owner@example.com',
      password_hash: BCRYPT5_HASH_2B,
      full_name: 'Existing Owner',
      email_verified: true,
      token_version: 0,
    };

    it('logs in with the right password: 200, token and tenant returned', async () => {
      const { default: app } = await import('../app');
      mockQuery
        .mockResolvedValueOnce(queryResult([existingOwnerRow])) // user by email
        .mockResolvedValueOnce(
          queryResult([
            { tenant_id: 'tenant-1', role: 'owner', status: 'active', instructor_id: null, tenant_name: 'Test School' },
          ])
        ) // first active membership
        .mockResolvedValueOnce(queryResult([])); // last_login_at update

      // The real payload: Login.tsx calls login(email.trim(), password) and
      // AuthContext sends authApi.login({ email, password }) - nothing else.
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'owner@example.com', password: BCRYPT5_PASSWORD });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.tenantId).toBe('tenant-1');
      expect(res.body.data.user).toEqual({
        id: 'user-1',
        email: 'owner@example.com',
        fullName: 'Existing Owner',
        role: 'owner',
      });
      expect(typeof res.body.data.token).toBe('string');
      expect(res.body.data.token.split('.')).toHaveLength(3);
      // The hash itself never goes back to the client.
      expect(JSON.stringify(res.body)).not.toContain(BCRYPT5_HASH_2B);
    });

    it('refuses the wrong password with the generic 401 and never looks up a membership', async () => {
      const { default: app } = await import('../app');
      mockQuery.mockResolvedValueOnce(queryResult([existingOwnerRow]));

      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'owner@example.com', password: 'Bcrypt5-Owner-Pass?' });

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });
  });
});
