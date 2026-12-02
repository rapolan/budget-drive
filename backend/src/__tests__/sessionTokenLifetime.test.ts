import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

/**
 * fix/session-tokens (docs/ARCHITECTURE.md section 64), no database:
 *  - login tokens default to a 12-hour life (JWT_EXPIRE unset);
 *  - authenticate() answers a refused token with 401 and the one generic
 *    message, takes role/instructorId from the session lookup, and turns a
 *    DATABASE failure into a 500 (never a 401 that would sign people out);
 *  - optionalAuthenticate() never rejects.
 * The real database behavior is in sessionTokensRealDb.integration.test.ts.
 */

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.doUnmock('../services/sessionService');
});

describe('login token lifetime (fix/session-tokens)', () => {
  it('defaults to 12 hours when JWT_EXPIRE is not set: good at 11h59m, refused at 12h01m', async () => {
    vi.stubEnv('JWT_EXPIRE', '');
    vi.resetModules();
    const { config } = await import('../config/env');
    const { generateToken, verifyToken } = await import('../utils/jwt');
    expect(config.JWT_EXPIRE).toBe('12h');

    vi.useFakeTimers({ toFake: ['Date'] });
    const issuedAt = new Date('2026-12-02T08:00:00.000Z');
    vi.setSystemTime(issuedAt);
    const token = generateToken({ userId: 'u', tenantId: 't', email: 'e@example.com', tv: 0 });

    vi.setSystemTime(new Date(issuedAt.getTime() + (12 * 60 - 1) * 60 * 1000));
    expect(verifyToken(token).userId).toBe('u');

    vi.setSystemTime(new Date(issuedAt.getTime() + (12 * 60 + 1) * 60 * 1000));
    expect(() => verifyToken(token)).toThrow();
  });
});

async function loadAuthWith(loadActiveSession: (...args: unknown[]) => unknown) {
  vi.resetModules();
  vi.doMock('../services/sessionService', () => ({ loadActiveSession, revokeAllSessions: vi.fn() }));
  const auth = await import('../middleware/auth');
  const { generateToken } = await import('../utils/jwt');
  return { ...auth, generateToken };
}

function run(middleware: (req: Request, res: Response, next: NextFunction) => unknown, token?: string) {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} } as Request;
  const next = vi.fn();
  return Promise.resolve(middleware(req, {} as Response, next)).then(() => ({ req, next }));
}

describe('authenticate / optionalAuthenticate decisions (fix/session-tokens)', () => {
  const claims = { userId: 'u1', tenantId: 't1', email: 'a@example.com', role: 'admin', instructorId: 'old', tv: 3 };

  it('uses the role and instructorId from the session lookup, not the token', async () => {
    const lookup = vi.fn().mockResolvedValue({ role: 'instructor', instructorId: null });
    const { authenticate, generateToken } = await loadAuthWith(lookup);
    const { req, next } = await run(authenticate, generateToken(claims));

    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', tenantId: 't1', tv: 3 }));
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toMatchObject({ userId: 'u1', tenantId: 't1', role: 'instructor', instructorId: undefined });
  });

  it('a refused session is a 401 with the generic message', async () => {
    const { authenticate, generateToken, SESSION_EXPIRED_MESSAGE } = await loadAuthWith(vi.fn().mockResolvedValue(null));
    const { req, next } = await run(authenticate, generateToken(claims));

    expect(SESSION_EXPIRED_MESSAGE).toBe('Session expired, please sign in again');
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401, message: SESSION_EXPIRED_MESSAGE });
    expect(req.user).toBeUndefined();
  });

  it('a bad signature gets the same 401 message, without asking the database', async () => {
    const lookup = vi.fn();
    const { authenticate, SESSION_EXPIRED_MESSAGE } = await loadAuthWith(lookup);
    const { next } = await run(authenticate, 'not.a.token');

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401, message: SESSION_EXPIRED_MESSAGE });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('a database failure is passed on as an error (500), not a 401', async () => {
    const { authenticate, generateToken } = await loadAuthWith(vi.fn().mockRejectedValue(new Error('connection refused')));
    const { next } = await run(authenticate, generateToken(claims));

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect(err.statusCode).toBeUndefined(); // errorHandler answers 500
  });

  it('optionalAuthenticate never rejects: refused or failing lookups leave the caller signed out', async () => {
    for (const lookup of [vi.fn().mockResolvedValue(null), vi.fn().mockRejectedValue(new Error('db down'))]) {
      const { optionalAuthenticate, generateToken } = await loadAuthWith(lookup);
      const { req, next } = await run(optionalAuthenticate, generateToken(claims));
      expect(next).toHaveBeenCalledWith();
      expect(req.user).toBeUndefined();
    }
  });
});
