import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for user-profile-names: PATCH /auth/me changes only
 * the caller's own name/phone, stays inside the token's tenant, and the
 * invite flow now saves the invitee's name (with the old-link fallback).
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Migrations
 * must already be applied (`npm run migrate`). To run:
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
 *     npx vitest run src/__tests__/userProfileRealDb.integration.test.ts
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const FAKE_HASH = '$2b$10$' + 'x'.repeat(53);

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

describe('real-Postgres: self-service profile and invite names', () => {
  let pool: Pool;
  let app: import('express').Express;
  let userService: typeof import('../services/userService');

  const stamp = Date.now();
  let tenantA: string;
  let tenantB: string;
  const ids: Record<string, string> = {};
  const emails: string[] = [];

  const tokenFor = (userId: string, tenantId: string, role = 'instructor') =>
    jwt.sign({ userId, tenantId, email: `${userId}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });

  async function makeUser(key: string, tenantId: string, fullName: string | null, role = 'staff', phone: string | null = null) {
    const email = `profile-${key}-${stamp}@example.com`;
    emails.push(email);
    const user = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, phone) VALUES ($1, $2, $3, $4) RETURNING id`,
      [email, FAKE_HASH, fullName, phone]
    );
    ids[key] = user.rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`,
      [ids[key], tenantId, role]
    );
    return { id: ids[key] as string, email };
  }

  const userRow = async (id: string) =>
    (await pool.query('SELECT email, full_name, phone FROM users WHERE id = $1', [id])).rows[0];
  const membershipRole = async (id: string, tenantId: string) =>
    (await pool.query('SELECT role, status FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [id, tenantId]))
      .rows[0];

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    userService = await import('../services/userService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const a = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Profile Test School A', $1, 'profile-a@example.com', 'active', 'basic') RETURNING id`,
      [`profile-a-${stamp}`]
    );
    const b = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Profile Test School B', $1, 'profile-b@example.com', 'active', 'basic') RETURNING id`,
      [`profile-b-${stamp}`]
    );
    tenantA = a.rows[0].id;
    tenantB = b.rows[0].id;

    await makeUser('alice', tenantA, null, 'instructor', '555-0100'); // no name yet
    await makeUser('bob', tenantA, 'Bob Original', 'admin');
    await makeUser('carol', tenantB, 'Carol Original', 'owner');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = ANY($1)', [[tenantA, tenantB]]);
    await pool.query('DELETE FROM users WHERE email = ANY($1)', [emails]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1)', [[tenantA, tenantB]]);
    await pool.end();
  });

  it('a user with no name sets their own name and phone; nobody else, and nothing else, changes', async () => {
    if (!TEST_DATABASE_URL) return;
    const before = { bob: await userRow(ids.bob), carol: await userRow(ids.carol), alice: await userRow(ids.alice) };

    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenFor(ids.alice, tenantA)}`)
      .send({ fullName: "  Alice O'Connor-Núñez ", phone: '(619) 555-0111' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ fullName: "Alice O'Connor-Núñez", phone: '(619) 555-0111', role: 'instructor' });

    const alice = await userRow(ids.alice);
    expect(alice).toEqual({ email: before.alice.email, full_name: "Alice O'Connor-Núñez", phone: '(619) 555-0111' });
    expect(await userRow(ids.bob)).toEqual(before.bob);
    expect(await userRow(ids.carol)).toEqual(before.carol);
    expect(await membershipRole(ids.alice, tenantA)).toEqual({ role: 'instructor', status: 'active' });

    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenFor(ids.alice, tenantA)}`);
    expect(me.body.data.fullName).toBe("Alice O'Connor-Núñez");
  });

  it('cannot change email, role or another user - the request is rejected and the database is untouched', async () => {
    if (!TEST_DATABASE_URL) return;
    const before = await userRow(ids.bob);

    for (const extra of [
      { email: 'hijack@example.com' },
      { role: 'owner' },
      { userId: ids.bob },
      { id: ids.bob },
      { tenantId: tenantB },
    ]) {
      const res = await request(app)
        .patch('/api/v1/auth/me')
        .set('Authorization', `Bearer ${tokenFor(ids.alice, tenantA)}`)
        .send({ fullName: 'Hacked Name', ...extra });
      expect(res.status).toBe(400);
    }

    expect(await userRow(ids.bob)).toEqual(before);
    expect((await userRow(ids.alice)).full_name).toBe("Alice O'Connor-Núñez");
    expect(await membershipRole(ids.alice, tenantA)).toEqual({ role: 'instructor', status: 'active' });
  });

  // fix/session-tokens: authenticate() now refuses a token for a tenant the
  // user is not an active member of, before the route runs - a 401 (session
  // over), where the service's own guard used to answer 404. Either way
  // nothing changes.
  it('a token for a tenant the user does not belong to changes nothing (401)', async () => {
    if (!TEST_DATABASE_URL) return;
    const before = await userRow(ids.alice);

    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenFor(ids.alice, tenantB)}`)
      .send({ fullName: 'Cross Tenant' });

    expect(res.status).toBe(401);
    expect(await userRow(ids.alice)).toEqual(before);
  });

  it('a user whose membership in that tenant is not active cannot update either', async () => {
    if (!TEST_DATABASE_URL) return;
    const dave = await makeUser('dave', tenantA, 'Dave Original');
    await pool.query(`UPDATE user_tenant_memberships SET status = 'suspended' WHERE user_id = $1`, [dave.id]);

    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenFor(dave.id, tenantA)}`)
      .send({ fullName: 'Dave Changed' });

    expect(res.status).toBe(401); // refused by authenticate() (fix/session-tokens)
    expect((await userRow(dave.id)).full_name).toBe('Dave Original');
  });

  it('can clear the phone with null while keeping the name', async () => {
    if (!TEST_DATABASE_URL) return;

    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenFor(ids.alice, tenantA)}`)
      .send({ fullName: "Alice O'Connor-Núñez", phone: null });

    expect(res.status).toBe(200);
    expect(await userRow(ids.alice)).toMatchObject({ full_name: "Alice O'Connor-Núñez", phone: null });
  });

  async function invite(key: string, tenantId: string, existingName?: string) {
    const email = `profile-${key}-${stamp}@example.com`;
    emails.push(email);
    if (existingName) {
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3)`, [email, FAKE_HASH, existingName]);
    }
    const invited = await userService.inviteUserToTenant(email, tenantId, 'staff', ids.carol);
    // The returned `id` is the membership row's, so look the user up by email.
    const userId = (await pool.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id as string;
    return { email, token: invited.inviteToken, userId };
  }

  it('accept-invite saves the name the invitee typed, and login then returns it', async () => {
    if (!TEST_DATABASE_URL) return;
    const invitee = await invite('erin', tenantA);

    const info = await request(app).get(`/api/v1/auth/invite-info?token=${invitee.token}`);
    expect(info.body.data).toEqual({ email: invitee.email, fullName: null, existingAccount: false });

    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: invitee.token, password: 'a-good-password-1', fullName: ' Erin Brûlé ' });
    expect(accepted.status).toBe(200);

    expect((await userRow(invitee.userId)).full_name).toBe('Erin Brûlé');
    expect((await membershipRole(invitee.userId, tenantA)).status).toBe('active');

    const login = await request(app).post('/api/v1/auth/login').send({ email: invitee.email, password: 'a-good-password-1' });
    expect(login.status).toBe(200);
    expect(login.body.data.user.fullName).toBe('Erin Brûlé');
  });

  it('old-link fallback: accepting with only a password still works and leaves the name empty', async () => {
    if (!TEST_DATABASE_URL) return;
    const invitee = await invite('frank', tenantA);

    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: invitee.token, password: 'a-good-password-2' });

    expect(accepted.status).toBe(200);
    expect((await userRow(invitee.userId)).full_name).toBeNull();
    expect((await membershipRole(invitee.userId, tenantA)).status).toBe('active');
  });

  it('an invite for an account that already has a name/password never exposes or rewrites that name (see inviteTakeoverRealDb for the full takeover coverage)', async () => {
    if (!TEST_DATABASE_URL) return;
    const invitee = await invite('gina', tenantB, 'Gina Established');

    const info = await request(app).get(`/api/v1/auth/invite-info?token=${invitee.token}`);
    expect(info.body.data).toEqual({ email: invitee.email, fullName: null, existingAccount: true }); // name withheld

    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: invitee.token, password: 'a-good-password-3', fullName: 'Different Name' });

    expect(accepted.status).toBe(401); // an existing account must sign in to accept
    expect((await userRow(invitee.userId)).full_name).toBe('Gina Established');
  });
});
