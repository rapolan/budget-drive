import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';

/**
 * Real-Postgres proof that an invite can no longer take over an existing
 * account. The scenario: an admin of school ATTACKER invites the email of
 * VICTIM, who already has an account (and a password) at school VICTIMS, and
 * tries to accept their own invite with a password they choose.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Migrations
 * must already be applied (`npm run migrate`). To run:
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
 *     npx vitest run src/__tests__/inviteTakeoverRealDb.integration.test.ts
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const VICTIM_PASSWORD = 'victim-original-password';
const ATTACKER_CHOSEN_PASSWORD = 'attacker-chosen-password';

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

describe('real-Postgres: invite cannot take over an existing account', () => {
  let pool: Pool;
  let app: import('express').Express;
  let userService: typeof import('../services/userService');

  const stamp = Date.now();
  const emails: string[] = [];
  let attackerSchool: string;
  let victimsSchool: string;
  const ids: Record<string, string> = {};

  const sessionFor = (userId: string, tenantId: string, role = 'admin') =>
    jwt.sign({ userId, tenantId, email: `${userId}@example.com`, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });

  async function makeUser(key: string, tenantId: string, password: string | null, role = 'admin') {
    const email = `takeover-${key}-${stamp}@example.com`;
    emails.push(email);
    const hash = password ? await bcrypt.hash(password, 4) : null;
    const user = await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
      email,
      hash,
      `${key} Original Name`,
    ]);
    ids[key] = user.rows[0].id;
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`, [
      ids[key],
      tenantId,
      role,
    ]);
    return { id: ids[key] as string, email };
  }

  const userRow = async (id: string) =>
    (await pool.query('SELECT email, password_hash, full_name FROM users WHERE id = $1', [id])).rows[0];
  const membership = async (userId: string, tenantId: string) =>
    (await pool.query('SELECT status, invite_token_hash FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [userId, tenantId]))
      .rows[0];
  const passwordWorks = async (userId: string, password: string) => {
    const row = await userRow(userId);
    return row.password_hash ? bcrypt.compare(password, row.password_hash) : false;
  };

  async function inviteIntoAttackerSchool(email: string) {
    const invited = await userService.inviteUserToTenant(email, attackerSchool, 'staff', ids.attacker);
    return invited.inviteToken;
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    userService = await import('../services/userService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const a = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Takeover Test Attacker School', $1, 'takeover-a@example.com', 'active', 'basic') RETURNING id`,
      [`takeover-a-${stamp}`]
    );
    const b = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Takeover Test Victims School', $1, 'takeover-b@example.com', 'active', 'basic') RETURNING id`,
      [`takeover-b-${stamp}`]
    );
    attackerSchool = a.rows[0].id;
    victimsSchool = b.rows[0].id;

    await makeUser('attacker', attackerSchool, 'attacker-own-password', 'admin');
    await makeUser('victim', victimsSchool, VICTIM_PASSWORD, 'owner');
    await makeUser('otheradmin', victimsSchool, 'other-admin-password', 'admin');
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = ANY($1)', [[attackerSchool, victimsSchool]]);
    await pool.query('DELETE FROM users WHERE email = ANY($1)', [emails]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1)', [[attackerSchool, victimsSchool]]);
    await pool.end();
  });

  it('THE ATTACK: inviting a victim\'s email and accepting with your own password does not change the victim\'s password', async () => {
    if (!TEST_DATABASE_URL) return;
    const victim = await userRow(ids.victim);
    const token = await inviteIntoAttackerSchool(victim.email);

    // the attacker's page asks what this invite is for
    const info = await request(app).get(`/api/v1/auth/invite-info?token=${token}`);
    expect(info.body.data).toEqual({ email: victim.email, fullName: null, existingAccount: true });

    // accepting with a chosen password and no session is refused
    const attack = await request(app).post('/api/v1/auth/accept-invite').send({ token, password: ATTACKER_CHOSEN_PASSWORD });
    expect(attack.status).toBe(401);

    // even signed in as the attacker (a real, valid session)
    const asAttacker = await request(app)
      .post('/api/v1/auth/accept-invite')
      .set('Authorization', `Bearer ${sessionFor(ids.attacker, attackerSchool)}`)
      .send({ token, password: ATTACKER_CHOSEN_PASSWORD });
    expect(asAttacker.status).toBe(403);

    // nothing changed: same hash, old password works, attacker's does not, membership still pending
    const after = await userRow(ids.victim);
    expect(after.password_hash).toBe(victim.password_hash);
    expect(await passwordWorks(ids.victim, VICTIM_PASSWORD)).toBe(true);
    expect(await passwordWorks(ids.victim, ATTACKER_CHOSEN_PASSWORD)).toBe(false);
    expect((await membership(ids.victim, attackerSchool)).status).toBe('invited');

    // and through the real login endpoint: the OLD password still logs in, the attacker's does not
    const oldLogin = await request(app).post('/api/v1/auth/login').send({ email: victim.email, password: VICTIM_PASSWORD });
    expect(oldLogin.status).toBe(200);
    const attackerLogin = await request(app).post('/api/v1/auth/login').send({ email: victim.email, password: ATTACKER_CHOSEN_PASSWORD });
    expect(attackerLogin.status).toBe(401);
  });

  it('a signed-in user of the victim\'s own school who is not the invitee cannot accept it either (cross-tenant)', async () => {
    if (!TEST_DATABASE_URL) return;
    const victim = await userRow(ids.victim);
    const token = await inviteIntoAttackerSchool(victim.email);

    await expect(
      userService.acceptInvite(token, ATTACKER_CHOSEN_PASSWORD, undefined, ids.otheradmin)
    ).rejects.toMatchObject({ statusCode: 403 });

    expect((await membership(ids.victim, attackerSchool)).status).toBe('invited');
    expect((await userRow(ids.victim)).password_hash).toBe(victim.password_hash);
  });

  it('the real owner, signed in as themselves, can accept: the membership activates and the password is untouched', async () => {
    if (!TEST_DATABASE_URL) return;
    const victim = await userRow(ids.victim);
    const token = await inviteIntoAttackerSchool(victim.email);

    // the real session, from a real login
    const login = await request(app).post('/api/v1/auth/login').send({ email: victim.email, password: VICTIM_PASSWORD });
    const victimSession: string = login.body.data.token;

    const res = await request(app).post('/api/v1/auth/accept-invite').set('Authorization', `Bearer ${victimSession}`).send({ token });

    expect(res.status).toBe(200);
    expect((await membership(ids.victim, attackerSchool)).status).toBe('active');
    const after = await userRow(ids.victim);
    expect(after.password_hash).toBe(victim.password_hash);
    expect(after.full_name).toBe(victim.full_name);
    expect(await passwordWorks(ids.victim, VICTIM_PASSWORD)).toBe(true);
  });

  it('a used invite link cannot be replayed, and an expired one is refused', async () => {
    if (!TEST_DATABASE_URL) return;
    const victim = await userRow(ids.victim);

    // reuse: remove the (now active) membership, re-invite, accept, then replay the same token
    await pool.query('DELETE FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [ids.victim, attackerSchool]);
    const token = await inviteIntoAttackerSchool(victim.email);
    await userService.acceptInvite(token, undefined, undefined, ids.victim);
    await expect(userService.acceptInvite(token, ATTACKER_CHOSEN_PASSWORD, undefined, ids.victim)).rejects.toThrow(
      /invalid or already-used/i
    );

    // expiry
    await pool.query('DELETE FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [ids.victim, attackerSchool]);
    const expiring = await inviteIntoAttackerSchool(victim.email);
    await pool.query(
      `UPDATE user_tenant_memberships SET invite_token_expires_at = NOW() - INTERVAL '1 hour' WHERE user_id = $1 AND tenant_id = $2`,
      [ids.victim, attackerSchool]
    );
    await expect(userService.acceptInvite(expiring, undefined, undefined, ids.victim)).rejects.toThrow(/expired/i);
    expect((await membership(ids.victim, attackerSchool)).status).toBe('invited');
  });

  it('an account with no password but an active membership somewhere cannot be claimed from a link (409), and stays password-less', async () => {
    if (!TEST_DATABASE_URL) return;
    const passwordless = await makeUser('passwordless', victimsSchool, null, 'staff');
    const token = await inviteIntoAttackerSchool(passwordless.email);

    const res = await request(app).post('/api/v1/auth/accept-invite').send({ token, password: ATTACKER_CHOSEN_PASSWORD });

    expect(res.status).toBe(409);
    expect((await userRow(ids.passwordless)).password_hash).toBeNull();
    expect((await membership(ids.passwordless, attackerSchool)).status).toBe('invited');
  });

  it('a brand-new invitee still sets a password and name exactly as before, with nobody signed in', async () => {
    if (!TEST_DATABASE_URL) return;
    const email = `takeover-brandnew-${stamp}@example.com`;
    emails.push(email);
    const token = await inviteIntoAttackerSchool(email);

    const info = await request(app).get(`/api/v1/auth/invite-info?token=${token}`);
    expect(info.body.data.existingAccount).toBe(false);

    const res = await request(app).post('/api/v1/auth/accept-invite').send({ token, password: 'brand-new-password-1', fullName: 'Brand New' });

    expect(res.status).toBe(200);
    const created = (await pool.query('SELECT id, password_hash, full_name FROM users WHERE email = $1', [email])).rows[0];
    expect(await bcrypt.compare('brand-new-password-1', created.password_hash)).toBe(true);
    expect(created.full_name).toBe('Brand New');
    expect((await membership(created.id, attackerSchool)).status).toBe('active');
  });

  it('REACH-AROUND 1: an admin cannot reset the password of an account that also belongs to another school', async () => {
    if (!TEST_DATABASE_URL) return;
    const victim = await userRow(ids.victim);
    // make sure the victim has a membership at the attacker's school (as the attach/accept paths would)
    await pool.query('DELETE FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [ids.victim, attackerSchool]);
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'staff', 'active')`, [
      ids.victim,
      attackerSchool,
    ]);

    await expect(userService.resetUserPassword(ids.victim, attackerSchool, ids.attacker)).rejects.toMatchObject({ statusCode: 403 });

    expect((await userRow(ids.victim)).password_hash).toBe(victim.password_hash);
    expect(await passwordWorks(ids.victim, VICTIM_PASSWORD)).toBe(true);
  });

  it('an admin can still reset the password of a teammate who belongs only to their own school', async () => {
    if (!TEST_DATABASE_URL) return;
    const soloEmail = `takeover-solo-${stamp}@example.com`;
    emails.push(soloEmail);
    const solo = await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Solo') RETURNING id`, [
      soloEmail,
      await bcrypt.hash('solo-old-password', 4),
    ]);
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, 'staff', 'active')`, [
      solo.rows[0].id,
      attackerSchool,
    ]);

    const { temporaryPassword } = await userService.resetUserPassword(solo.rows[0].id, attackerSchool, ids.attacker);

    expect(await passwordWorks(solo.rows[0].id, temporaryPassword)).toBe(true);
    expect(await passwordWorks(solo.rows[0].id, 'solo-old-password')).toBe(false);
  });

  it('REACH-AROUND 2: POST /users (create-and-add) refuses an existing account\'s email, so it cannot attach someone else\'s account', async () => {
    if (!TEST_DATABASE_URL) return;
    const victim = await userRow(ids.victim);
    await pool.query('DELETE FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [ids.victim, attackerSchool]);

    const res = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${sessionFor(ids.attacker, attackerSchool, 'admin')}`)
      // role 'staff': an admin may add staff, so the existing-email check
      // (not the §72 owner-only rule for admins) is what must refuse it.
      .send({ email: victim.email.toUpperCase(), role: 'staff', password: ATTACKER_CHOSEN_PASSWORD });

    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).not.toContain(victim.full_name);
    expect(await membership(ids.victim, attackerSchool)).toBeUndefined();
    expect((await userRow(ids.victim)).password_hash).toBe(victim.password_hash);
  });
});
