import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';
import { teamSchools, type TeamPerson } from './fixtures/teamSchools';

/**
 * Real-Postgres: a removal or a change that began before the person accepted
 * (docs/ARCHITECTURE.md §72, role_history). The role that it ends started
 * after it began. The order is forced, so it comes every time. In a database
 * of its own, because it locks a table. Requests are what TeamSettings.tsx
 * sends. Fake data only. Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const API = '/api/v1';

type Headers = { Authorization: string };
type Invited = TeamPerson & { token: string; session: Headers };

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the change began before they accepted', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: import('express').Express;
  let make: ReturnType<typeof teamSchools>;
  let school: string;
  let elsewhere: string;
  let boss: TeamPerson;
  let owner: Headers;

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    appPool = (await import('../config/database')).default;
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: own.url });
    make = teamSchools(pool);
    school = await make.school();
    elsewhere = await make.school();
    boss = await make.person(school, 'owner');
    owner = await make.session(boss, school);
  }, 60000);
  afterAll(async () => {
    await pool?.end();
    await appPool?.end();
    await own?.drop();
  });

  const remove = (id: string, by = owner) => request(app).delete(`${API}/users/${id}`).set(by);
  const patch = (id: string, body: object) => request(app).patch(`${API}/users/${id}`).set(owner).send(body);
  const membership = async (id: string) =>
    (await pool.query('SELECT role, status FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [id, school])).rows[0];
  const version = async (id: string) => Number((await pool.query('SELECT token_version AS v FROM users WHERE id = $1', [id])).rows[0].v);
  const signedIn = async (session: Headers) => (await request(app).get(`${API}/auth/me`).set(session)).status === 200;

  /** Works at the other school, is signed in there, and is invited here as staff. */
  const invited = async (): Promise<Invited> => {
    const person = await make.person(elsewhere, 'staff');
    const session = await make.session(person, elsewhere);
    const res = await request(app).post(`${API}/users/invite`).set(owner).send({ email: person.email, role: 'staff' });
    expect(res.status).toBe(201);
    return { ...person, session, token: new URL(res.body.data.inviteLink).searchParams.get('token')! };
  };
  const accepts = async ({ token, session }: Invited) =>
    expect((await request(app).post(`${API}/auth/accept-invite`).set(session).send({ token })).status).toBe(200);

  /**
   * `change` has begun and is held back until `meanwhile` is done.
   * - A removal waits for a key-share lock on the person's row. Accepting
   *   doesn't: it changes no key.
   * - A PATCH signs out in the same statement, so it waits for a share lock on
   *   `users`. Accepting with an account you have writes nothing there.
   */
  const overtaken = async (id: string, hold: 'the row' | 'users', change: () => request.Test, meanwhile: () => Promise<unknown>) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (hold === 'the row') {
        await client.query('SELECT 1 FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2 FOR KEY SHARE', [id, school]);
      } else {
        await client.query('LOCK TABLE users IN SHARE MODE');
      }
      const { rows } = await client.query('SELECT pg_backend_pid() AS pid');
      const answer = change().then((res) => res);
      await vi.waitFor(async () => {
        const waiting = await pool.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [rows[0].pid]);
        expect(waiting.rowCount).toBe(1);
      }, { timeout: 10000 });
      await meanwhile();
      await client.query('COMMIT');
      return await answer;
    } finally {
      // Nothing is left to roll back after the COMMIT; after a failure it frees whoever waits.
      await client.query('ROLLBACK');
      client.release();
    }
  };

  const history = async (id: string) =>
    (await pool.query(
      `SELECT role, CASE WHEN ended_at IS NULL THEN 'now' WHEN ended_at >= started_at THEN 'ended' ELSE 'wrong' END AS state
         FROM role_history WHERE user_id = $1 AND tenant_id = $2 ORDER BY started_at`, [id, school]
    )).rows.map((row) => `${row.role} ${row.state}`);
  /** The steps, and who made each of them. */
  const logbook = async (id: string) =>
    (await pool.query(
      `SELECT old_value->>'role' AS was, new_value->>'role' AS becomes, actor_user_id AS by FROM audit_log
        WHERE subject_id = $1 AND tenant_id = $2 AND action = 'role.change' ORDER BY created_at`, [id, school]
    )).rows;

  it('removed: out, signed out, and both steps are in the history and the logbook', async () => {
    const person = await invited();
    const res = await overtaken(person.id, 'the row', () => remove(person.id), () => accepts(person));
    expect(res.status).toBe(200);
    expect(await membership(person.id)).toBeUndefined();
    expect(await version(person.id)).toBe(1);
    expect(await signedIn(person.session)).toBe(false);
    expect(await history(person.id)).toEqual(['staff ended']);
    expect(await logbook(person.id)).toEqual([
      { was: null, becomes: 'staff', by: boss.id },
      { was: 'staff', becomes: null, by: boss.id },
    ]);
  });

  it('another role: saved, signed out, and both steps are in the history and the logbook', async () => {
    const person = await invited();
    const res = await overtaken(person.id, 'users', () => patch(person.id, { role: 'viewer' }), () => accepts(person));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ role: 'viewer', status: 'active' });
    expect(await version(person.id)).toBe(1);
    expect(await signedIn(person.session)).toBe(false);
    expect(await history(person.id)).toEqual(['staff ended', 'viewer now']);
    expect(await logbook(person.id)).toEqual([
      { was: null, becomes: 'staff', by: boss.id },
      { was: 'staff', becomes: 'viewer', by: boss.id },
    ]);
  });

  it('suspended, while somebody who was suspended is made active again', async () => {
    const person = await make.person(school, 'staff');
    expect((await patch(person.id, { status: 'suspended' })).status).toBe(200);
    const res = await overtaken(person.id, 'users', () => patch(person.id, { status: 'suspended' }), async () => {
      expect((await patch(person.id, { status: 'active' })).status).toBe(200);
    });
    expect(res.status).toBe(200);
    expect(await membership(person.id)).toEqual({ role: 'staff', status: 'suspended' });
    expect(await version(person.id)).toBe(2);
    expect(await history(person.id)).toEqual(['staff ended', 'staff ended']);
  });

  it('an admin does not remove somebody who was made an admin in the meantime', async () => {
    const admin = await make.session(await make.person(school, 'admin'), school);
    const person = await invited();
    const res = await overtaken(person.id, 'the row', () => remove(person.id, admin), async () => {
      await accepts(person);
      expect((await patch(person.id, { role: 'admin' })).status).toBe(200);
    });
    expect(res.status).toBe(403);
    expect(await membership(person.id)).toEqual({ role: 'admin', status: 'active' });
    expect(await history(person.id)).toEqual(['staff ended', 'admin now']);
  });

  it.each([
    ['removed', (id: string) => remove(id)],
    ['made staff', (id: string) => patch(id, { role: 'staff' })],
  ])('an admin who was %s in the meantime removes nobody', async (_what, demote) => {
    const admin = await make.person(school, 'admin');
    const session = await make.session(admin, school);
    const person = await invited();
    const res = await overtaken(person.id, 'the row', () => remove(person.id, session), async () => {
      await accepts(person);
      expect((await demote(admin.id)).status).toBe(200);
    });
    expect(res.status).toBe(403);
    expect(await membership(person.id)).toEqual({ role: 'staff', status: 'active' });
    expect(await version(person.id)).toBe(0);
    expect(await history(person.id)).toEqual(['staff now']);
  });
});
