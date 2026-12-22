import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { mockQuery, resetMockQuery } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

// Regression coverage: errorLoggingMiddleware used to pass req.body/query/
// params straight into logApiError with no redaction - a failed login or
// failed signup logged the submitted plaintext password/invite code
// verbatim into this app's logs, which (per the existing BSV wallet-key
// safety precedent, docs/ARCHITECTURE.md §23) persist indefinitely on this
// app's hosting platform. redactSensitive (utils/redact.ts) is now applied
// before logging; these tests prove it actually fires on a real request
// through the real middleware chain, not just in isolation.

describe('redactSensitive - unit', () => {
  it('redacts known sensitive keys (password, token, code, authorization, secret)', async () => {
    const { redactSensitive } = await import('../utils/redact');
    const result = redactSensitive({
      password: 'super-secret-123',
      ownerPassword: 'another-secret',
      currentPassword: 'x',
      newPassword: 'y',
      code: 'abc123def456',
      token: 'jwt-token-value',
      authorization: 'Bearer abc',
      secret: 'shh',
    }) as Record<string, string>;

    for (const key of Object.keys(result)) {
      expect(result[key]).toBe('[REDACTED]');
    }
  });

  it('redacts a key only matching the generic /pass|token|secret|code/i pattern', async () => {
    const { redactSensitive } = await import('../utils/redact');
    const result = redactSensitive({ apiSecretKey: 'value', passPhrase: 'value', accessToken: 'value' }) as Record<string, string>;
    expect(result.apiSecretKey).toBe('[REDACTED]');
    expect(result.passPhrase).toBe('[REDACTED]');
    expect(result.accessToken).toBe('[REDACTED]');
  });

  it('does NOT redact zipCode/zip_code/postalCode - "code" in the name is a false positive for an address field', async () => {
    const { redactSensitive } = await import('../utils/redact');
    const result = redactSensitive({ zipCode: '90210', zip_code: '90210', postalCode: '90210' }) as Record<string, string>;
    expect(result.zipCode).toBe('90210');
    expect(result.zip_code).toBe('90210');
    expect(result.postalCode).toBe('90210');
  });

  it('does not over-redact a non-sensitive field', async () => {
    const { redactSensitive } = await import('../utils/redact');
    const result = redactSensitive({ email: 'a@example.com', schoolName: 'Acme Driving' }) as Record<string, string>;
    expect(result.email).toBe('a@example.com');
    expect(result.schoolName).toBe('Acme Driving');
  });

  it('recurses into nested objects and arrays', async () => {
    const { redactSensitive } = await import('../utils/redact');
    const result = redactSensitive({
      user: { email: 'a@example.com', password: 'secret' },
      items: [{ token: 'abc' }, { zipCode: '12345' }],
    }) as any;
    expect(result.user.email).toBe('a@example.com');
    expect(result.user.password).toBe('[REDACTED]');
    expect(result.items[0].token).toBe('[REDACTED]');
    expect(result.items[1].zipCode).toBe('12345');
  });
});

// Request bodies are no longer logged at all (errorLoggingMiddleware is
// gone, docs/ARCHITECTURE.md §95); these keep proving no submitted secret
// reaches any log output on a real request through the real middleware chain.
describe('no plaintext secrets reach the logs on a real request', () => {
  let spies: Array<ReturnType<typeof vi.spyOn>>;
  const allLoggedText = () =>
    spies.flatMap((s) => s.mock.calls.map((call: unknown[]) => JSON.stringify(call))).join('\n');

  beforeEach(() => {
    resetMockQuery();
    spies = (['error', 'warn', 'info', 'log'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
  });

  afterEach(() => {
    for (const s of spies) s.mockRestore();
  });

  it('a failed login never logs the submitted plaintext password', async () => {
    const { default: app } = await import('../app');
    const submittedPassword = 'a-very-distinctive-plaintext-password-xyz987';

    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // no user found -> AppError(401)

    await request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: submittedPassword });
    await new Promise((r) => setTimeout(r, 20)); // the request's line is written on 'finish'

    expect(allLoggedText()).not.toContain(submittedPassword);
  });

  // A matching "failed signup never logs the plaintext password/code"
  // test is added alongside POST /signup itself once that route exists
  // (see signupFlow.test.ts) - this file covers the redaction mechanism
  // generically (the unit tests above) and against the one credential
  // endpoint that already exists today (login).
});

describe('sanity: a failed login is actually logged', () => {
  it('as one warn line, nothing at error level (proves the test above is not vacuous)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    resetMockQuery();
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const { default: app } = await import('../app');
    await request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'whatever123' });
    await new Promise((r) => setTimeout(r, 20));
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('Sign-in failed'))).toHaveLength(1);
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });
});
