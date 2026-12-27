import { describe, it, expect, beforeEach, vi } from 'vitest';
import { coerceFiniteNumber, coerceWholeMinutes } from '../utils/numericCoercion';
import {
  generate24HourReminderEmail,
  generate1HourReminderEmail,
  generateBookingConfirmationEmail,
  generateCancellationEmail,
} from '../templates/emailTemplates';
import {
  generateICSContent,
  sendLessonInviteEmail,
  type LessonInviteData,
} from '../services/lessonInviteService';

const sendMail = vi.fn();

vi.mock('../config/email', () => ({
  isEmailConfigured: () => true,
  getEmailConfig: () => ({
    auth: { user: 'smtp-user', pass: 'smtp-pass' },
    from: { name: 'Budget Driving School', email: 'noreply@example.com' },
  }),
  createEmailTransporter: () => ({ sendMail }),
}));

function baseLesson(overrides: Record<string, unknown> = {}) {
  return {
    studentName: 'Jane Student',
    instructorName: 'Priya Patel',
    lessonType: 'behind_wheel',
    lessonDate: 'Thursday, December 31, 2026',
    lessonTime: '5:30 PM',
    duration: 120 as number | string | null | undefined,
    vehicleInfo: '2024 Toyota Corolla',
    cost: 70 as number | string | null | undefined,
    ...overrides,
  };
}

function baseInviteData(overrides: Partial<LessonInviteData> = {}): LessonInviteData {
  return {
    lessonId: 'lesson-1',
    studentName: 'Jane Student',
    studentPhone: '555-0100',
    instructorName: 'Priya Patel',
    instructorEmail: 'priya@example.com',
    lessonDate: '2026-12-31',
    startTime: '17:30:00',
    endTime: '19:30:00',
    lessonType: 'behind_wheel',
    duration: 120,
    lessonNumber: 2,
    hoursRequired: 6,
    standardLessonLengthMinutes: 120,
    pickupAddress: '123 Main St',
    tenantName: 'Budget Driving School',
    timezone: 'America/Los_Angeles',
    ...overrides,
  };
}

describe('numericCoercion helpers', () => {
  it('coerces Postgres numeric strings and finite numbers accurately', () => {
    expect(coerceFiniteNumber('70.00')).toBe(70);
    expect(coerceFiniteNumber('70.50')).toBe(70.5);
    expect(coerceFiniteNumber(' 120.00 ')).toBe(120);
    expect(coerceFiniteNumber(70)).toBe(70);
    expect(coerceFiniteNumber('0.00')).toBe(0);
    expect(coerceFiniteNumber(0)).toBe(0);
  });

  it('returns undefined (never NaN) for empty, null, undefined, or non-finite values', () => {
    expect(coerceFiniteNumber('')).toBeUndefined();
    expect(coerceFiniteNumber('   ')).toBeUndefined();
    expect(coerceFiniteNumber(null)).toBeUndefined();
    expect(coerceFiniteNumber(undefined)).toBeUndefined();
    expect(coerceFiniteNumber('not-a-number')).toBeUndefined();
    expect(coerceFiniteNumber(Number.NaN)).toBeUndefined();
    expect(coerceFiniteNumber(Number.POSITIVE_INFINITY)).toBeUndefined();
  });

  it('rounds numeric strings into whole minutes', () => {
    expect(coerceWholeMinutes('120.00')).toBe(120);
    expect(coerceWholeMinutes('120.0000000000000000')).toBe(120);
    expect(coerceWholeMinutes(90)).toBe(90);
    expect(coerceWholeMinutes('0.00')).toBe(0);
    expect(coerceWholeMinutes('')).toBeUndefined();
    expect(coerceWholeMinutes(null)).toBeUndefined();
  });
});

