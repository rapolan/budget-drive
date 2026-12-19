/**
 * Safety checks for `npm run staging:seed` (feat/staging-env,
 * docs/OPERATIONS.md section 12). Pure functions, no database or module
 * side effects, so they run before anything connects and are unit-tested
 * (src/__tests__/stagingSeedGuard.test.ts).
 *
 * The seed writes fake data and its --reset DROPS THE WHOLE DATABASE
 * SCHEMA. It must be impossible to run against production (Postgres-live),
 * so four independent layers must all agree:
 *
 *  1. APP_ENV is exactly "staging" (production never sets it; unset means
 *     production - config/appEnv.ts).
 *  2. Inside Railway, RAILWAY_ENVIRONMENT_NAME (set by Railway itself, not
 *     by us) is "staging".
 *  3. PRODUCTION_DB_HOST is set (production's database host, or several,
 *     comma-separated) and no host this process would connect to (DB_HOST,
 *     PGHOST, DATABASE_URL) matches it.
 *  4. The database itself holds no school except the practice school
 *     (checked after connecting, before any write). Production holds a real
 *     school, so this refuses there even if 1-3 were all mis-set.
 */

/** The practice school's fixed slug - the only school the seed may find. */
export const PRACTICE_SCHOOL_SLUG = 'bdp-practice-school';

export const MIN_SEED_PASSWORD_LENGTH = 12;

export type Verdict = { ok: true } | { ok: false; reason: string };

type Env = Record<string, string | undefined>;

const norm = (v: string | undefined) => (v ?? '').trim().toLowerCase();

function hostOfUrl(url: string | undefined): string | null {
  if (!url || !url.trim()) return null;
  try {
    return norm(new URL(url.trim()).hostname);
  } catch {
    return null;
  }
}

/** Every database host this process could connect to, as the app and scripts resolve them. */
export function targetHosts(env: Env): string[] {
  const hosts = new Set<string>();
  hosts.add(norm(env.DB_HOST) || 'localhost');
  if (norm(env.PGHOST)) hosts.add(norm(env.PGHOST));
  const urlHost = hostOfUrl(env.DATABASE_URL);
  if (urlHost) hosts.add(urlHost);
  return [...hosts];
}

export function checkStagingEnv(env: Env): Verdict {
  const appEnv = norm(env.APP_ENV);
  if (appEnv !== 'staging') {
    return {
      ok: false,
      reason: `APP_ENV is ${appEnv ? `"${env.APP_ENV}"` : 'not set'}. The staging seed only runs where APP_ENV=staging (unset means production).`,
    };
  }
  const railwayEnv = norm(env.RAILWAY_ENVIRONMENT_NAME);
  if (railwayEnv && railwayEnv !== 'staging') {
    return {
      ok: false,
      reason: `RAILWAY_ENVIRONMENT_NAME is "${env.RAILWAY_ENVIRONMENT_NAME}". The staging seed only runs in Railway's "staging" environment.`,
    };
  }
  const production = (env.PRODUCTION_DB_HOST ?? '').split(',').map(norm).filter(Boolean);
  if (production.length === 0) {
    return {
      ok: false,
      reason: 'PRODUCTION_DB_HOST is not set. Set it to production\'s database host so the seed can prove it is not connected there.',
    };
  }
  const match = targetHosts(env).find((h) => production.includes(h));
  if (match) {
    return { ok: false, reason: `The database host "${match}" is listed in PRODUCTION_DB_HOST. This is production's database.` };
  }
  return { ok: true };
}

export interface DatabaseFacts {
  tenants: Array<{ name: string; slug: string }>;
}

export function checkStagingDatabase(facts: DatabaseFacts): Verdict {
  const others = facts.tenants.filter((t) => t.slug !== PRACTICE_SCHOOL_SLUG);
  if (others.length > 0) {
    return {
      ok: false,
      reason: `This database holds ${others.length === 1 ? 'a school' : 'schools'} the staging seed did not create (${others
        .map((t) => `"${t.name}"`)
        .join(', ')}). It only ever touches a database with no school but its own practice school.`,
    };
  }
  return { ok: true };
}

export function checkSeedPassword(password: string | undefined): Verdict {
  if (!password || password.length < MIN_SEED_PASSWORD_LENGTH) {
    return {
      ok: false,
      reason: `STAGING_SEED_PASSWORD must be set to at least ${MIN_SEED_PASSWORD_LENGTH} characters (the password for every test login).`,
    };
  }
  return { ok: true };
}

export interface WipeFacts extends DatabaseFacts {
  database: string;
  host: string;
  counts: { users: number; students: number; lessons: number; payments: number; googleConnections: number };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What --reset is about to delete, printed before it deletes anything. */
export function describeWipe(f: WipeFacts): string {
  const school = f.tenants.length ? f.tenants.map((t) => `"${t.name}"`).join(', ') : '(no school yet)';
  return [
    `About to WIPE database "${f.database}" on ${f.host} and load fresh practice data.`,
    `  School: ${school}`,
    `  Deletes: ${plural(f.counts.users, 'login')}, ${plural(f.counts.students, 'student')}, ${plural(f.counts.lessons, 'lesson')}, ${plural(
      f.counts.payments,
      'payment'
    )}, ${plural(f.counts.googleConnections, 'Google Calendar connection')} - and everything else in this database.`,
  ].join('\n');
}
