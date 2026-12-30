import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as templates from '../templates/emailTemplates';
import { generateICSContent, sendLessonInviteEmail, type LessonInviteData } from '../services/lessonInviteService';

// docs/ARCHITECTURE.md §23: BSV is off, so no email or calendar file a
// student, a parent or an instructor gets may say or suggest it is running.
const FORBIDDEN = /blockchain|on-chain|\bBSV\b|satoshi|\bsats\b|\d[ -]sat\b|MNEE|Protocol \(BDP\)|Powered by/i;

const sendMail = vi.fn();
vi.mock('../config/email', () => ({
  isEmailConfigured: () => true,
  getEmailConfig: () => ({ auth: { user: 'u', pass: 'p' }, from: { name: 'Riverside School', email: 'office@example.com' } }),
  createEmailTransporter: () => ({ sendMail }),
}));

const lesson = {
  studentName: 'Jane Student', instructorName: 'Ira Teacher', lessonType: 'behind_wheel', lessonDate: 'Thursday, December 31, 2026', lessonTime: '5:30 PM', duration: 120,
  vehicleInfo: 'Blue Corolla', cost: '70.00',
};
const EMAILS: Record<string, () => { subject: string; html: string; text: string }> = {
  generate24HourReminderEmail: () => templates.generate24HourReminderEmail(lesson, 'jane@example.com'),
  generate1HourReminderEmail: () => templates.generate1HourReminderEmail(lesson, 'jane@example.com'),
  generateBookingConfirmationEmail: () => templates.generateBookingConfirmationEmail(lesson, 'jane@example.com'),
  generateCancellationEmail: () => templates.generateCancellationEmail(lesson, 'jane@example.com', 'The car is in the shop'),
  generateCloseOutSummaryEmail: () =>
    templates.generateCloseOutSummaryEmail({ studentName: 'Jane Student', lessons: [{ lessonDate: lesson.lessonDate, lessonTime: '5:30 PM', instructorName: 'Ira Teacher' }] }, 'jane@example.com'),
};
const invite: LessonInviteData = {
  lessonId: 'l-1', studentName: 'Jane Student', studentPhone: '555-0100', instructorName: 'Ira Teacher', instructorEmail: 'ira@example.com', lessonDate: '2026-12-31',
  startTime: '17:30:00', endTime: '19:30:00', lessonType: 'behind_wheel', duration: 120, lessonNumber: 2, hoursRequired: 6, standardLessonLengthMinutes: 120,
  pickupAddress: '123 Main St', tenantName: 'Riverside School', timezone: 'America/Los_Angeles',
};

describe('what is sent while BSV is off', () => {
  beforeEach(() => sendMail.mockReset().mockResolvedValue({ messageId: 'm' }));

  it('this list holds every email there is', () => {
    expect(Object.keys(templates).filter((name) => /^generate/.test(name)).sort()).toEqual(Object.keys(EMAILS).sort());
  });

  it.each(Object.entries(EMAILS))('%s says nothing about it, and keeps the lesson and the school', (_name, make) => {
    const { subject, html, text } = make();
    for (const part of [subject, html, text]) expect(part).not.toMatch(FORBIDDEN);
    for (const part of [html, text]) {
      for (const fact of ['Jane Student', 'Ira Teacher', lesson.lessonDate, '5:30 PM', 'Riverside School', 'office@example.com']) expect(part).toContain(fact);
    }
    expect(text).not.toMatch(/---\s*$/);
  });

  it('nor do the invite to the instructor and its calendar file', async () => {
    await sendLessonInviteEmail(invite);
    const mail = sendMail.mock.calls[0][0];
    for (const part of [mail.subject, mail.html, mail.text, generateICSContent(invite)]) expect(part).not.toMatch(FORBIDDEN);
  });
});
