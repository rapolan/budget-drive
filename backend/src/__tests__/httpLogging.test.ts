import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * What the backend writes to its log for each request (docs/ARCHITECTURE.md
 * §95):
 *  - one line per request, never two;
 *  - an expected refusal (400, 401, 403, 404, 429) is one warn line with the
 *    status, method, path and a short reason, never an error with a stack;
 *  - a failed sign-in is a warn line with the email masked, never the
 *    password;
 *  - credentials in the address (ICS feed token, Google's OAuth code) are
 *    never written;
 *  - an unexpected error (5xx) stays an error, with its stack.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

interface Captured {
  stream: 'console.log' | 'console.info' | 'console.warn' | 'console.error' | 'console.debug' | 'stdout' | 'stderr';
  text: string;
}

let captured: Captured[];
let spies: Array<{ mockRestore: () => void }>;

beforeEach(() => {
  resetMockQuery();
  vi.resetModules();
  captured = [];
  const capture = (stream: Captured['stream']) => (...args: unknown[]) => {
    captured.push({ stream, text: args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ') });
    return true;
  };
  spies = [
    vi.spyOn(console, 'log').mockImplementation(capture('console.log')),
    vi.spyOn(console, 'info').mockImplementation(capture('console.info')),
    vi.spyOn(console, 'warn').mockImplementation(capture('console.warn')),
    vi.spyOn(console, 'error').mockImplementation(capture('console.error')),
    vi.spyOn(console, 'debug').mockImplementation(capture('console.debug')),
    vi.spyOn(process.stdout, 'write').mockImplementation(capture('stdout') as never),
    vi.spyOn(process.stderr, 'write').mockImplementation(capture('stderr') as never),
  ];
});

afterEach(() => {
  for (const s of spies) s.mockRestore();
});

/** Lines that mention this request's path. */
const linesFor = (fragment: string) => captured.filter((c) => c.text.includes(fragment));
const parsed = (c: Captured) => JSON.parse(c.text) as { level: string; message: string; context?: Record<string, unknown>; error?: { stack?: string } };

/** Waits for the response's 'finish' event to have been logged. */
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('one log line per request', () => {
  it('GET /health: exactly one line, at info, with status and duration', async () => {
    mockQuery.mockResolvedValue(queryResult([{ '?column?': 1 }]));
    const { default: app } = await import('../app');

    const res = await request(app).get('/health');
    await settle();

    expect(res.status).toBe(200);
    const lines = linesFor('/health');
    expect(lines).toHaveLength(1);
    const entry = parsed(lines[0]);
    expect(entry.level).toBe('info');
    expect(entry.message).toBe('HTTP Response');
    expect(entry.context).toMatchObject({ method: 'GET', path: '/health', statusCode: 200 });
  });
});

describe('expected refusals are one warn line, no error, no stack', () => {
  it('401 (no token): one warn line with the reason; nothing at error level; no stack', async () => {
    const { default: app } = await import('../app');

    const res = await request(app).get('/api/v1/students');
    await settle();

    expect(res.status).toBe(401);
    expect(captured.filter((c) => c.stream === 'console.error' || c.stream === 'stderr')).toEqual([]);
    expect(captured.some((c) => /"stack"|\n\s+at /.test(c.text))).toBe(false);

    const lines = linesFor('/api/v1/students');
    expect(lines).toHaveLength(1);
    const entry = parsed(lines[0]);
    expect(entry.level).toBe('warn');
    expect(entry.context).toMatchObject({
      method: 'GET',
      path: '/api/v1/students',
      statusCode: 401,
      reason: 'Authentication required. No token provided.',
    });
  });

  // Outside /api/v1: an unknown address under it meets a router's blanket
  // authenticate first (401, covered above).
  it('404 (no such route): one warn line', async () => {
    const { default: app } = await import('../app');

    const res = await request(app).get('/no-such-thing');
    await settle();

    expect(res.status).toBe(404);
    const lines = linesFor('/no-such-thing');
    expect(lines).toHaveLength(1);
    expect(parsed(lines[0]).level).toBe('warn');
    expect(captured.filter((c) => c.stream === 'console.error')).toEqual([]);
  });

  it('400 (malformed JSON body): one warn line, no stack', async () => {
    const { default: app } = await import('../app');

    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "x@example.test", "password": ');
    await settle();

    expect(res.status).toBe(400);
    expect(captured.filter((c) => c.stream === 'console.error')).toEqual([]);
    expect(captured.some((c) => /"stack"/.test(c.text))).toBe(false);
    expect(linesFor('/api/v1/auth/login')).toHaveLength(1);
  });
});

describe('failed sign-in', () => {
  // LoginPage -> authApi.login sends { email, password }.
  it('is one warn line with the email masked, and never the password', async () => {
    mockQuery.mockResolvedValue(queryResult([])); // no such user
    const { default: app } = await import('../app');

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'Jordan.Rivera@school.example', password: 'Wrong-Password-123' });
    await settle();

    expect(res.status).toBe(401);
    const all = captured.map((c) => c.text).join('\n');
    expect(all).not.toMatch(/Wrong-Password-123/);
    expect(all.toLowerCase()).not.toContain('jordan.rivera@school.example');

    const lines = linesFor('/api/v1/auth/login');
    expect(lines).toHaveLength(1);
    const entry = parsed(lines[0]);
    expect(entry.level).toBe('warn');
    expect(entry.message).toBe('Sign-in failed');
    expect(entry.context).toMatchObject({ statusCode: 401, email: 'j***@school.example' });
    expect(captured.filter((c) => c.stream === 'console.error')).toEqual([]);
  });
});

describe('credentials in the address are never written', () => {
  it('the ICS feed token', async () => {
    const token = 'f'.repeat(64);
    mockQuery.mockResolvedValue(queryResult([])); // unknown token -> 404
    const { default: app } = await import('../app');

    await request(app).get(`/api/v1/calendar-feed/${token}.ics`);
    await settle();

    expect(captured.some((c) => c.text.includes(token))).toBe(false);
    expect(linesFor('/api/v1/calendar-feed/')).toHaveLength(1);
  });

  it("Google's OAuth code and state", async () => {
    const { default: app } = await import('../app');

    await request(app).get('/api/v1/google-calendar/oauth-callback?code=SECRET-OAUTH-CODE&state=SECRET-STATE');
    await settle();

    const all = captured.map((c) => c.text).join('\n');
    expect(all).not.toContain('SECRET-OAUTH-CODE');
    expect(all).not.toContain('SECRET-STATE');
  });
});

describe('unexpected errors stay errors, with the stack', () => {
  it('a 5xx is logged at error level with its stack', async () => {
    const { errorHandler } = await import('../middleware/errorHandler');
    const req = { method: 'GET', originalUrl: '/api/v1/lessons?x=1', path: '/lessons', headers: {} } as never;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), locals: {} } as never;

    errorHandler(new Error('connection terminated unexpectedly'), req, res, vi.fn());

    const errors = captured.filter((c) => c.stream === 'console.error');
    expect(errors).toHaveLength(1);
    const entry = parsed(errors[0]);
    expect(entry.level).toBe('error');
    expect(entry.error?.stack).toMatch(/connection terminated unexpectedly/);
    expect(entry.context).toMatchObject({ method: 'GET', path: '/api/v1/lessons', statusCode: 500 });
  });

  it('a service logging an AppError 4xx through logger.error is downgraded to a warn line without a stack', async () => {
    const { AppError } = await import('../middleware/errorHandler');
    const { createLogger } = await import('../utils/logger');

    createLogger('LessonService').error('Failed to update lesson', new AppError('Lesson not found', 404), { lessonId: 'l-1' });

    expect(captured.filter((c) => c.stream === 'console.error')).toEqual([]);
    const warn = captured.filter((c) => c.stream === 'console.warn');
    expect(warn).toHaveLength(1);
    const entry = parsed(warn[0]);
    expect(entry.level).toBe('warn');
    expect(entry.error?.stack).toBeUndefined();
    expect(entry.context).toMatchObject({ lessonId: 'l-1', statusCode: 404 });
  });
});
