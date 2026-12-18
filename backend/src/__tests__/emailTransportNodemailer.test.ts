import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * Real nodemailer, no network (chore/nodemailer-10, docs/TESTING.md
 * section 2.117).
 *
 * config/email runs for real off SMTP_* variables. nodemailer is real too,
 * except that createTransport records the options it was given and (in
 * 'stream' mode) hands back nodemailer's own stream transport, which builds
 * the complete MIME message and returns it instead of opening a socket. So
 * these tests prove what the app would put on the wire when email is ON,
 * through whichever nodemailer version is installed.
 */

type SentInfo = { envelope: { from: string; to: string[] }; message: Buffer };

const state = vi.hoisted(() => ({
  mode: 'stream' as 'stream' | 'real',
  transportOptions: [] as unknown[],
  sent: [] as SentInfo[],
}));

vi.mock('nodemailer', async () => {
  const actual = await vi.importActual<Record<string, unknown> & { default?: unknown }>('nodemailer');
  const real = (actual.default ?? actual) as {
    createTransport: (options: unknown) => { sendMail: (mail: unknown) => Promise<unknown> };
  };
  const createTransport = (options: unknown) => {
    state.transportOptions.push(options);
    if (state.mode === 'real') return real.createTransport(options);
    const transport = real.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
    const send = transport.sendMail.bind(transport);
    transport.sendMail = async (mail: unknown) => {
      const info = (await send(mail)) as SentInfo;
      state.sent.push(info);
      return info;
    };
    return transport;
  };
  return { ...actual, default: { ...real, createTransport }, createTransport };
});

const mockClientQuery = vi.fn();
vi.mock('../config/database', () => ({
  default: { connect: vi.fn(async () => ({ query: mockClientQuery, release: vi.fn() })) },
  query: mockQuery,
}));

import { createEmailTransporter, verifyEmailConnection } from '../config/email';

function rawOf(info: SentInfo): string {
  // nodemailer 7's stream transport ignored `newline: 'unix'` (fixed in
  // 8.0.11); normalize so the assertions read the same on either version.
  return info.message.toString('utf8').replace(/\r\n/g, '\n');
}

/** Decodes the base64 body of the attachment with the given filename. */
function attachmentText(raw: string, filename: string): string {
  const start = raw.indexOf(`filename=${filename}`);
  expect(start).toBeGreaterThan(-1);
  const bodyStart = raw.indexOf('\n\n', start) + 2;
  const bodyEnd = raw.indexOf('\n--', bodyStart);
  return Buffer.from(raw.slice(bodyStart, bodyEnd).replace(/\s+/g, ''), 'base64').toString('utf8');
}