describe('emailTemplates numeric string handling (cost & duration)', () => {
  it('booking confirmation formats Postgres string "70.00" identically to number 70', () => {
    const fromString = generateBookingConfirmationEmail(baseLesson({ cost: '70.00' }), 'jane@example.com');
    const fromNumber = generateBookingConfirmationEmail(baseLesson({ cost: 70 }), 'jane@example.com');

    expect(fromString).toEqual(fromNumber);
    expect(fromString.html).toContain('$70.00');
    expect(fromString.text).toContain('- Cost: $70.00');
    expect(fromString.html).not.toContain('NaN');
    expect(fromString.text).not.toContain('NaN');
  });

  it.each<[string, number | string | null | undefined]>([
    ['string "0.00"', '0.00'],
    ['number 0', 0],
    ['empty string ""', ''],
    ['null', null],
    ['undefined', undefined],
    ['non-numeric string', 'abc'],
  ])('booking confirmation with %s omits the Cost line identically to 0 and never throws or prints NaN', (_label, cost) => {
    const baselineZero = generateBookingConfirmationEmail(baseLesson({ cost: 0 }), 'jane@example.com');
    const actual = generateBookingConfirmationEmail(baseLesson({ cost }), 'jane@example.com');

    expect(actual).toEqual(baselineZero);
    expect(actual.html).not.toContain('💰 Cost:');
    expect(actual.text).not.toContain('- Cost:');
    expect(actual.html).not.toContain('NaN');
    expect(actual.text).not.toContain('NaN');
  });

  it.each<[string, number | string | null | undefined]>([
    ['string "70.00"', '70.00'],
    ['number 70', 70],
    ['string "0.00"', '0.00'],
    ['number 0', 0],
    ['empty string ""', ''],
    ['null', null],
    ['undefined', undefined],
  ])('reminder and cancellation templates never throw or print NaN when cost is %s', (_label, cost) => {
    const lesson = baseLesson({ cost });

    for (const template of [
      generate24HourReminderEmail(lesson, 'jane@example.com'),
      generate1HourReminderEmail(lesson, 'jane@example.com'),
      generateCancellationEmail(lesson, 'jane@example.com', 'Weather'),
    ]) {
      expect(template.subject).not.toContain('NaN');
      expect(template.html).not.toContain('NaN');
      expect(template.text).not.toContain('NaN');
    }
  });

  it('confirmation and reminder templates format duration "120.00" identically to 120 (whole minutes, never 120.00)', () => {
    const generators = [
      generateBookingConfirmationEmail,
      generate24HourReminderEmail,
      generate1HourReminderEmail,
    ];

    for (const generate of generators) {
      const fromString = generate(baseLesson({ duration: '120.00' }), 'jane@example.com');
      const fromHighPrecision = generate(baseLesson({ duration: '120.0000000000000000' }), 'jane@example.com');
      const fromNumber = generate(baseLesson({ duration: 120 }), 'jane@example.com');

      expect(fromString).toEqual(fromNumber);
      expect(fromHighPrecision).toEqual(fromNumber);
      expect(fromString.html).toContain('120 minutes');
      expect(fromString.text).toContain('120 minutes');
      expect(fromString.html).not.toContain('120.00');
      expect(fromString.text).not.toContain('120.00');
    }
  });

  it('cancellation template accepts string duration "120.00" without throwing', () => {
    const fromString = generateCancellationEmail(baseLesson({ duration: '120.00' }), 'jane@example.com');
    const fromNumber = generateCancellationEmail(baseLesson({ duration: 120 }), 'jane@example.com');
    expect(fromString).toEqual(fromNumber);
  });

  it.each<[string, string | null | undefined]>([
    ['empty string ""', ''],
    ['null', null],
    ['undefined', undefined],
  ])('templates never print NaN when duration is %s', (_label, duration) => {
    for (const template of [
      generateBookingConfirmationEmail(baseLesson({ duration }), 'jane@example.com'),
      generate24HourReminderEmail(baseLesson({ duration }), 'jane@example.com'),
      generate1HourReminderEmail(baseLesson({ duration }), 'jane@example.com'),
    ]) {
      expect(template.html).toContain('0 minutes');
      expect(template.text).toContain('0 minutes');
      expect(template.html).not.toContain('NaN');
      expect(template.text).not.toContain('NaN');
    }
  });
});

describe('lessonInviteService defensive numeric string handling', () => {
  beforeEach(() => {
    sendMail.mockReset();
    sendMail.mockResolvedValue({});
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('generateICSContent and sendLessonInviteEmail render duration "120.00" as whole "120 minutes", never "120.00"', async () => {
    const stringDurationInvite = baseInviteData({
      duration: '120.00' as unknown as number,
      hoursRequired: '6.00' as unknown as number,
      standardLessonLengthMinutes: 120,
    });
    const numberDurationInvite = baseInviteData({ duration: 120, hoursRequired: 6 });

    const icsFromString = generateICSContent(stringDurationInvite);
    expect(icsFromString).toContain('Duration: 120 minutes');
    expect(icsFromString).not.toContain('120.00');
    expect(icsFromString).toContain('Lesson: 2 of 3');

    await sendLessonInviteEmail(stringDurationInvite);
    await sendLessonInviteEmail(numberDurationInvite);

    const [mailFromString] = sendMail.mock.calls[0];
    const [mailFromNumber] = sendMail.mock.calls[1];

    expect(mailFromString.html).toBe(mailFromNumber.html);
    expect(mailFromString.text).toBe(mailFromNumber.text);
    expect(mailFromString.html).toContain('120 minutes');
    expect(mailFromString.text).toContain('Duration: 120 minutes');
    expect(mailFromString.html).not.toContain('120.00');
    expect(mailFromString.text).not.toContain('120.00');
  });
});
