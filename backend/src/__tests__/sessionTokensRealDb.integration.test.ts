import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';

/**
 * Real-Postgres proof for fix/session-tokens (docs/ARCHITECTURE.md section
 * 64, docs/TESTING.md section 2.93): every request's token is checked
 * against the database - users.token_version (the `tv` claim), users.status,
 * and an active membership in the token's tenant - and the role comes from
 * the database, not the token. Logout, password change/reset, deactivation,
 * removal and role change cancel every token the person holds.
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file. Migrations
 * must already be applied (`npm run migrate`, including
 * 009_user_token_version.sql). To run:
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/sessionTokensRealDb.integration.test.ts
 *
 * Tokens come from the real authService.login (same code as POST
 * /auth/login, without its 10-per-15-minutes rate limit); HTTP login is used
 * only where "a fresh sign-in works" is the point.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const SESSION_EXPIRED = 'Session expired, please sign in again';
const PASSWORD = 'session-test-pass-1';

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

describe('real-Postgres: session tokens (fix/session-tokens)', () => {
  let pool: Pool;
  let app: import('express').Express;
  let authService: typeof import('../services/authService');
  let userService: typeof import('../services/userService');

  const stamp = Date.now();
  let tenantA: string;
  let tenantB: string;
  let passwordHash: string;
  let owner: { id: string; email: string };
  const emails: string[] = [];

  async function makeUser(key: string, memberships: Array<{ tenantId: string; role: string }>) {
    const email = `session-${key}-${stamp}@example.com`;
    emails.push(email);
    const user = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`,
      [email, passwordHash, `Session ${key}`]
    );
    const id = user.rows[0].id as string;
    // Inserted one at a time so created_at orders them: login() picks the
    // OLDEST active membership.
    for (const m of memberships) {
      await pool.query(
        `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, created_at)
         VALUES ($1, $2, $3, 'active', NOW() + ($4 || ' milliseconds')::interval)`,
        [id, m.tenantId, m.role, String(memberships.indexOf(m))]
      );
    }
    return { id, email };
  }

  const loginToken = async (email: string, password = PASSWORD) => (await authService.login(email, password)).token;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const me = (token: string) => request(app).get('/api/v1/auth/me').set(auth(token));
  const tokenVersion = async (userId: string) =>
    Number((await pool.query('SELECT token_version FROM users WHERE id = $1', [userId])).rows[0].token_version);

  function expectSessionExpired(res: request.Response) {
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe(SESSION_EXPIRED);
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    app = (await import('../app')).default;
    authService = await import('../services/authService');
    userService = await import('../services/userService');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    passwordHash = await bcrypt.hash(PASSWORD, 4);

    const a = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Session Test School A', $1, 'session-a@example.com', 'active', 'basic') RETURNING id`,
      [`session-a-${stamp}`]
    );
    const b = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Session Test School B', $1, 'session-b@example.com', 'active', 'basic') RETURNING id`,
      [`session-b-${stamp}`]
    );
    tenantA = a.rows[0].id;
    tenantB = b.rows[0].id;

    owner = await makeUser('owner', [{ tenantId: tenantA, role: 'owner' }]);
    await makeUser('owner-b', [{ tenantId: tenantB, role: 'owner' }]); // keeps school B owned

    // One instructor record with a (fake) personal driver's license, which
    // GET /instructors strips for instructor-role callers.
    await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code, drivers_license_number)
       VALUES ($1, 'Session Instructor', $2, '555-0100', CURRENT_DATE, 'active', '92101', 'D0000000')`,
      [tenantA, `session-instructor-${stamp}@example.com`]
    );
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = ANY($1)', [[tenantA, tenantB]]);
    await pool.query('DELETE FROM user_tenant_memberships WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1))', [emails]);
    await pool.query('DELETE FROM instructors WHERE tenant_id = ANY($1)', [[tenantA, tenantB]]);
    await pool.query('DELETE FROM users WHERE email = ANY($1)', [emails]);
    await pool.query('DELETE FROM tenants WHERE id = ANY($1)', [[tenantA, tenantB]]);
    await pool.end();
  });

  it('every token the server issues carries the current token_version', async () => {
    if (!TEST_DATABASE_URL) return;
    const u = await makeUser('tv', [{ tenantId: tenantA, role: 'staff' }]);
    expect(await tokenVersion(u.id)).toBe(0);
    expect((jwt.decode(await loginToken(u.email)) as { tv: number }).tv).toBe(0);
  });

  it('a token past its expiry (signed 13h ago with a 12h life) is refused; the same token minted now works', async () => {
    if (!TEST_DATABASE_URL) return;
    const u = await makeUser('expiry', [{ tenantId: tenantA, role: 'staff' }]);
    const now = Math.floor(Date.now() / 1000);
    const claims = { userId: u.id, tenantId: tenantA, email: u.email, role: 'staff', tv: 0 };

    const stale = jwt.sign({ ...claims, iat: now - 13 * 3600, exp: now - 13 * 3600 + 12 * 3600 }, JWT_SECRET);
    expectSessionExpired(await me(stale));

    const fresh = jwt.sign(claims, JWT_SECRET, { expiresIn: '12h' });
    expect((await me(fresh)).status).toBe(200);
  });

  it('a token without a tv claim (issued before token_version existed) is refused', async () => {
    if (!TEST_DATABASE_URL) return;
    const u = await makeUser('notv', [{ tenantId: tenantA, role: 'staff' }]);
    const legacy = jwt.sign({ userId: u.id, tenantId: tenantA, email: u.email, role: 'staff' }, JWT_SECRET, { expiresIn: '1h' });
    expectSessionExpired(await me(legacy));
  });

  it('logout signs out EVERY device: both old tokens are refused, and a fresh sign-in works', async () => {
    if (!TEST_DATABASE_URL) return;
    const u = await makeUser('logout', [{ tenantId: tenantA, role: 'staff' }]);
    const phone = await loginToken(u.email);
    const laptop = await loginToken(u.email);
    expect((await me(phone)).status).toBe(200);
    expect((await me(laptop)).status).toBe(200);

    const out = await request(app).post('/api/v1/auth/logout').set(auth(phone));
    expect(out.status).toBe(200);

    expectSessionExpired(await me(phone));
    expectSessionExpired(await me(laptop));
    expectSessionExpired(await request(app).get('/api/v1/students').set(auth(laptop))); // tenant data too

    const again = await request(app).post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD });
    expect(again.status).toBe(200);
    expect((await me(again.body.data.token)).status).toBe(200);
  });

  it('a password change cancels every other token; the new token in the response works', async () => {
    if (!TEST_DATABASE_URL) return;
    const u = await makeUser('pwchange', [{ tenantId: tenantA, role: 'staff' }]);
    const here = await loginToken(u.email);
    const elsewhere = await loginToken(u.email);

    // A wrong CURRENT password changes nothing and cancels nothing (the
    // frontend keeps the user signed in on this one 401).
    const typo = await request(app)
      .post('/api/v1/auth/change-password')
      .set(auth(here))
      .send({ currentPassword: 'not-the-password', newPassword: 'a-new-password-1' });
    expect(typo.status).toBe(401);
    expect(typo.body.error).toMatch(/current password is incorrect/i);
    expect((await me(here)).status).toBe(200);

    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set(auth(here))
      .send({ currentPassword: PASSWORD, newPassword: 'a-new-password-1' });
    expect(changed.status).toBe(200);
    const newToken = changed.body.data.token as string;
    expect(typeof newToken).toBe('string');

    expectSessionExpired(await me(here));
    expectSessionExpired(await me(elsewhere));
    const mine = await me(newToken);
    expect(mine.status).toBe(200);
    expect(mine.body.data.role).toBe('staff');

    await expect(authService.login(u.email, PASSWORD)).rejects.toThrow(/invalid email or password/i);
    expect(typeof (await loginToken(u.email, 'a-new-password-1'))).toBe('string');
  });

  it("an admin's password reset of a team member cancels that member's tokens; the admin stays signed in", async () => {
    if (!TEST_DATABASE_URL) return;
    const member = await makeUser('reset', [{ tenantId: tenantA, role: 'staff' }]);
    const memberToken = await loginToken(member.email);
    const ownerToken = await loginToken(owner.email);

    const reset = await request(app).post(`/api/v1/users/${member.id}/reset-password`).set(auth(ownerToken));
    expect(reset.status).toBe(200);

    expectSessionExpired(await me(memberToken));
    expect((await me(ownerToken)).status).toBe(200);
  });

  it('deactivating a member (status suspended) cancels their tokens; a users.status other than active is refused too', async () => {
    if (!TEST_DATABASE_URL) return;
    const member = await makeUser('deactivate', [{ tenantId: tenantA, role: 'staff' }]);
    const memberToken = await loginToken(member.email);
    const ownerToken = await loginToken(owner.email);

    const patched = await request(app)
      .patch(`/api/v1/users/${member.id}`)
      .set(auth(ownerToken))
      .send({ status: 'suspended' });
    expect(patched.status).toBe(200);
    expectSessionExpired(await me(memberToken));
    expect((await me(ownerToken)).status).toBe(200);

    // The account itself switched off (no token_version bump involved).
    const other = await makeUser('inactive', [{ tenantId: tenantA, role: 'staff' }]);
    const otherToken = await loginToken(other.email);
    await pool.query(`UPDATE users SET status = 'inactive' WHERE id = $1`, [other.id]);
    expectSessionExpired(await me(otherToken));
  });

  it("losing a school's membership refuses that school's token but not another school's", async () => {
    if (!TEST_DATABASE_URL) return;
    // Membership removed directly (no token_version bump), to isolate the
    // per-tenant membership check.
    const multi = await makeUser('multi', [
      { tenantId: tenantA, role: 'staff' },
      { tenantId: tenantB, role: 'staff' },
    ]);
    const tokenA = await loginToken(multi.email); // oldest membership: school A
    expect((jwt.decode(tokenA) as { tenantId: string }).tenantId).toBe(tenantA);
    const tokenB = jwt.sign({ userId: multi.id, tenantId: tenantB, email: multi.email, role: 'staff', tv: 0 }, JWT_SECRET, {
      expiresIn: '1h',
    });
    expect((await me(tokenA)).status).toBe(200);
    expect((await me(tokenB)).status).toBe(200);

    await pool.query('DELETE FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [multi.id, tenantA]);

    expectSessionExpired(await me(tokenA));
    expectSessionExpired(await request(app).get('/api/v1/students').set(auth(tokenA)));
    expect((await me(tokenB)).status).toBe(200);
  });

  it('removing a member through the API signs them out everywhere; signing in again lands in their remaining school', async () => {
    if (!TEST_DATABASE_URL) return;
    const multi = await makeUser('removed', [
      { tenantId: tenantA, role: 'staff' },
      { tenantId: tenantB, role: 'staff' },
    ]);
    const tokenA = await loginToken(multi.email);
    const tokenB = jwt.sign({ userId: multi.id, tenantId: tenantB, email: multi.email, role: 'staff', tv: 0 }, JWT_SECRET, {
      expiresIn: '1h',
    });
    const ownerToken = await loginToken(owner.email);

    const removed = await request(app).delete(`/api/v1/users/${multi.id}`).set(auth(ownerToken));
    expect(removed.status).toBe(200);

    expectSessionExpired(await me(tokenA));
    expectSessionExpired(await me(tokenB)); // token_version moved on: every device, every school
    expect((await me(ownerToken)).status).toBe(200);

    const again = await request(app).post('/api/v1/auth/login').send({ email: multi.email, password: PASSWORD });
    expect(again.status).toBe(200);
    expect(again.body.data.tenantId).toBe(tenantB);
    expect((await me(again.body.data.token)).status).toBe(200);
  });

  it('an admin downgraded to instructor: the SAME token now gets the instructor view and is refused admin-only routes', async () => {
    if (!TEST_DATABASE_URL) return;
    const admin = await makeUser('downgrade', [{ tenantId: tenantA, role: 'admin' }]);
    const token = await loginToken(admin.email);
    expect((jwt.decode(token) as { role: string }).role).toBe('admin');

    expect((await request(app).get('/api/v1/users').set(auth(token))).status).toBe(200);
    const asAdmin = await request(app).get('/api/v1/instructors').set(auth(token));
    expect(asAdmin.body.data[0]).toHaveProperty('driversLicenseNumber', 'D0000000');

    // Role changed directly in the database (no token_version bump), so the
    // token itself stays good and still SAYS admin.
    await pool.query(`UPDATE user_tenant_memberships SET role = 'instructor' WHERE user_id = $1`, [admin.id]);

    expect((await request(app).get('/api/v1/users').set(auth(token))).status).toBe(403);
    // req.user.role came from the DB: as an instructor this token may no
    // longer read other instructors' records at all (§70), though it still
    // says admin.
    const asInstructor = await request(app).get('/api/v1/instructors').set(auth(token));
    expect(asInstructor.status).toBe(403);
    expect(JSON.stringify(asInstructor.body)).not.toContain('D0000000');
    expect((await me(token)).body.data.role).toBe('instructor');
  });

  it("a role change through the API signs the member out; the admin who made it stays signed in", async () => {
    if (!TEST_DATABASE_URL) return;
    const member = await makeUser('rolechange', [{ tenantId: tenantA, role: 'admin' }]);
    const memberToken = await loginToken(member.email);
    const ownerToken = await loginToken(owner.email);

    const patched = await request(app)
      .patch(`/api/v1/users/${member.id}`)
      .set(auth(ownerToken))
      .send({ role: 'staff' });
    expect(patched.status).toBe(200);

    expectSessionExpired(await me(memberToken));
    expect((await me(ownerToken)).status).toBe(200);
    expect(await tokenVersion(owner.id)).toBe(0);
  });

  // fix/permissions-pr-b (a): allowRoles reads the role authenticate()
  // loaded for this request, so a demoted member's old token must never
  // reach a route with its old role - it is refused outright (401).
  it('staff demoted to instructor by the owner (Team page payload): the old token gets 401 everywhere, including allowRoles routes', async () => {
    if (!TEST_DATABASE_URL) return;
    const member = await makeUser('demote-staff', [{ tenantId: tenantA, role: 'staff' }]);
    const memberToken = await loginToken(member.email);
    const ownerToken = await loginToken(owner.email);
    expect((await request(app).get('/api/v1/vehicles').set(auth(memberToken))).status).toBe(200);

    // TeamSettings.tsx sends exactly { role }.
    const patched = await request(app)
      .patch(`/api/v1/users/${member.id}`)
      .set(auth(ownerToken))
      .send({ role: 'instructor' });
    expect(patched.status).toBe(200);

    expectSessionExpired(await me(memberToken));
    for (const path of ['/api/v1/vehicles', '/api/v1/lessons', '/api/v1/students', '/api/v1/payments']) {
      expect((await request(app).get(path).set(auth(memberToken))).status, path).toBe(401);
    }
    // Signing in again gives the new role.
    const fresh = await loginToken(member.email);
    expect((await me(fresh)).body.data.role).toBe('instructor');
    expect((await request(app).get('/api/v1/vehicles').set(auth(fresh))).status).toBe(403);
  });

  it("re-sending a member's CURRENT role and an active status signs nobody out", async () => {
    if (!TEST_DATABASE_URL) return;
    const member = await makeUser('samerole', [{ tenantId: tenantA, role: 'staff' }]);
    const memberToken = await loginToken(member.email);
    const ownerToken = await loginToken(owner.email);

    const patched = await request(app)
      .patch(`/api/v1/users/${member.id}`)
      .set(auth(ownerToken))
      .send({ role: 'staff', status: 'active' });
    expect(patched.status).toBe(200);
    expect((await me(memberToken)).status).toBe(200);
    expect(await tokenVersion(member.id)).toBe(0);
  });

  it("cross-tenant: a validly signed token for a school the user doesn't belong to gets 401, never data", async () => {
    if (!TEST_DATABASE_URL) return;
    const u = await makeUser('cross', [{ tenantId: tenantA, role: 'owner' }]);
    const forged = jwt.sign({ userId: u.id, tenantId: tenantB, email: u.email, role: 'owner', tv: 0 }, JWT_SECRET, {
      expiresIn: '1h',
    });
    expectSessionExpired(await me(forged));
    const students = await request(app).get('/api/v1/students').set(auth(forged));
    expectSessionExpired(students);
    expect(students.body.data).toBeUndefined();
  });

  it('optionalAuthenticate (accept-invite): a cancelled token counts as signed out - the request is answered, not rejected', async () => {
    if (!TEST_DATABASE_URL) return;
    // An existing account (member of school B) invited to school A.
    const existing = await makeUser('invitee', [{ tenantId: tenantB, role: 'staff' }]);
    const invite = await userService.inviteUserToTenant(existing.email, tenantA, 'staff', owner.id);
    const token = await loginToken(existing.email);

    await request(app).post('/api/v1/auth/logout').set(auth(token)); // cancels `token`

    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .set(auth(token))
      .send({ token: invite.inviteToken });

    // The route ran and treated the caller as signed out: the SERVICE's own
    // answer for an existing account that isn't signed in - not the
    // middleware's session-expired refusal.
    expect(accepted.status).toBe(401);
    expect(accepted.body.error).toMatch(/sign in to join this school/i);
    const membership = await pool.query(
      `SELECT status FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
      [existing.id, tenantA]
    );
    expect(membership.rows[0].status).toBe('invited');

    // Signed in with a GOOD token, the same invite is accepted.
    const fresh = await loginToken(existing.email);
    const ok = await request(app).post('/api/v1/auth/accept-invite').set(auth(fresh)).send({ token: invite.inviteToken });
    expect(ok.status).toBe(200);
  });

  it('optionalAuthenticate: a brand-new invitee whose browser holds a cancelled token can still accept', async () => {
    if (!TEST_DATABASE_URL) return;
    const stale = await makeUser('stale', [{ tenantId: tenantB, role: 'staff' }]);
    const staleToken = await loginToken(stale.email);
    await request(app).post('/api/v1/auth/logout').set(auth(staleToken));

    const email = `session-newbie-${stamp}@example.com`;
    emails.push(email);
    const invite = await userService.inviteUserToTenant(email, tenantA, 'staff', owner.id);

    const accepted = await request(app)
      .post('/api/v1/auth/accept-invite')
      .set(auth(staleToken))
      .send({ token: invite.inviteToken, password: 'a-good-password-9', fullName: 'New Bie' });
    expect(accepted.status).toBe(200);
  });
});
