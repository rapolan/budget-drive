import { describe, it, expect } from 'vitest';
import {
  checkStagingEnv,
  checkStagingDatabase,
  checkSeedPassword,
  describeWipe,
  PRACTICE_SCHOOL_SLUG,
} from '../scripts/stagingSeedGuard';

// npm run staging:seed (feat/staging-env, docs/OPERATIONS.md section 12). Fake
// data and the --reset wipe must be impossible against production: every
// layer below refuses on its own.

const PROD_HOST = 'postgres-abcd.railway.internal';
const okEnv = {
  APP_ENV: 'staging',
  DB_HOST: 'postgres-staging.railway.internal',
  PRODUCTION_DB_HOST: PROD_HOST,
};

describe('checkStagingEnv - who may run the staging seed', () => {
  it('allows APP_ENV=staging on a host that is not production', () => {
    expect(checkStagingEnv(okEnv)).toEqual({ ok: true });
  });

  it('refuses when APP_ENV is unset (production behaviour)', () => {
    const { APP_ENV: _unset, ...env } = okEnv;
    const v = checkStagingEnv(env);
    expect(v.ok).toBe(false);
    expect(!v.ok && v.reason).toMatch(/APP_ENV/);
  });

  it('refuses APP_ENV=production, development or a typo', () => {
    for (const value of ['production', 'development', 'stagin', '']) {
      expect(checkStagingEnv({ ...okEnv, APP_ENV: value }).ok).toBe(false);
    }
  });

  it('refuses inside a Railway environment that is not "staging", even with APP_ENV=staging', () => {
    const v = checkStagingEnv({ ...okEnv, RAILWAY_ENVIRONMENT_NAME: 'production' });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.reason).toMatch(/RAILWAY_ENVIRONMENT_NAME/);
    expect(checkStagingEnv({ ...okEnv, RAILWAY_ENVIRONMENT_NAME: 'staging' }).ok).toBe(true);
  });

  it('refuses when PRODUCTION_DB_HOST is not set (the check must be explicit)', () => {
    const { PRODUCTION_DB_HOST: _unset, ...env } = okEnv;
    const v = checkStagingEnv(env);
    expect(v.ok).toBe(false);
    expect(!v.ok && v.reason).toMatch(/PRODUCTION_DB_HOST/);
    expect(checkStagingEnv({ ...okEnv, PRODUCTION_DB_HOST: '  ' }).ok).toBe(false);
  });

  it('refuses when DB_HOST is production\'s host (ignoring case and spaces)', () => {
    expect(checkStagingEnv({ ...okEnv, DB_HOST: PROD_HOST }).ok).toBe(false);
    expect(checkStagingEnv({ ...okEnv, DB_HOST: ` ${PROD_HOST.toUpperCase()} ` }).ok).toBe(false);
  });

  it('refuses when PGHOST or the DATABASE_URL host is production\'s, even if DB_HOST is not', () => {
    expect(checkStagingEnv({ ...okEnv, PGHOST: PROD_HOST }).ok).toBe(false);
    expect(checkStagingEnv({ ...okEnv, DATABASE_URL: `postgresql://u:p@${PROD_HOST}:5432/railway` }).ok).toBe(false);
  });

  it('accepts a comma-separated PRODUCTION_DB_HOST list (private and public host)', () => {
    const list = `${PROD_HOST}, shinkansen.proxy.rlwy.net`;
    expect(checkStagingEnv({ ...okEnv, PRODUCTION_DB_HOST: list }).ok).toBe(true);
    expect(checkStagingEnv({ ...okEnv, PRODUCTION_DB_HOST: list, DB_HOST: 'shinkansen.proxy.rlwy.net' }).ok).toBe(false);
  });

  it('treats an unset DB_HOST as localhost (the app\'s own default)', () => {
    const { DB_HOST: _unset, ...env } = okEnv;
    expect(checkStagingEnv(env).ok).toBe(true);
    expect(checkStagingEnv({ ...env, PRODUCTION_DB_HOST: 'localhost' }).ok).toBe(false);
  });
});

describe('checkStagingDatabase - what is in the database', () => {
  it('allows an empty database', () => {
    expect(checkStagingDatabase({ tenants: [] })).toEqual({ ok: true });
  });

  it('allows a database holding only the practice school', () => {
    expect(checkStagingDatabase({ tenants: [{ name: 'Practice', slug: PRACTICE_SCHOOL_SLUG }] }).ok).toBe(true);
  });

  it('refuses when any other school is present (production has a real one) and names it', () => {
    const v = checkStagingDatabase({
      tenants: [
        { name: 'Practice', slug: PRACTICE_SCHOOL_SLUG },
        { name: 'Budget Driving School', slug: 'budget-driving-school' },
      ],
    });
    expect(v.ok).toBe(false);
    expect(!v.ok && v.reason).toContain('Budget Driving School');
  });
});

describe('checkSeedPassword', () => {
  it('requires STAGING_SEED_PASSWORD of at least 12 characters', () => {
    expect(checkSeedPassword(undefined).ok).toBe(false);
    expect(checkSeedPassword('short').ok).toBe(false);
    expect(checkSeedPassword('long-enough-pass').ok).toBe(true);
  });
});

describe('describeWipe', () => {
  it('lists the school and the counts it is about to delete', () => {
    const text = describeWipe({
      database: 'railway',
      host: 'postgres-staging.railway.internal',
      tenants: [{ name: 'Practice Driving School (TEST)', slug: PRACTICE_SCHOOL_SLUG }],
      counts: { users: 8, students: 11, lessons: 30, payments: 12, googleConnections: 1 },
    });
    expect(text).toContain('Practice Driving School (TEST)');
    expect(text).toContain('postgres-staging.railway.internal');
    expect(text).toMatch(/11 students/);
    expect(text).toMatch(/1 Google Calendar connection/);
  });
});
