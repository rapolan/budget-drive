import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generate1HourReminderEmail, generate24HourReminderEmail, generateBookingConfirmationEmail, generateCancellationEmail,
} from '../templates/emailTemplates';
import { generateICSContent, sendLessonInviteEmail, type LessonInviteData } from '../services/lessonInviteService';

const sendMail = vi.fn();
vi.mock('../config/email', () => ({
  isEmailConfigured: () => true,
  getEmailConfig: () => ({ auth: { user: 'u', pass: 'p' }, from: { name: 'School', email: 'noreply@example.com' } }),
  createEmailTransporter: () => ({ sendMail }),
}));

/** An email says the kind of a lesson as the app does (frontend utils/lessonKind.ts, §119), never as the database has it. */
const KINDS = [
  ['behind_wheel', 'Behind the wheel'],
  ['classroom', 'Classroom'],
  ['road_test_prep', 'Road test prep'],
] as const;

const lesson = (lessonType: string) => ({
  studentName: 'Jane Student', instructorName: 'Ira Teacher', lessonType, lessonDate: 'Thursday, December 31, 2026', lessonTime: '5:30 PM', duration: 120, cost: 70,
});
const invite = (lessonType: string): LessonInviteData => ({
  lessonId: 'l-1', studentName: 'Jane Student', studentPhone: '555-0100', instructorName: 'Ira Teacher', instructorEmail: 'ira@example.com',
  lessonDate: '2026-12-31', startTime: '17:30:00', endTime: '19:30:00', lessonType, duration: 120, lessonNumber: 2, hoursRequired: 6,
  standardLessonLengthMinutes: 120, pickupAddress: '123 Main St', tenantName: 'School', timezone: 'America/Los_Angeles',
});

describe.each(KINDS)('a lesson of the kind %s', (kind, words) => {
  beforeEach(() => sendMail.mockReset().mockResolvedValue({ messageId: 'm' }));

  it.each([
    ['24 hours before', generate24HourReminderEmail],
    ['1 hour before', generate1HourReminderEmail],
    ['booked', generateBookingConfirmationEmail],
    ['cancelled', generateCancellationEmail],
  ])('the email "%s" never shows the database\'s word', (_, generate) => {
    const { subject, html, text } = generate(lesson(kind), 'jane@example.com');
    for (const part of [subject, html, text]) expect(part).not.toMatch(/behind_wheel|road_test_prep/);
    if (/Lesson Type/.test(html)) expect(html).toContain(`>${words}</span>`);
    if (/Lesson Type/.test(text)) expect(text).toContain(`Lesson Type: ${words}\n`);
  });

  it('nor do the invite to the instructor and its calendar entry', async () => {
    await sendLessonInviteEmail(invite(kind));
    const { html, text } = sendMail.mock.calls[0][0];
    expect(html).toContain(`>${words}</td>`);
    expect(text).toContain(`Lesson Type: ${words}\n`);
    expect(generateICSContent(invite(kind))).toContain(`Lesson Type: ${words}`);
    expect(html + text + generateICSContent(invite(kind))).not.toMatch(/behind[_ ]wheel(?! )|road_test_prep/);
  });
});

it('a word nobody knows is shown without its underscores, and nothing is lost', () => {
  expect(generateBookingConfirmationEmail(lesson('some_new_kind'), 'jane@example.com').text).toContain('Lesson Type: Some new kind\n');
});
