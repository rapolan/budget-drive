/**
 * Which copy of the app this build is (feat/staging-env, docs/ARCHITECTURE.md
 * section 88): VITE_APP_ENV, fixed at build time. Only "staging" changes
 * anything (the TEST banner and "[TEST]" in the tab title); unset, empty or
 * anything else is production. Read at call time so tests can switch it.
 */

export const TEST_TITLE_PREFIX = '[TEST] ';

export function isStagingBuild(): boolean {
  return String(import.meta.env.VITE_APP_ENV ?? '').trim().toLowerCase() === 'staging';
}

/** The tab title as it should be shown: "[TEST] " first in the staging build, once. */
export function withEnvTitle(title: string): string {
  if (!isStagingBuild() || title.startsWith(TEST_TITLE_PREFIX)) return title;
  return `${TEST_TITLE_PREFIX}${title}`;
}
