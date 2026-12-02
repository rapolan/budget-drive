/**
 * Seed guard (chore/local-test-env, docs/OPERATIONS.md "Seeds refuse
 * non-local databases").
 *
 * Seed data is FAKE data. It must never be written into a real database
 * (Railway or any other server). Every seeding entry point calls
 * assertLocalSeedTarget() FIRST, before it opens a database connection:
 *   - database/run-seed.js            (npm run seed)
 *   - src/scripts/seedLocalTestData.ts (the full fake-data set)
 *   - tools/local-env.js              (npm run local-env, with requireLocalPrefix)
 *
 * Allowed only when ALL of these hold:
 *   - DB_HOST is localhost, 127.0.0.1 or ::1 (unset means localhost - the
 *     same default the seed runner and the app use);
 *   - NODE_ENV is not 'production';
 *   - with requireLocalPrefix: DB_NAME starts with 'bdp_local_'.
 *
 * Plain CommonJS on purpose: run-seed.js uses it without a TypeScript build.
 */

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];
const LOCAL_DB_PREFIX = 'bdp_local_';

/**
 * @param {Record<string, string | undefined>} env
 * @param {{ requireLocalPrefix?: boolean }} [options]
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
function checkLocalSeedTarget(env, options = {}) {
  const host = (env.DB_HOST === undefined || env.DB_HOST === '' ? 'localhost' : env.DB_HOST).trim().toLowerCase();
  if (!LOCAL_HOSTS.includes(host)) {
    return {
      ok: false,
      reason: `DB_HOST is "${env.DB_HOST}". Seed data may only be written to a database on this computer (localhost, 127.0.0.1 or ::1).`,
    };
  }
  if ((env.NODE_ENV || '').trim().toLowerCase() === 'production') {
    return { ok: false, reason: 'NODE_ENV is "production". Seed data is never written in production.' };
  }
  if (options.requireLocalPrefix) {
    const name = env.DB_NAME || '';
    if (!name.startsWith(LOCAL_DB_PREFIX)) {
      return {
        ok: false,
        reason: `DB_NAME is "${name}". The local test environment only uses databases whose name starts with "${LOCAL_DB_PREFIX}".`,
      };
    }
  }
  return { ok: true };
}

/**
 * Exits the process (code 1) with a clear message when the target is not a
 * local database. Call it before connecting to anything.
 */
function assertLocalSeedTarget(env, options = {}, scriptName = 'seed') {
  const verdict = checkLocalSeedTarget(env, options);
  if (!verdict.ok) {
    console.error(`\n❌ REFUSED (${scriptName}): ${verdict.reason}`);
    console.error('   Nothing was written. Point DB_HOST/DB_NAME at a local throwaway database and try again.\n');
    process.exit(1);
  }
}

module.exports = { checkLocalSeedTarget, assertLocalSeedTarget, LOCAL_DB_PREFIX, LOCAL_HOSTS };
