import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';
import { teamSchools, type TeamPerson } from './fixtures/teamSchools';

/**
 * Real-Postgres: the owner count and the change are one step
 * (docs/ARCHITECTURE.md §72). The order is forced, so it comes every time. In
 * a database of its own, because it locks a table. Requests are what
 * TeamSettings.tsx sends. Fake data only. Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const USERS = '/api/v1/users';

type Headers = { Authorization: string };
type Owner = TeamPerson & { session: Headers };

describe.runIf(TEST_DATABASE_URL)('real-Postgres: a school keeps an active owner', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: import('express').Express;
  let make: ReturnType<typeof teamSchools>;

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    appPool = (await import('../config/database')).default;
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: own.url });
    make = teamSchools(pool);
  }, 60000);
  afterAll(async () => {
    await pool?.end();
    await appPool?.end();
    await own?.drop();
  });

  type Change = (by: Headers, id: string) => request.Test;
  const removes: Change = (by, id) => request(app).delete(`${USERS}/${id}`).set(by);
  const demotes: Change = (by, id) => request(app).patch(`${USERS}/${id}`).set(by).send({ role: 'staff' });
  const suspends: Change = (by, id) => request(app).patch(`${USERS}/${id}`).set(by).send({ status: 'suspended' });

  const schoolOf = async (count: number): Promise<{ school: string; owners: Owner[] }> => {
    const school = await make.school();
    const owners: Owner[] = [];
    for (let i = 0; i < count; i++) {
      const person = await make.person(school, 'owner');
      owners.push({ ...person, session: await make.session(person, school) });
    }
    return { school, owners };
  };
  const activeOwners = async (school: string) =>
    (await pool.query(`SELECT user_id FROM user_tenant_memberships WHERE tenant_id = $1 AND role = 'owner' AND status = 'active'`, [school])).rows.map((r) => r.user_id as string);
  const membership = async (school: string, id: string) =>
    (await pool.query('SELECT role, status FROM user_tenant_memberships WHERE tenant_id = $1 AND user_id = $2', [school, id])).rows[0];
  const allWaiting = (count: number) =>
    vi.waitFor(async () => {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`
      );
      expect(rows[0].n).toBe(count);
    }, { timeout: 10000 });

  /** Every change has begun before any of them can finish: each signs somebody out, and that waits for a share lock on `users`. */
  const together = async (...changes: Array<() => request.Test>) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('LOCK TABLE users IN SHARE MODE');
      const answers = changes.map((change) => change().then((res) => res));
      await allWaiting(changes.length);
      await client.query('COMMIT');
      return await Promise.all(answers);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  };

  it.each([
    ['remove and remove', removes, removes],
    ['role and role', demotes, demotes],
    ['suspend and suspend', suspends, suspends],
    ['remove and role', removes, demotes],
    ['remove and suspend', removes, suspends],
    ['role and suspend', demotes, suspends],
  ])('two owners and two changes at the same moment: %s', async (_what, first, second) => {
    const { school, owners: [a, b] } = await schoolOf(2);
    const answers = await together(() => first(a.session, b.id), () => second(b.session, a.id));
    expect(answers.map((res) => res.status).sort()).toEqual([200, 400]);
    expect(answers.find((res) => res.status === 400)!.body.error).toMatch(/^Cannot (remove|demote|suspend) the last owner of this tenant$/);
    expect(await activeOwners(school)).toHaveLength(1);
  });

  it('three owners in a ring: nobody waits for ever, and one stays', async () => {
    const { school, owners: [a, b, c] } = await schoolOf(3);
    const answers = await together(() => removes(a.session, b.id), () => demotes(b.session, c.id), () => suspends(c.session, a.id));
    expect(answers.map((res) => res.status).sort()).toEqual([200, 200, 400]);
    expect(await activeOwners(school)).toHaveLength(1);
  });

  it('two schools change at the same moment without waiting for each other', async () => {
    const [one, two] = [await schoolOf(2), await schoolOf(2)];
    const answers = await together(() => removes(one.owners[0].session, one.owners[1].id), () => removes(two.owners[0].session, two.owners[1].id));
    expect(answers.map((res) => res.status)).toEqual([200, 200]);
  });

  it('somebody who became an owner after the checks is checked again', async () => {
    const { school, owners: [a] } = await schoolOf(1);
    const person = await make.person(school, 'staff');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT 1 FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2 FOR KEY SHARE', [person.id, school]);
      const answer = removes(a.session, person.id).then((res) => res);
      await allWaiting(1);
      expect((await request(app).patch(`${USERS}/${person.id}`).set(a.session).send({ role: 'owner' })).status).toBe(200);
      const now = await make.session(person, school);
      expect((await demotes(now, a.id)).status).toBe(200);
      await client.query('COMMIT');
      expect((await answer).status).toBe(403);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect(await activeOwners(school)).toEqual([person.id]);
  });

  it('the only active owner stays, also when suspending themselves, and an owner who is suspended does not count', async () => {
    const { school, owners: [a, b] } = await schoolOf(2);
    expect((await suspends(a.session, b.id)).status).toBe(200);
    const self = await suspends(a.session, a.id);
    expect(self.status).toBe(400);
    expect(self.body.error).toBe('Cannot suspend the last owner of this tenant');
    expect(await membership(school, a.id)).toEqual({ role: 'owner', status: 'active' });
    // One who doesn't count can go.
    expect((await removes(a.session, b.id)).status).toBe(200);
    expect(await activeOwners(school)).toEqual([a.id]);
  });

  it('with another owner, each change is saved as before', async () => {
    const { school, owners: [a, b, c, d] } = await schoolOf(4);
    const role = await demotes(a.session, b.id);
    expect(role.body.data).toMatchObject({ role: 'staff', status: 'active' });
    expect((await suspends(a.session, c.id)).body.data).toMatchObject({ role: 'owner', status: 'suspended' });
    expect((await removes(a.session, d.id)).status).toBe(200);
    expect(await membership(school, d.id)).toBeUndefined();
    for (const gone of [b, c, d]) expect((await request(app).get('/api/v1/auth/me').set(gone.session)).status).toBe(401);
    expect(await activeOwners(school)).toEqual([a.id]);
  });
});
