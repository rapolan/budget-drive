import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { Pool, type PoolClient } from 'pg';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of migration 018 (docs/ARCHITECTURE.md §72): what the
 * table of note versions is filled with, once, from audit_log and the lessons.
 * Each test runs the file itself in a schema of its own, on tables made like
 * the real ones, and rolls everything back. Fake data only. Gated behind
 * TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const FILE = path.join(__dirname, '../../database/migrations/018_lesson_note_versions.sql');
const inOneTransaction = (sql: string) => sql.replace(/^(BEGIN|COMMIT);$/gm, '');

const SCHOOL = '00000000-0000-4000-8000-000000000001';
const OTHER_SCHOOL = '00000000-0000-4000-8000-000000000002';
const WRITER = '00000000-0000-4000-8000-0000000000aa';

describe.runIf(TEST_DATABASE_URL)('real-Postgres: migration 018 fills the versions once', () => {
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
    await client.query("SET LOCAL timezone = 'UTC'");
    await client.query('CREATE SCHEMA before_018');
    await client.query('SET LOCAL search_path = before_018');
    for (const table of ['lessons', 'audit_log', 'schema_migrations']) {
      await client.query(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING INDEXES)`);
    }
    return async () => {
      await client.query('ROLLBACK');
      client.release();
    };
  });

  let hour = 0;
  async function lesson(note: string | null, { school = SCHOOL, updated = note === null ? null : '2026-12-20T10:00:00Z' }: { school?: string; updated?: string | null } = {}) {
    const { rows } = await client.query(
      `INSERT INTO lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, instructor_note, instructor_note_updated_at)
       VALUES ($1, gen_random_uuid(), gen_random_uuid(), '2026-12-01', '09:00', '11:00', 120, 'behind_wheel', 100, 'completed', $2, $3) RETURNING id`,
      [school, note, updated]
    );
    return rows[0].id as string;
  }
  async function line(id: string, before: string | null, after: string | null, { school = SCHOOL, by = WRITER as string | null } = {}) {
    await client.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, action, subject_type, subject_id, old_value, new_value, created_at)
       VALUES ($1, $2, 'lesson.instructor_note', 'lesson', $3, $4, $5, timestamptz '2026-12-01 08:00Z' + make_interval(hours => $6))`,
      [school, by, id, JSON.stringify({ instructorNote: before }), JSON.stringify({ instructorNote: after }), ++hour]
    );
  }
  const migrate = () => client.query(inOneTransaction(migration));
  const versions = async (id: string) =>
    (await client.query('SELECT version, note, written_by, written_at IS NOT NULL AS dated FROM lesson_note_versions WHERE lesson_id = $1 ORDER BY version', [id])).rows;
  const count = async () => (await client.query('SELECT count(*)::int AS n FROM lesson_note_versions')).rows[0].n as number;

  it('an empty database, and lessons without a note: nothing', async () => {
    await migrate();
    expect(await count()).toBe(0);
  });

  it('no version for a lesson that never had a note', async () => {
    const id = await lesson(null);
    await migrate();
    expect(await versions(id)).toEqual([]);
  });

  it('one note with its line: one version, with who and when', async () => {
    const id = await lesson('Mirrors');
    await line(id, null, 'Mirrors');
    await migrate();
    expect(await versions(id)).toEqual([{ version: 1, note: 'Mirrors', written_by: WRITER, dated: true }]);
  });

  it('a note without a line: one version from the lesson, without a name', async () => {
    const id = await lesson('From before the logbook');
    await migrate();
    expect(await versions(id)).toEqual([{ version: 1, note: 'From before the logbook', written_by: null, dated: true }]);
    const at = (await client.query('SELECT written_at FROM lesson_note_versions WHERE lesson_id = $1', [id])).rows[0].written_at as Date;
    expect(at.toISOString()).toBe('2026-12-20T10:00:00.000Z');
  });

  it('a note without a line and without a date: the date stays empty, not made up', async () => {
    const id = await lesson('Undated', { updated: null });
    await migrate();
    expect(await versions(id)).toEqual([{ version: 1, note: 'Undated', written_by: null, dated: false }]);
  });

  it('several, one cleared in between, one saved twice, and back to an old text', async () => {
    const id = await lesson('A');
    await line(id, null, 'A');
    await line(id, 'A', 'A'); // the old app logged this too
    await line(id, 'A', null);
    await line(id, null, 'B');
    await line(id, 'B', 'A');
    await migrate();
    expect((await versions(id)).map((v) => [v.version, v.note])).toEqual([[1, 'A'], [2, null], [3, 'B'], [4, 'A']]);
  });

  it('cleared at the end: the newest is "cleared", as on the lesson', async () => {
    const id = await lesson(null);
    await line(id, null, 'A');
    await line(id, 'A', null);
    await migrate();
    expect((await versions(id)).map((v) => v.note)).toEqual(['A', null]);
  });

  it('a line for clearing what was never there is no version', async () => {
    const id = await lesson(null);
    await line(id, null, null);
    await migrate();
    expect(await versions(id)).toEqual([]);
  });

  it('a text from before the first line is kept too, without a name', async () => {
    const id = await lesson('second');
    await line(id, 'first', 'second');
    await migrate();
    expect(await versions(id)).toEqual([
      { version: 1, note: 'first', written_by: null, dated: false },
      { version: 2, note: 'second', written_by: WRITER, dated: true },
    ]);
  });

  it.each([['another text', 'changed by hand'], ['none', null]])('the lesson has %s than the last line: the lesson\'s own is the newest', async (_what, own) => {
    const id = await lesson(own);
    await line(id, null, 'logged');
    await migrate();
    expect((await versions(id)).map((v) => v.note)).toEqual(['logged', own]);
  });

  it('a deleted user: the version stays, with their id', async () => {
    const gone = '00000000-0000-4000-8000-00000000dead';
    const id = await lesson('Mirrors');
    await line(id, null, 'Mirrors', { by: gone });
    await migrate();
    expect(await versions(id)).toMatchObject([{ note: 'Mirrors', written_by: gone }]);
  });

  it('a deleted lesson, another school\'s line, another kind of line, and a line of the new app: skipped', async () => {
    const id = await lesson('Mirrors');
    await line(id, null, 'Mirrors');
    await line(id, 'Mirrors', 'Not theirs', { school: OTHER_SCHOOL });
    await line('00000000-0000-4000-8000-00000000beef', null, 'Lesson is gone');
    await client.query(
      `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, new_value) VALUES
         ($1, 'lesson.completed', 'lesson', $2, '{"instructorNote":"no"}'), ($1, 'lesson.instructor_note', 'lesson', $2, '{"change":"cleared","version":2}')`,
      [SCHOOL, id]
    );
    await migrate();
    expect(await count()).toBe(1);
    expect((await versions(id)).map((v) => v.note)).toEqual(['Mirrors']);
  });

  it('many lessons at once: every newest version is the lesson\'s own, no text twice in a row, and nothing else changed', async () => {
    await client.query(
      `INSERT INTO lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, instructor_note, instructor_note_updated_at)
       SELECT CASE WHEN n % 2 = 0 THEN $1::uuid ELSE $2::uuid END, gen_random_uuid(), gen_random_uuid(), '2026-12-01', '09:00', '11:00', 120, 'behind_wheel', 100, 'completed',
              CASE n % 4 WHEN 0 THEN NULL ELSE 'note ' || n END, now()
         FROM generate_series(1, 4000) n`,
      [SCHOOL, OTHER_SCHOOL]
    );
    await client.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, action, subject_type, subject_id, old_value, new_value, created_at)
       SELECT l.tenant_id, $1, 'lesson.instructor_note', 'lesson', l.id, jsonb_build_object('instructorNote', CASE WHEN step > 1 THEN 'step ' || (step - 1) END),
              jsonb_build_object('instructorNote', CASE WHEN step = 3 THEN l.instructor_note ELSE 'step ' || step END), now() + make_interval(secs => step)
         FROM lessons l, generate_series(1, 3) step WHERE hashtext(l.id::text) % 2 = 0`,
      [WRITER]
    );
    const everything = async () => (await client.query(
      `SELECT (SELECT md5(string_agg(l::text, '' ORDER BY id)) FROM lessons l) AS lessons, (SELECT md5(string_agg(a::text, '' ORDER BY id)) FROM audit_log a) AS lines`
    )).rows[0];
    const before = await everything();
    await migrate();
    expect(await everything()).toEqual(before);
    const { rows } = await client.query(
      `SELECT count(*) FILTER (WHERE newest IS DISTINCT FROM l.instructor_note)::int AS wrong, count(newest)::int AS notes
         FROM lessons l LEFT JOIN LATERAL (SELECT note AS newest FROM lesson_note_versions v WHERE v.lesson_id = l.id AND v.tenant_id = l.tenant_id ORDER BY version DESC LIMIT 1) v ON true`
    );
    expect(rows[0]).toEqual({ wrong: 0, notes: 3000 });
    const twice = await client.query(
      `SELECT 1 FROM lesson_note_versions a JOIN lesson_note_versions b ON b.lesson_id = a.lesson_id AND b.version = a.version + 1 AND b.note IS NOT DISTINCT FROM a.note`
    );
    expect(twice.rows).toEqual([]);
  });

  it('run by hand a second time it refuses, and changes nothing', async () => {
    const id = await lesson('Mirrors');
    await migrate();
    await client.query('SAVEPOINT again');
    await expect(migrate()).rejects.toThrow(/already exists/);
    await client.query('ROLLBACK TO SAVEPOINT again');
    expect(await versions(id)).toHaveLength(1);
  });

  it('its rollback note takes it off again, and it can be put back', async () => {
    const id = await lesson('Mirrors');
    const rollback = migration.slice(migration.indexOf('-- Rollback note')).split('\n').filter((l) => /^-- {3}\S/.test(l)).map((l) => l.replace(/^--\s+/, '')).join('\n');
    expect(rollback).toContain('DROP TABLE');
    await migrate();
    await client.query(inOneTransaction(rollback));
    expect((await client.query(`SELECT to_regclass('lesson_note_versions') AS t, to_regproc('lesson_note_versions_guard') AS f`)).rows[0]).toEqual({ t: null, f: null });
    expect((await client.query('SELECT instructor_note FROM lessons WHERE id = $1', [id])).rows[0].instructor_note).toBe('Mirrors');
    await migrate();
    expect(await versions(id)).toHaveLength(1);
  });

  it('adds one table and one function, and only its foreign key to lessons', () => {
    const statements = migration.replace(/^\s*--.*$/gm, '');
    expect(statements.match(/CREATE (TABLE|FUNCTION|INDEX|UNIQUE INDEX|TYPE)/g)).toEqual(['CREATE TABLE', 'CREATE FUNCTION']);
    expect(statements).not.toMatch(/ALTER TABLE|UPDATE lessons|DROP /);
  });
});
