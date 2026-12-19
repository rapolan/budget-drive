/**
 * Login, invite and API rate limits (fix/login-rate-limits,
 * docs/ARCHITECTURE.md section 89).
 *
 * Every test re-imports the app (vi.resetModules) so it starts with fresh,
 * empty limiter counters. Requests come from different client addresses
 * through X-Forwarded-For, which the app trusts one hop of (`trust proxy 1`,
 * Railway's proxy).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import type { Express } from 'express';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const PASSWORD = 'CorrectHorse1!';
const OFFICE_IP = '203.0.113.10';
const OTHER_IP = '198.51.100.20';

let passwordHash: string;

beforeAll(async () => {
  passwordHash = await bcrypt.hash(PASSWORD, 4);
});

/**
 * A database where every `*@school.test` address is a real, active user with
 * PASSWORD; any other address doesn't exist. Invites never exist.
 */
function routeQueries() {
  mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (/FROM users\s+WHERE email = \$1/.test(sql)) {
      const email = String(params[0]);
      return email.endsWith('@school.test')
        ? queryResult([{ id: `user-${email}`, email, password_hash: passwordHash, full_name: 'Staff', email_verified: true, token_version: 0 }])
        : queryResult([]);
    }
    if (/FROM user_tenant_memberships utm\s+JOIN tenants/.test(sql)) {
      return queryResult([{ tenant_id: 'tenant-1', role: 'staff', status: 'active', instructor_id: null, tenant_name: 'School' }]);
    }
    return queryResult([]);
  });
}

const savedMax = process.env.RATE_LIMIT_MAX_REQUESTS;

async function freshApp(env: { apiMax?: string } = {}): Promise<Express> {
  if (env.apiMax) process.env.RATE_LIMIT_MAX_REQUESTS = env.apiMax;
  else delete process.env.RATE_LIMIT_MAX_REQUESTS;
  vi.resetModules();
  const { default: app } = await import('../app');
  return app;
}

const login = (app: Express, email: string, password: string, ip = OFFICE_IP) =>
  request(app).post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ email, password });

const acceptInvite = (app: Express, ip = OFFICE_IP) =>
  request(app)
    .post('/api/v1/auth/accept-invite')
    .set('X-Forwarded-For', ip)
    .send({ token: 'no-such-invite-token', password: 'NewPassword1!', fullName: 'New Person' });

const tokenFor = (userId: string, secret = JWT_SECRET, expiresIn: string | number = '1h') =>
  jwt.sign({ userId, tenantId: 'tenant-1', email: `${userId}@school.test`, tv: 0 }, secret, { expiresIn } as jwt.SignOptions);

const apiCall = (app: Express, ip = OFFICE_IP, token?: string) => {
  const req = request(app).get('/api/v1/auth/me').set('X-Forwarded-For', ip);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

beforeEach(() => {
  resetMockQuery();
  routeQueries();
});

afterEach(() => {
  if (savedMax === undefined) delete process.env.RATE_LIMIT_MAX_REQUESTS;
  else process.env.RATE_LIMIT_MAX_REQUESTS = savedMax;
});

describe('login: only failed attempts count', () => {
  it('11 different staff signing in from one office connection all succeed', async () => {
    const app = await freshApp();
    for (let i = 1; i <= 11; i++) {
      const res = await login(app, `staff${i}@school.test`, PASSWORD);
      expect(res.status, `staff${i}`).toBe(200);
    }
  });

  it('one person signing in 30 times in a row is never refused', async () => {
    const app = await freshApp();
    for (let i = 1; i <= 30; i++) {
      expect((await login(app, 'busy@school.test', PASSWORD)).status).toBe(200);
    }
  });
});

describe('login: repeated wrong passwords for one email are blocked', () => {
  it('10 wrong passwords are answered; the 11th attempt is refused, even with the right password', async () => {
    const app = await freshApp();
    for (let i = 0; i < 10; i++) {
      expect((await login(app, 'target@school.test', `wrong-${i}`)).status).toBe(401);
    }
    const eleventh = await login(app, 'target@school.test', PASSWORD);
    expect(eleventh.status).toBe(429);
    expect(eleventh.body).toEqual({ success: false, error: 'Too many failed sign-in attempts. Please try again later.' });
  });

  it('the email is normalised: case and spaces are the same account', async () => {
    const app = await freshApp();
    for (let i = 0; i < 5; i++) await login(app, 'Target@School.test', `wrong-${i}`);
    for (let i = 0; i < 5; i++) await login(app, '  target@school.test ', `wrong-${i}`);
    expect((await login(app, 'TARGET@SCHOOL.TEST', PASSWORD)).status).toBe(429);
  });

  it('while one email is blocked, other staff at the same office still sign in', async () => {
    const app = await freshApp();
    for (let i = 0; i < 10; i++) await login(app, 'target@school.test', `wrong-${i}`);
    expect((await login(app, 'target@school.test', PASSWORD)).status).toBe(429);
    expect((await login(app, 'colleague@school.test', PASSWORD)).status).toBe(200);
  });

  it('successful sign-ins in between do not hide failures', async () => {
    const app = await freshApp();
    for (let i = 0; i < 10; i++) {
      await login(app, 'target@school.test', `wrong-${i}`);
      await login(app, 'colleague@school.test', PASSWORD);
    }
    expect((await login(app, 'target@school.test', PASSWORD)).status).toBe(429);
  });
});

describe('login: a spray across many emails from one address is slowed', () => {
  it('30 failed attempts across 30 emails are answered; the 31st (a new email) is refused', async () => {
    const app = await freshApp();
    for (let i = 0; i < 30; i++) {
      const res = await login(app, `guess-${i}@elsewhere.test`, 'Password1');
      expect(res.status, `attempt ${i + 1}`).toBe(401);
    }
    const next = await login(app, 'guess-30@elsewhere.test', 'Password1');
    expect(next.status).toBe(429);
    expect(next.body).toEqual({ success: false, error: 'Too many failed sign-in attempts. Please try again later.' });
  });

  it('the spray cap is per address: a different connection still signs in', async () => {
    const app = await freshApp();
    for (let i = 0; i < 30; i++) await login(app, `guess-${i}@elsewhere.test`, 'Password1');
    expect((await login(app, 'staff1@school.test', PASSWORD)).status).toBe(429);
    expect((await login(app, 'staff1@school.test', PASSWORD, OTHER_IP)).status).toBe(200);
  });
});

describe('accept-invite has its own limiter', () => {
  it('10 failed invite attempts are answered, the 11th is refused, and sign-in is unaffected', async () => {
    const app = await freshApp();
    for (let i = 0; i < 10; i++) {
      const res = await acceptInvite(app);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).not.toBe(429);
    }
    const eleventh = await acceptInvite(app);
    expect(eleventh.status).toBe(429);
    expect((await login(app, 'staff1@school.test', PASSWORD)).status).toBe(200);
  });

  it('failed sign-ins do not use up the invite budget', async () => {
    const app = await freshApp();
    for (let i = 0; i < 12; i++) await login(app, `guess-${i}@elsewhere.test`, 'Password1');
    const res = await acceptInvite(app);
    expect(res.status).not.toBe(429);
  });
});

