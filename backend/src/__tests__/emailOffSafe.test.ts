import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mockQuery, resetMockQuery } from './mocks/database';

/**
 * fix/email-off-safe (docs/ARCHITECTURE.md section 65): with no SMTP_*
 * variables (production today) email is fully OFF and nothing tries to send.
 *
 *   - isEmailConfigured() needs SMTP_HOST, SMTP_USER and SMTP_PASS; there is
 *     no silent smtp.gmail.com fallback any more
 *   - SMTP_PASSWORD (wrong name) gives one clear startup warning
 *   - lessonInviteService sends nothing (and builds no transport) when off
 *   - treasuryService.createTransaction does nothing unless BSV_ENABLED
 *
 * The real-database half (queued rows stay 'pending', stale reminders are
 * never sent, treasury errors never touch a booking or a notification) is
 * emailOffSafeRealDb.integration.test.ts.
 */

const mockCreateTransport = vi.fn();
vi.mock('nodemailer', () => ({
  default: { createTransport: (...args: unknown[]) => mockCreateTransport(...args) },
}));

vi.mock('../config/database', () => ({ default: { query: mockQuery }, query: mockQuery }));

const SMTP_VARS = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_PASSWORD'] as const;

function setSmtp(values: Partial<Record<(typeof SMTP_VARS)[number], string>>) {
  for (const name of SMTP_VARS) {
    vi.stubEnv(name, values[name] ?? '');
  }
}

describe('email on/off: isEmailConfigured needs SMTP_HOST, SMTP_USER and SMTP_PASS', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('with no SMTP_* variables email is OFF and there is no default host', async () => {
    setSmtp({});
    const { getEmailConfig, isEmailConfigured } = await import('../config/email');

    expect(getEmailConfig().host).toBe('');
    expect(isEmailConfigured()).toBe(false);
  });

  it.each([
    ['SMTP_HOST missing', { SMTP_USER: 'u@example.com', SMTP_PASS: 'p' }],
    ['SMTP_USER missing', { SMTP_HOST: 'smtp.example.com', SMTP_PASS: 'p' }],
    ['SMTP_PASS missing', { SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u@example.com' }],
  ])('%s: email is OFF', async (_label, values) => {
    setSmtp(values);
    const { isEmailConfigured } = await import('../config/email');

    expect(isEmailConfigured()).toBe(false);
  });

  it('all three set: email is ON, using exactly the configured host', async () => {
    setSmtp({ SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u@example.com', SMTP_PASS: 'p' });
    const { getEmailConfig, isEmailConfigured } = await import('../config/email');

    expect(isEmailConfigured()).toBe(true);
    expect(getEmailConfig().host).toBe('smtp.example.com');
  });

  it('createEmailTransporter refuses to build a transport while email is off', async () => {
    setSmtp({ SMTP_USER: 'u@example.com', SMTP_PASS: 'p' });
    mockCreateTransport.mockClear();
    const { createEmailTransporter } = await import('../config/email');

    expect(() => createEmailTransporter()).toThrow(/Email is off/);
    expect(mockCreateTransport).not.toHaveBeenCalled();
  });
});

describe('SMTP_PASSWORD startup warning', () => {
  it('SMTP_PASSWORD set without SMTP_PASS: one warning naming the variable to rename', async () => {
    const { getEmailEnvWarnings } = await import('../config/email');

    const warnings = getEmailEnvWarnings({ SMTP_PASSWORD: 'secret' });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/SMTP_PASSWORD/);
    expect(warnings[0]).toMatch(/Rename SMTP_PASSWORD to SMTP_PASS/);
    expect(warnings[0]).not.toContain('secret');
  });

  it('no warning when SMTP_PASS is set (even alongside SMTP_PASSWORD) or when neither is set', async () => {
    const { getEmailEnvWarnings } = await import('../config/email');

    expect(getEmailEnvWarnings({ SMTP_PASS: 'p', SMTP_PASSWORD: 'old' })).toEqual([]);
    expect(getEmailEnvWarnings({ SMTP_PASS: 'p' })).toEqual([]);
    expect(getEmailEnvWarnings({})).toEqual([]);
  });

  it('the server prints every warning at startup, next to the Email: ON/OFF line', () => {
    const indexSource = readFileSync(resolve(__dirname, '../index.ts'), 'utf8');

    expect(indexSource).toMatch(/for \(const warning of getEmailEnvWarnings\(\)\)/);
    expect(indexSource).toContain("'Email: OFF");
  });
});

describe('lessonInviteService with email off', () => {
  beforeEach(() => {
    resetMockQuery();
    mockCreateTransport.mockReset();
    mockCreateTransport.mockReturnValue({ sendMail: vi.fn().mockResolvedValue({}) });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('sendLessonInviteForLesson does nothing: no lookup, no transport, returns false', async () => {
    setSmtp({});
    const { sendLessonInviteForLesson } = await import('../services/lessonInviteService');

    await expect(sendLessonInviteForLesson('lesson-1', 'tenant-1')).resolves.toBe(false);

    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockCreateTransport).not.toHaveBeenCalled();
  });

  it('sendLessonInviteEmail with user/password but no SMTP_HOST sends nothing (no smtp.gmail.com fallback)', async () => {
    setSmtp({ SMTP_USER: 'u@example.com', SMTP_PASS: 'p' });
    const { sendLessonInviteEmail } = await import('../services/lessonInviteService');

    const sent = await sendLessonInviteEmail({
      lessonId: 'lesson-1',
      studentName: 'Test Student',
      studentPhone: '555-0100',
      instructorName: 'Test Instructor',
      instructorEmail: 'instructor@example.com',
      lessonDate: '2099-07-15',
      startTime: '10:00',
      endTime: '12:00',
      lessonType: 'behind_wheel',
      duration: 120,
      timezone: 'America/Los_Angeles',
    });

    expect(sent).toBe(false);
    expect(mockCreateTransport).not.toHaveBeenCalled();
  });
});

describe('treasuryService.createTransaction with BSV off', () => {
  beforeEach(() => {
    resetMockQuery();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('writes nothing (treasury_transactions does not exist) and returns null', async () => {
    vi.stubEnv('BSV_ENABLED', 'false');
    const { default: treasuryService } = await import('../services/treasuryService');

    const result = await treasuryService.createTransaction({
      tenant_id: 'tenant-1',
      source_type: 'lesson_booking',
      source_id: 'lesson-1',
      gross_amount: 75,
    });

    expect(result).toBeNull();
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
