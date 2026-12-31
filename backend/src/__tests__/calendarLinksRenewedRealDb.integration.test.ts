import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';
import { teamSchools, type TeamPerson } from './fixtures/teamSchools';

/**
 * Real-Postgres proof of migration 020 (docs/ARCHITECTURE.md §93): every
 * calendar link is cleared, and nothing else changes. In a database of its own
 * (docs/TESTING.md §1.10). Fake data only. Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const FILE = path.join(__dirname, '../../database/migrations/020_renew_calendar_links.sql');
const API = '/api/v1';

describe.runIf(TEST_DATABASE_URL)('real-Postgres: migration 020 clears every calendar link', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let app: import('express').Express;
  let appPool: Pool;
  let make: ReturnType<typeof teamSchools>;

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url));
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default as unknown as Pool;
    pool = new Pool({ connectionString: own.url });
    make = teamSchools(pool);
  });
  afterAll(async () => {
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  const migrate = async () => {
    expect(existsSync(FILE)).toBe(true);
    await pool.query(readFileSync(FILE, 'utf8'));
  };
  /** Every row of every table as text, without the link itself. */
  const everything = async () => {
    const { rows: tables } = await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
    const all: Record<string, string[]> = {};
    for (const { tablename } of tables) {
      const { rows } = await pool.query(`SELECT (to_jsonb(t) - 'calendar_feed_token')::text AS line FROM public."${tablename}" t ORDER BY 1`);
      all[tablename] = rows.map((r) => r.line);
    }
    return all;
  };
  const links = async () => (await pool.query('SELECT calendar_feed_token AS link FROM instructors')).rows.map((r) => r.link);

  it('an empty database: nothing to do', async () => {
    await migrate();
    expect(await links()).toEqual([]);
  });

  it('all links are gone, every other value stays, and a new link can be made', async () => {
    const logins: Array<{ id: string; person: TeamPerson; school: string; old: string }> = [];
    const setup = async (person: TeamPerson, school: string, id: string) => {
      const res = await request(app).post(`${API}/calendar-feed/feed/setup/${id}`).set(await make.session(person, school));
      expect(res.status).toBe(200);
      return new URL(res.body.feedUrl).pathname;
    };
    for (let n = 0; n < 2; n++) {
      const school = await make.school();
      const id = await make.instructor(school);
      const person = await make.person(school, 'instructor', id);
      logins.push({ id, person, school, old: await setup(person, school, id) });
      await make.instructor(school); // one without a link
    }
    expect((await links()).filter(Boolean)).toHaveLength(2);
    for (const { old } of logins) expect((await request(app).get(old)).status).toBe(200);

    const before = await everything();
    await migrate();

    expect(await links()).toEqual([null, null, null, null]);
    expect(await everything()).toEqual(before); // also updated_at
    for (const { id, person, school, old } of logins) {
      expect((await request(app).get(old)).status).toBe(404);
      const fresh = await setup(person, school, id);
      expect(fresh).not.toBe(old);
      expect((await request(app).get(fresh)).status).toBe(200);
      expect((await request(app).get(old)).status).toBe(404);
    }
  });

  it('afterwards a change of an instructor still gets its date', async () => {
    const id = await make.instructor(await make.school());
    const at = async () => (await pool.query('SELECT updated_at FROM instructors WHERE id = $1', [id])).rows[0].updated_at as Date;
    const before = await at();
    await migrate();
    await pool.query(`UPDATE instructors SET phone = '555-0199' WHERE id = $1`, [id]);
    expect((await at()).getTime()).toBeGreaterThan(before.getTime());
  });
});