describe('general API limit: per user when signed in, per address otherwise', () => {
  it('two signed-in users at one office each get their own budget', async () => {
    const app = await freshApp({ apiMax: '5' });
    const ana = tokenFor('ana');
    const ben = tokenFor('ben');
    for (let i = 0; i < 5; i++) expect((await apiCall(app, OFFICE_IP, ana)).status).not.toBe(429);
    expect((await apiCall(app, OFFICE_IP, ana)).status).toBe(429);
    expect((await apiCall(app, OFFICE_IP, ben)).status).not.toBe(429);
  });

  it("a signed-in user's budget follows them across connections", async () => {
    const app = await freshApp({ apiMax: '5' });
    const ana = tokenFor('ana');
    for (let i = 0; i < 5; i++) await apiCall(app, OFFICE_IP, ana);
    expect((await apiCall(app, OTHER_IP, ana)).status).toBe(429);
  });

  it('requests without a token are limited per address', async () => {
    const app = await freshApp({ apiMax: '5' });
    for (let i = 0; i < 5; i++) expect((await apiCall(app)).status).not.toBe(429);
    expect((await apiCall(app)).status).toBe(429);
    expect((await apiCall(app, OTHER_IP)).status).not.toBe(429);
  });

  it('forged tokens (wrong secret) cannot buy fresh budgets: they count against the address', async () => {
    const app = await freshApp({ apiMax: '5' });
    for (let i = 0; i < 5; i++) {
      expect((await apiCall(app, OFFICE_IP, tokenFor(`fake-${i}`, 'not-the-real-secret-but-long-enough-xx'))).status).not.toBe(429);
    }
    expect((await apiCall(app, OFFICE_IP, tokenFor('fake-5', 'not-the-real-secret-but-long-enough-xx'))).status).toBe(429);
  });

  it('expired tokens count against the address', async () => {
    const app = await freshApp({ apiMax: '5' });
    for (let i = 0; i < 5; i++) await apiCall(app, OFFICE_IP, tokenFor(`old-${i}`, JWT_SECRET, -60));
    expect((await apiCall(app, OFFICE_IP, tokenFor('old-5', JWT_SECRET, -60))).status).toBe(429);
  });

  it('the limiters raise no express-rate-limit configuration error (e.g. the IPv6 key check)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const app = await freshApp();
      await apiCall(app);
      await apiCall(app, OFFICE_IP, tokenFor('ana'));
      await login(app, 'staff1@school.test', PASSWORD);
      await login(app, 'nobody@elsewhere.test', 'x');
      await acceptInvite(app);
      const erl = [...errors.mock.calls, ...warns.mock.calls].filter((args) =>
        args.some((a) => /ERR_ERL_|WRN_ERL_/.test(String((a as { code?: string })?.code ?? a)))
      );
      expect(erl).toEqual([]);
    } finally {
      errors.mockRestore();
      warns.mockRestore();
    }
  });

  it('a signed-in user does not use up the address budget of signed-out requests', async () => {
    const app = await freshApp({ apiMax: '5' });
    const ana = tokenFor('ana');
    for (let i = 0; i < 6; i++) await apiCall(app, OFFICE_IP, ana);
    expect((await apiCall(app)).status).not.toBe(429);
  });
});
