import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

/**
 * All real-database test files run at the same time on one database. One that
 * locks a whole table there makes the others wait, or ends in "deadlock
 * detected" in a file that did nothing wrong (docs/TESTING.md section 1.10).
 * This reads the test files and refuses that. It needs no database.
 */
const LOCKS: Array<[string, RegExp]> = [
  ['ALTER TABLE', /\bALTER\s+TABLE\b/i],
  ['a trigger', /\b(CREATE(\s+OR\s+REPLACE)?(\s+CONSTRAINT)?|DROP|ALTER)\s+TRIGGER\b/i],
  ['TRUNCATE', /\bTRUNCATE\s+(?!(is|ON|on|and|or|all|fails?)\b)(TABLE\s+)?["$a-z_]/],
  ['LOCK TABLE', /\bLOCK\s+(TABLE\s+)?["$a-z_]+[^\n]*\bMODE\b|\bLOCK\s+TABLE\s+["$a-z_]/],
  ['an index', /\b(CREATE(\s+UNIQUE)?|DROP)\s+INDEX\b|\bREINDEX\s+(TABLE|INDEX)\b/i],
  // Not after "'; ": that is a test that types it into a search box.
  ['CREATE or DROP TABLE', /(?<!'; )\b(CREATE(\s+UNLOGGED)?|DROP)\s+TABLE\b/i],
  ['VACUUM FULL or CLUSTER', /\bVACUUM\s*\(?\s*FULL\b|\bCLUSTER\s+["$a-z_]/],
  ["a migration's own SQL", /\b\d{3}_\w+\.sql\b/],
];
// Connects to the shared database, also when the file has one of its own as well.
const SHARED = /connectionString:\s*(process\.env\.)?TEST_DATABASE_URL|(parseDbUrl|new URL)\(\s*(process\.env\.)?TEST_DATABASE_URL/;

/** The code without its comments: text about a lock locks nothing. */
const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')).replace(/(^|\s)\/\/.*$/gm, '$1');

/** What is wrong with a test file, one line for each statement. */
function lockProblems(file: string, code: string): string[] {
  // A fixture gets its connection from the file that uses it, which can be the shared one.
  const run = withoutComments(code);
  const shared = SHARED.test(run) || (run.includes('TEST_DATABASE_URL') && !run.includes('await ownDatabase()')) ||
    (file.startsWith('fixtures/') && file !== 'fixtures/ownDatabase.ts');
  if (!shared) return [];
  return run.split('\n').flatMap((line, n) =>
    LOCKS.filter(([, pattern]) => pattern.test(line)).map(([what]) =>
      `${file}:${n + 1} uses ${what} on the database that all test files share. That locks a whole table while other tests run. ` +
      'Give this file its own database (fixtures/ownDatabase.ts), or use withoutTriggers (fixtures/removePayments.ts) to delete from an append-only table.'
    ));
}

const files = (readdirSync(__dirname, { recursive: true }) as string[]).map((f) => f.split(path.sep).join('/'))
  .filter((f) => f.endsWith('.ts') && f !== 'testTableLocks.test.ts');
const read = (f: string) => readFileSync(path.join(__dirname, f), 'utf8');

describe('no test locks a table that other test files are using', () => {
  it('none of the files here does', () => {
    expect(files.filter((f) => SHARED.test(read(f))).length).toBeGreaterThan(50);
    expect(files.flatMap((f) => lockProblems(f, read(f)))).toEqual([]);
  });

  const onShared = (sql: string) => `const pool = new Pool({ connectionString: TEST_DATABASE_URL });\nawait pool.query(\`${sql}\`);`;
  it.each([
    'ALTER TABLE fee_flags ALTER COLUMN payee DROP NOT NULL', 'ALTER TABLE ${table} DISABLE TRIGGER USER', 'alter table payments add constraint c check (true)',
    'ALTER TABLE payments DROP CONSTRAINT ${name}', 'CREATE TRIGGER t BEFORE INSERT ON audit_log', 'CREATE CONSTRAINT TRIGGER t AFTER INSERT ON lessons',
    'CREATE OR REPLACE TRIGGER t BEFORE INSERT ON lessons', 'DROP TRIGGER IF EXISTS t ON audit_log', 'TRUNCATE lesson_note_versions', 'TRUNCATE TABLE students, payments',
    'LOCK TABLE lessons IN EXCLUSIVE MODE', 'LOCK lessons IN SHARE MODE', 'CREATE UNIQUE INDEX i ON lessons (id)', 'DROP TABLE lessons', 'VACUUM FULL lessons',
  ])('refused on the shared database: %s', (sql) => {
    const problems = lockProblems('new.test.ts', onShared(sql));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^new\.test\.ts:2 uses .*fixtures\/ownDatabase\.ts/);
    // The same in its own database, and in a comment, is fine.
    expect(lockProblems('new.test.ts', onShared(sql).replace('TEST_DATABASE_URL', 'own.url'))).toEqual([]);
    expect(lockProblems('new.test.ts', `parseDbUrl(TEST_DATABASE_URL!);\n// ${sql}\n/* ${sql} */`)).toEqual([]);
    // A fixture may be used by any file.
    expect(lockProblems('fixtures/new.ts', `await pool.query(\`${sql}\`);`)).toHaveLength(1);
  });

  it('refused on the shared database: a migration file, which may touch every row or table', () => {
    expect(lockProblems('new.test.ts', "readFileSync('../../database/migrations/014_fee_flag_payee.sql');\nparseDbUrl(TEST_DATABASE_URL!);")).toHaveLength(1);
  });

  it.each(['SELECT 1 FROM fee_flags FOR UPDATE', 'DELETE FROM lessons WHERE tenant_id = $1', "SET LOCAL session_replication_role = 'replica'", 'SELECT pg_advisory_xact_lock(1)'])(
    'allowed: %s', (sql) => { expect(lockProblems('new.test.ts', onShared(sql))).toEqual([]); });
});
