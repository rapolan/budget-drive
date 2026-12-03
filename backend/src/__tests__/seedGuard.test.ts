import { describe, it, expect } from 'vitest';
import path from 'path';
import { spawnSync } from 'child_process';
import { checkLocalSeedTarget } from '../../database/seedGuard';
import { isEmailConfigured, getEmailConfig } from '../config/email';

/**
 * chore/local-test-env (docs/OPERATIONS.md "Seeds refuse non-local
 * databases", docs/TESTING.md section 2.94): fake seed data must never reach
 * a real database. Every seeding entry point refuses - with a clear message
 * and a non-zero exit, before connecting - unless DB_HOST is this computer and
 * NODE_ENV is not production; the launcher also needs a bdp_local_ name.
 *
 * The process tests point DB_HOST at db.invalid (a name that can never
 * resolve - RFC 2606), so a guard that failed to stop the script would show a
 * connection error instead of the refusal message.
 */

const BACKEND = path.resolve(__dirname, '../..');

// Belt and braces for the process tests: even if a guard were missing, the
// script could only reach a closed local port and a database that does not
// exist - it can never write anywhere. (A first version of this test, run
// against the unguarded run-seed.js to prove it fails, wrote one seed row
// into the local database named in .env.test; that row was removed.)
const UNREACHABLE_DB = { DB_PORT: '9', DB_NAME: 'bdp_local_guard_test_never_created' };

function runScript(args: string[], env: Record<string, string>) {
  const result = spawnSync(process.execPath, args, {
    cwd: BACKEND,
    env: { ...process.env, ...UNREACHABLE_DB, ...env },
    encoding: 'utf8',
    timeout: 60000,
  });
  return { code: result.status, output: `${result.stdout}\n${result.stderr}` };
}

describe('checkLocalSeedTarget', () => {
  it('allows localhost, 127.0.0.1, ::1 and an unset host', () => {
    for (const DB_HOST of ['localhost', '127.0.0.1', '::1', 'LOCALHOST', undefined]) {
      expect(checkLocalSeedTarget({ DB_HOST, NODE_ENV: 'development' })).toEqual({ ok: true });
    }
  });

  it('refuses a non-local host (Railway or any other server)', () => {
    for (const DB_HOST of ['postgres.railway.internal', 'something.proxy.rlwy.net', '10.0.0.5', 'db.example.com']) {
      const verdict = checkLocalSeedTarget({ DB_HOST, NODE_ENV: 'development' });
      expect(verdict.ok).toBe(false);
      expect(verdict.ok === false && verdict.reason).toMatch(/DB_HOST/);
    }
  });

  it('refuses NODE_ENV=production even on localhost', () => {
    const verdict = checkLocalSeedTarget({ DB_HOST: 'localhost', NODE_ENV: 'production' });
    expect(verdict.ok).toBe(false);
    expect(verdict.ok === false && verdict.reason).toMatch(/production/);
  });

  it('with requireLocalPrefix, only bdp_local_ databases are allowed', () => {
    expect(checkLocalSeedTarget({ DB_HOST: 'localhost', DB_NAME: 'driving_school' }, { requireLocalPrefix: true }).ok).toBe(false);
    expect(checkLocalSeedTarget({ DB_HOST: 'localhost', DB_NAME: 'bdp_local_test' }, { requireLocalPrefix: true })).toEqual({ ok: true });
  });
});

describe('seeding entry points refuse before connecting', () => {
  const entryPoints: Array<[string, string[]]> = [
    ['npm run seed (database/run-seed.js)', ['database/run-seed.js']],
    ['full test data (src/scripts/seedLocalTestData.ts)', ['-r', 'ts-node/register/transpile-only', 'src/scripts/seedLocalTestData.ts']],
    ['npm run local-env (tools/local-env.js)', ['tools/local-env.js']],
  ];

  for (const [name, args] of entryPoints) {
    it(`${name}: refuses a non-local DB_HOST`, () => {
      const { code, output } = runScript(args, { DB_HOST: 'db.invalid', NODE_ENV: 'development' });
      expect(code).not.toBe(0);
      expect(output).toMatch(/REFUSED/);
      expect(output).toMatch(/DB_HOST is "db\.invalid"/);
      expect(output).not.toMatch(/ENOTFOUND|getaddrinfo|Connected to database/);
    });

    it(`${name}: refuses NODE_ENV=production`, () => {
      const { code, output } = runScript(args, { DB_HOST: 'localhost', NODE_ENV: 'production' });
      expect(code).not.toBe(0);
      expect(output).toMatch(/REFUSED/);
      expect(output).toMatch(/production/);
      expect(output).not.toMatch(/ECONNREFUSED|Connected to database/);
    });
  }
});

describe('isEmailConfigured (startup "Email: OFF" line)', () => {
  it('is false without SMTP credentials and true with host, user and password', () => {
    const base = { ...getEmailConfig(), host: 'smtp.example.com' };
    expect(isEmailConfigured({ ...base, auth: { user: '', pass: '' } })).toBe(false);
    expect(isEmailConfigured({ ...base, auth: { user: 'someone@example.com', pass: '' } })).toBe(false);
    expect(isEmailConfigured({ ...base, auth: { user: 'someone@example.com', pass: 'x' } })).toBe(true);
    // No host: off, even with credentials (see emailOffSafe.test.ts).
    expect(isEmailConfigured({ ...base, host: '', auth: { user: 'someone@example.com', pass: 'x' } })).toBe(false);
  });
});
