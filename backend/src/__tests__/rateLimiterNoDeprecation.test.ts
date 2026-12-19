/**
 * express-rate-limit 8.7 deprecated its default export: calling it prints a
 * DeprecationWarning (WRN_ERL_DEPRECATED_DEFAULT_EXPORT) once per process,
 * which would show in production's startup log. rateLimiter.ts must use the
 * named `rateLimit` export.
 *
 * Its own file, importing rateLimiter.ts only after the listener is attached:
 * Node prints a deprecation once per process, and vitest runs each file in
 * its own process.
 */
import { describe, expect, it } from 'vitest';

describe('rateLimiter.ts', () => {
  it('builds its limiters without an express-rate-limit deprecation warning', async () => {
    const warnings: Array<{ name: string; code?: string; message: string }> = [];
    const onWarning = (warning: Error & { code?: string }) => {
      warnings.push({ name: warning.name, code: warning.code, message: warning.message });
    };
    process.on('warning', onWarning);
    try {
      const limiters = await import('../middleware/rateLimiter');
      expect(typeof limiters.apiLimiter).toBe('function');
      expect(typeof limiters.loginFailuresPerAccountLimiter).toBe('function');
      expect(typeof limiters.loginFailuresPerAddressLimiter).toBe('function');
      expect(typeof limiters.acceptInviteLimiter).toBe('function');
      // process.emitWarning delivers on the next tick.
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('warning', onWarning);
    }
    expect(warnings.filter((w) => w.name === 'DeprecationWarning' || /^WRN_ERL_/.test(w.code ?? ''))).toEqual([]);
  });
});
