/**
 * Which copy of the app this is (feat/staging-env, docs/ARCHITECTURE.md
 * section 88): APP_ENV = production | staging | development.
 *
 * Unset, empty or unrecognised means PRODUCTION, so production never needs
 * the variable and a typo can never switch staging behaviour on. Read at
 * call time (not once at import), so tests can set it per case.
 *
 * Staging only: Google Calendar titles start with "[TEST] " and the
 * staging seed (src/scripts/stagingSeed.ts) may run.
 */

export type AppEnv = 'production' | 'staging' | 'development';

export const TEST_PREFIX = '[TEST] ';

export function resolveAppEnv(raw: string | undefined): AppEnv {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'staging' || value === 'development') return value;
  return 'production';
}

export function getAppEnv(): AppEnv {
  return resolveAppEnv(process.env.APP_ENV);
}

export function isStaging(): boolean {
  return getAppEnv() === 'staging';
}

/** A title as it should appear in an outside system (Google Calendar): "[TEST] " first in staging, once. */
export function testPrefixed(title: string): string {
  if (!isStaging() || title.startsWith(TEST_PREFIX)) return title;
  return `${TEST_PREFIX}${title}`;
}
