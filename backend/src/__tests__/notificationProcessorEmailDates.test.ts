import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

// email-dates-tenant-time: the reminder/confirmation/cancellation emails
// sent by notificationProcessor print the lesson's date and time from the
// SCHOOL's wall-clock (lessons.date/start_time), read as text and rendered
// with the tenant-time helpers - never `new Date(...).toLocaleDateString()`
// in the server's zone, and never the raw "17:30:00" Postgres time text.

const mockClientQuery = vi.fn();
const mockRelease = vi.fn();

vi.mock('../config/database', () => ({
  default: { connect: vi.fn(async () => ({ query: mockClientQuery, release: mockRelease })) },
  query: mockQuery,
}));

const LESSON_ID = 'lesson-1';
const TENANT_ID = 'tenant-1';

function lessonRow(overrides: Record<string, unknown> = {}) {
  return {
    id: LESSON_ID,
    student_id: 'student-1',
    student_name: 'Jane Student',
    student_email: 'jane@example.com',
    instructor_id: 'instructor-1',
    instructor_name: 'Priya Patel',
    instructor_email: 'priya@example.com',
    lesson_type: 'behind_wheel',
    lesson_date: '2026-12-31', // the school's calendar day (UTC date is already Jan 1)
    start_time: '17:30:00',
    end_time: '19:30:00',
    duration: '120',
    vehicle_make: 'Toyota',
    vehicle_model: 'Corolla',
    vehicle_year: 2024,
    cost: null,
    status: 'scheduled',
    ...overrides,
  };
}

function queueRow(type: string) {
  return {
    id: 'queue-1',
    tenant_id: TENANT_ID,
    lesson_id: LESSON_ID,
    notification_type: type,
    recipient_email: 'jane@example.com',
    recipient_type: 'student',
    scheduled_send_time: new Date(),
    status: 'pending',
    attempt_count: 0,
    last_attempt_at: null,
    error_message: null,
    created_at: new Date(),
    updated_at: new Date(),
  };
}

async function sendThrough(type: string, row = lessonRow()) {
  const { NotificationProcessor } = await import('../services/notificationProcessor');
  const processor = new NotificationProcessor();
  const sendMail = vi.fn().mockResolvedValue({});
  (processor as unknown as { transporter: { sendMail: typeof sendMail } }).transporter = { sendMail };

  mockClientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM notification_queue WHERE id')) return queryResult([queueRow(type)]);
    if (sql.includes('FROM lessons l')) {
      // Tenant scoping is part of the contract: the lesson lookup is bound to the queue row's tenant.
      expect(params).toEqual([LESSON_ID, TENANT_ID]);
      return queryResult([row]);
    }
    return queryResult([]);
  });

  await processor.retryNotification('queue-1', TENANT_ID);
  expect(sendMail).toHaveBeenCalledTimes(1);
  return sendMail.mock.calls[0][0] as { subject: string; html: string; text: string };
}

describe('notificationProcessor emails show the school date and time', () => {
  beforeEach(() => {
    resetMockQuery();
    mockClientQuery.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    // Email on (the SMTP transporter itself is replaced in sendThrough).
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.stubEnv('SMTP_USER', 'smtp-user');
    vi.stubEnv('SMTP_PASS', 'smtp-pass');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['reminder_24h', 'reminder_1h', 'booking_confirmation', 'cancellation'])(
    '%s: an evening lesson for a Pacific school prints Dec 31 at 5:30 PM, not Jan 1 or 17:30:00',
    async (type) => {
      mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings

      const mail = await sendThrough(type);

      for (const body of [mail.html, mail.text]) {
        expect(body).toContain('Thursday, December 31, 2026');
        expect(body).toContain('5:30 PM');
        expect(body).not.toContain('17:30:00');
        expect(body).not.toContain('January 1');
      }
      expect(`${mail.subject}`).toContain('5:30 PM');
      expect(mail.subject).not.toContain('17:30:00');
    }
  );

  it('falls back to the default school zone (still the same school day) when no timezone is configured', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([])); // no tenant_settings row

    const mail = await sendThrough('reminder_24h');

    expect(mail.html).toContain('Thursday, December 31, 2026');
    expect(mail.subject).toContain('5:30 PM');
  });

  it('reads the lesson date as text in SQL (date::text), never as a pg Date', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));

    await sendThrough('reminder_24h');

    const lessonSql = mockClientQuery.mock.calls
      .map(([sql]) => sql as string)
      .find((sql) => sql.includes('FROM lessons l'));
    expect(lessonSql).toMatch(/l\.date::text as lesson_date/);
    expect(lessonSql).not.toMatch(/l\.lesson_date/);
  });

  it('a lesson on a daylight-saving transition day keeps its school date', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));

    const mail = await sendThrough('booking_confirmation', lessonRow({ lesson_date: '2026-03-08', start_time: '09:00:00' }));

    expect(mail.html).toContain('Sunday, March 8, 2026');
    expect(mail.subject).toContain('9:00 AM');
  });

  it('coerces Postgres numeric string cost ("70.00") and duration ("120.0000000000000000") in booking confirmation', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));

    const mail = await sendThrough(
      'booking_confirmation',
      lessonRow({ cost: '70.00', duration: '120.0000000000000000' })
    );

    expect(mail.html).toContain('$70.00');
    expect(mail.text).toContain('- Cost: $70.00');
    expect(mail.html).toContain('120 minutes');
    expect(mail.text).toContain('- Duration: 120 minutes');
    expect(mail.html).not.toContain('120.00');
    expect(mail.html).not.toContain('NaN');
  });

  it.each<[string, string | number | null | undefined]>([
    ['string "0.00"', '0.00'],
    ['number 0', 0],
    ['empty string ""', ''],
    ['null', null],
    ['undefined', undefined],
  ])('booking confirmation treats %s cost identically (omits Cost line, never throws)', async (_label, cost) => {
    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));

    const mail = await sendThrough('booking_confirmation', lessonRow({ cost }));

    expect(mail.html).not.toContain('💰 Cost:');
    expect(mail.text).not.toContain('- Cost:');
    expect(mail.html).not.toContain('NaN');
    expect(mail.text).not.toContain('NaN');
  });

  it('getLessonDetails coerces Postgres numeric strings into real JS numbers at the boundary', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));
    const { NotificationProcessor } = await import('../services/notificationProcessor');
    const processor = new NotificationProcessor();

    mockClientQuery.mockResolvedValueOnce(
      queryResult([lessonRow({ cost: '70.00', duration: '120.00', vehicle_year: '2024' })])
    );

    const details = await (
      processor as unknown as {
        getLessonDetails: (
          lessonId: string,
          tenantId: string
        ) => Promise<{ cost?: number; duration: number; vehicleYear?: number } | null>;
      }
    ).getLessonDetails(LESSON_ID, TENANT_ID);

    expect(details).not.toBeNull();
    expect(details?.cost).toBe(70);
    expect(typeof details?.cost).toBe('number');
    expect(details?.duration).toBe(120);
    expect(typeof details?.duration).toBe('number');
    expect(details?.vehicleYear).toBe(2024);
    expect(typeof details?.vehicleYear).toBe('number');
  });
});
