import { describe, it, expect, afterEach } from 'vitest';
import { resolveAppEnv, getAppEnv, isStaging, testPrefixed, TEST_PREFIX } from '../config/appEnv';

// APP_ENV (feat/staging-env, docs/ARCHITECTURE.md section 88): production
// unless it says otherwise, so production never needs the variable at all.
describe('appEnv', () => {
  const original = process.env.APP_ENV;
  afterEach(() => {
    if (original === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = original;
  });

  it('is production when APP_ENV is unset or empty', () => {
    expect(resolveAppEnv(undefined)).toBe('production');
    expect(resolveAppEnv('')).toBe('production');
    expect(resolveAppEnv('   ')).toBe('production');
  });

  it('reads staging, development and production, ignoring case and spaces', () => {
    expect(resolveAppEnv('staging')).toBe('staging');
    expect(resolveAppEnv(' Staging ')).toBe('staging');
    expect(resolveAppEnv('development')).toBe('development');
    expect(resolveAppEnv('production')).toBe('production');
  });

  it('treats an unknown value as production (never as staging)', () => {
    expect(resolveAppEnv('stagin')).toBe('production');
    expect(resolveAppEnv('test')).toBe('production');
  });

  it('getAppEnv/isStaging read the variable at call time', () => {
    delete process.env.APP_ENV;
    expect(getAppEnv()).toBe('production');
    expect(isStaging()).toBe(false);
    process.env.APP_ENV = 'staging';
    expect(getAppEnv()).toBe('staging');
    expect(isStaging()).toBe(true);
  });

  it('testPrefixed adds "[TEST] " in staging only, and only once', () => {
    process.env.APP_ENV = 'staging';
    expect(TEST_PREFIX).toBe('[TEST] ');
    expect(testPrefixed('Lesson: Ava')).toBe('[TEST] Lesson: Ava');
    expect(testPrefixed('[TEST] Lesson: Ava')).toBe('[TEST] Lesson: Ava');
    delete process.env.APP_ENV;
    expect(testPrefixed('Lesson: Ava')).toBe('Lesson: Ava');
    process.env.APP_ENV = 'development';
    expect(testPrefixed('Lesson: Ava')).toBe('Lesson: Ava');
  });
});