describe('email through the installed nodemailer (no network)', () => {
  beforeEach(() => {
    state.mode = 'stream';
    state.transportOptions.length = 0;
    state.sent.length = 0;
    resetMockQuery();
    mockClientQuery.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.stubEnv('SMTP_PORT', '587');
    vi.stubEnv('SMTP_SECURE', 'false');
    vi.stubEnv('SMTP_USER', 'smtp-user@example.com');
    vi.stubEnv('SMTP_PASS', 'smtp-pass');
    vi.stubEnv('SMTP_FROM_NAME', 'Budget Driving School');
    vi.stubEnv('SMTP_FROM_EMAIL', 'noreply@example.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('createEmailTransporter hands the SMTP settings to nodemailer.createTransport', () => {
    createEmailTransporter();

    expect(state.transportOptions).toEqual([
      {
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        auth: { user: 'smtp-user@example.com', pass: 'smtp-pass' },
      },
    ]);
  });

  it('SMTP_SECURE=true with port 465 reaches createTransport as secure: true', () => {
    vi.stubEnv('SMTP_PORT', '465');
    vi.stubEnv('SMTP_SECURE', 'true');
    createEmailTransporter();

    expect(state.transportOptions[0]).toMatchObject({ port: 465, secure: true });
  });

  it('verifyEmailConnection returns false (and does not throw) when the real SMTP server refuses the connection', async () => {
    state.mode = 'real';
    vi.stubEnv('SMTP_HOST', '127.0.0.1');
    vi.stubEnv('SMTP_PORT', '9'); // discard port: closed on any normal machine and CI runner

    await expect(verifyEmailConnection()).resolves.toBe(false);
  });

  it('the lesson invite renders as a full MIME message: headers, text, html, calendar part and .ics attachment', async () => {
    const { sendLessonInviteForLesson } = await import('../services/lessonInviteService');
    mockQuery
      .mockResolvedValueOnce(
        queryResult([
          {
            id: 'lesson-1',
            lesson_date: '2026-12-31',
            start_time: '17:30:00',
            end_time: '19:30:00',
            duration: 120,
            lesson_type: 'behind_wheel',
            lesson_number: 2,
            pickup_address: '123 Main St',
            notes: null,
            student_name: 'Jane Student',
            student_phone: '555-0100',
            hours_required: '6',
            instructor_name: 'Priya Patel',
            instructor_email: 'priya@example.com',
            tenant_name: 'Budget Driving School',
          },
        ])
      ) // lesson join
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings

    await expect(sendLessonInviteForLesson('lesson-1', 'tenant-1')).resolves.toBe(true);

    expect(state.sent).toHaveLength(1);
    const [info] = state.sent;
    expect(info.envelope).toEqual({ from: 'noreply@example.com', to: ['priya@example.com'] });

    const raw = rawOf(info);
    expect(raw).toMatch(/^From: Budget Driving School <noreply@example\.com>$/m);
    expect(raw).toMatch(/^To: priya@example\.com$/m);
    // "📅 New Lesson Scheduled - ..." as an RFC 2047 encoded word
    expect(raw).toMatch(/^Subject: =\?UTF-8\?Q\?=F0=9F=93=85_New_Lesson_Scheduled_-_/m);
    expect(raw).toContain('Content-Type: multipart/alternative;');
    expect(raw).toContain('Content-Type: text/plain; charset=utf-8');
    expect(raw).toContain('Content-Type: text/html; charset=utf-8');
    expect(raw).toContain('Content-Type: text/calendar; charset=utf-8; method=REQUEST');
    expect(raw).toContain('Content-Disposition: attachment; filename=lesson-2026-12-31.ics');

    const ics = attachmentText(raw, 'lesson-2026-12-31.ics');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('METHOD:REQUEST');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('a notificationProcessor email renders with text and html parts to the queued recipient', async () => {
    const { NotificationProcessor } = await import('../services/notificationProcessor');
    mockQuery.mockResolvedValue(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM notification_queue WHERE id')) {
        return queryResult([
          {
            id: 'queue-1',
            tenant_id: 'tenant-1',
            lesson_id: 'lesson-1',
            notification_type: 'booking_confirmation',
            recipient_email: 'jane@example.com',
            recipient_type: 'student',
            scheduled_send_time: new Date(),
            status: 'pending',
            attempt_count: 0,
            last_attempt_at: null,
            error_message: null,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ]);
      }
      if (sql.includes('FROM lessons l')) {
        return queryResult([
          {
            id: 'lesson-1',
            student_id: 'student-1',
            student_name: 'Jane Student',
            student_email: 'jane@example.com',
            instructor_id: 'instructor-1',
            instructor_name: 'Priya Patel',
            instructor_email: 'priya@example.com',
            lesson_type: 'behind_wheel',
            lesson_date: '2026-12-31',
            start_time: '17:30:00',
            end_time: '19:30:00',
            duration: '120',
            vehicle_make: 'Toyota',
            vehicle_model: 'Corolla',
            vehicle_year: 2024,
            cost: null,
            status: 'scheduled',
          },
        ]);
      }
      return queryResult([]);
    });

    await new NotificationProcessor().retryNotification('queue-1', 'tenant-1');

    expect(state.sent).toHaveLength(1);
    const [info] = state.sent;
    expect(info.envelope).toEqual({ from: 'noreply@example.com', to: ['jane@example.com'] });
    const raw = rawOf(info);
    expect(raw).toMatch(/^From: Budget Driving School <noreply@example\.com>$/m);
    expect(raw).toMatch(/^To: jane@example\.com$/m);
    expect(raw).toContain('Content-Type: multipart/alternative;');
    expect(raw).toContain('Content-Type: text/plain; charset=utf-8');
    expect(raw).toContain('Content-Type: text/html; charset=utf-8');
  });
});
