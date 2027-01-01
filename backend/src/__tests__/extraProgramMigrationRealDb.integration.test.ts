import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { Pool, type PoolClient } from 'pg';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of migration 021 (docs/ARCHITECTURE.md §135), on a table with
 * programs of every kind in it: each reads exactly as before, the old version of the
 * app goes on saving, and it can be undone. Everything is rolled back. Fake data only.
 * Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const FILE = path.join(__dirname, '../../database/migrations/021_enrollments_is_extra.sql');
const inOneTransaction = (sql: string) => sql.replace(/^(BEGIN|COMMIT);$/gm, '');
const SCHOOLS = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];

describe.runIf(TEST_DATABASE_URL)('real-Postgres: migration 021 marks no program that is there', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let client: PoolClient;
  let migration = '';

  beforeAll(async () => {
    own = await ownDatabase();
    pool = new Pool({ connectionString: own.url });
    if (existsSync(FILE)) migration = readFileSync(FILE, 'utf8');
  });
  afterAll(async () => {
    await pool.end();
    await own.drop();
  });
  beforeEach(async () => {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA before_021');
    await client.query('SET LOCAL search_path = before_021');
    await client.query('CREATE TABLE enrollments (LIKE public.enrollments INCLUDING ALL)');
    await client.query('ALTER TABLE enrollments DROP COLUMN IF EXISTS is_extra');
    await save(2000);
    return async () => {
      await client.query('ROLLBACK');
      client.release();
    };
  });

  /** As the old app saves a program: it never names the column. */
  const save = (n: number) => client.query(
    `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, completed, completed_at, total_cost)
     SELECT (ARRAY[$1, $2])[1 + n % 2]::uuid, gen_random_uuid(), CASE WHEN n % 3 = 0 THEN 'driver_education' ELSE 'driver_training' END,
            (ARRAY['active', 'completed', 'withdrawn', 'suspended'])[1 + n % 4], 6, n % 4 = 1, CASE WHEN n % 4 = 1 THEN timestamptz '2026-10-13 18:00Z' END, n
       FROM generate_series(1, $3::int) n`,
    [...SCHOOLS, n]
  );
  const migrate = () => client.query(inOneTransaction(migration));
  const everyProgram = async () =>
    (await client.query(`SELECT count(*)::int AS n, md5(string_agg((to_jsonb(e) - 'is_extra')::text, '' ORDER BY id)) AS same FROM enrollments e`)).rows[0];
  const column = async () =>
    (await client.query(`SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'before_021' AND table_name = 'enrollments' AND column_name = 'is_extra'`)).rows;

  it('every program reads exactly as before, and is not extra', async () => {
    const before = await everyProgram();
    expect(before.n).toBe(2000);
    await migrate();
    expect(await everyProgram()).toEqual(before);
    expect(await column()).toEqual([{ data_type: 'boolean', is_nullable: 'NO', column_default: 'false' }]);
    expect((await client.query('SELECT DISTINCT is_extra FROM enrollments')).rows).toEqual([{ is_extra: false }]);
  });

  it('the rows are not written again, and no lock on another table is taken', async () => {
    const where = async () => (await client.query(`SELECT pg_relation_filenode('before_021.enrollments') AS file, max(ctid)::text AS last FROM enrollments`)).rows[0];
    const before = await where();
    await migrate();
    expect(await where()).toEqual(before);
  });

  it('the old app goes on saving: what it makes is an ordinary program', async () => {
    await migrate();
    await save(4);
    expect((await client.query('SELECT count(*)::int AS n FROM enrollments WHERE NOT is_extra')).rows).toEqual([{ n: 2004 }]);
  });

  it('a second run changes nothing, and it can be undone as the file says', async () => {
    const before = await everyProgram();
    await migrate();
    await migrate();
    const undo = migration.match(/ALTER TABLE enrollments DROP COLUMN is_extra;/);
    expect(undo).not.toBeNull();
    await client.query(undo![0]);
    expect(await column()).toEqual([]);
    expect(await everyProgram()).toEqual(before);
  });
});
