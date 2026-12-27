import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

// email-dates-tenant-time: the lesson invite email (subject, body and the
// attached .ics) for a school lesson in the evening. The lesson's date is
// read as `date::text` (never a pg Date) and rendered in the school's zone.

const sendMail = vi.fn();

vi.mock('../config/database', () => ({ query: mockQuery }));
vi.mock('../config/email', () => ({
  isEmailConfigured: () => true,
  getEmailConfig: () => ({
    auth: { user: 'smtp-user', pass: 'smtp-pass' },
    from: { name: 'Budget Driving School', email: 'noreply@example.com' },
  }),
  createEmailTransporter: () => ({ sendMail }),
}));

function inviteLessonRow(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

describe('lesson invite email shows the school date and time', () => {
  beforeEach(() => {
    resetMockQuery();
    sendMail.mockReset();
    sendMail.mockResolvedValue({});
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('an evening Pacific lesson on Dec 31 is Dec 31 at 5:30 PM in subject and body, and 01:30Z Jan 1 only inside the .ics instant', async () => {
    const { sendLessonInviteForLesson } = await import('../services/lessonInviteService');
    mockQuery
      .mockResolvedValueOnce(queryResult([inviteLessonRow()])) // lesson join
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings

    const sent = await sendLessonInviteForLesson('lesson-1', 'tenant-1');

    expect(sent).toBe(true);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.subject).toBe('📅 New Lesson Scheduled - Thursday, December 31, 2026 at 5:30 PM');
    expect(mail.html).toContain('Thursday, December 31, 2026');
    expect(mail.html).toContain('5:30 PM - 7:30 PM');
    expect(mail.text).toContain('Date: Thursday, December 31, 2026');
    expect(mail.text).toContain('Time: 5:30 PM - 7:30 PM');
    expect(mail.attachments[0].content).toContain('DTSTART:20270101T013000Z');
    expect(mail.attachments[0].content).toContain('DTEND:20270101T033000Z');
  });

  it("the total in the .ics goes by the school's own lesson length", async () => {
    const { sendLessonInviteForLesson } = await import('../services/lessonInviteService');
    for (const standard_lesson_length_minutes of [120, 60]) {
      mockQuery
        .mockResolvedValueOnce(queryResult([inviteLessonRow()]))
        .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles', standard_lesson_length_minutes }]));
      await sendLessonInviteForLesson('lesson-1', 'tenant-1');
    }
    const [twoHours, oneHour] = sendMail.mock.calls.map(([mail]) => mail.attachments[0].content as string);
    expect(twoHours).toContain('Lesson: 2 of 3');
    expect(oneHour).toContain('Lesson: 2 of 6');
  });

  it('reads the lesson date as text in SQL and scopes the lookup to the tenant', async () => {
    const { sendLessonInviteForLesson } = await import('../services/lessonInviteService');
    mockQuery
      .mockResolvedValueOnce(queryResult([inviteLessonRow()]))
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));

    await sendLessonInviteForLesson('lesson-1', 'tenant-1');

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/l\.date::text as lesson_date/);
    expect(sql).toMatch(/l\.tenant_id = \$2|AND l\.tenant_id = \$2/);
    expect(params).toEqual(['lesson-1', 'tenant-1']);
  });

  it('a lesson on the spring-forward day keeps its school date and its .ics instant uses the PDT offset', async () => {
    const { sendLessonInviteForLesson } = await import('../services/lessonInviteService');
    mockQuery
      .mockResolvedValueOnce(queryResult([inviteLessonRow({ lesson_date: '2026-03-08', start_time: '09:00:00', end_time: '10:00:00' })]))
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));

    await sendLessonInviteForLesson('lesson-1', 'tenant-1');

    const mail = sendMail.mock.calls[0][0];
    expect(mail.subject).toBe('📅 New Lesson Scheduled - Sunday, March 8, 2026 at 9:00 AM');
    expect(mail.attachments[0].content).toContain('DTSTART:20260308T160000Z'); // 9:00 PDT = 16:00Z
  });

  it('coerces Postgres numeric string duration ("120.00") and hours_required ("6.00") to whole minutes', async () => {
    const { sendLessonInviteForLesson } = await import('../services/lessonInviteService');
    mockQuery
      .mockResolvedValueOnce(
        queryResult([inviteLessonRow({ duration: '120.00', hours_required: '6.00', lesson_number: 2 })])
      )
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }]));

    const sent = await sendLessonInviteForLesson('lesson-1', 'tenant-1');

    expect(sent).toBe(true);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.html).toContain('120 minutes');
    expect(mail.text).toContain('Duration: 120 minutes');
    expect(mail.attachments[0].content).toContain('Duration: 120 minutes');
    expect(mail.attachments[0].content).toContain('Lesson: 2 of 3');
    expect(mail.html).not.toContain('120.00');
    expect(mail.text).not.toContain('120.00');
    expect(mail.attachments[0].content).not.toContain('120.00');
  });
});
