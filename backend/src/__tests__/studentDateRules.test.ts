import { describe, it, expect } from 'vitest';
import { isCalendarDate, checkStudentDateFormats, checkPermitDateOrder } from '../utils/studentDateRules';

/**
 * The student date rules shared by the student page (PUT /students/:id) and
 * Record from worksheet, both through studentService.updateStudent
 * (docs/ARCHITECTURE.md §74, "Student details from the worksheet").
 */
describe('isCalendarDate', () => {
  it('accepts real YYYY-MM-DD dates only', () => {
    for (const ok of ['2009-03-14', '2024-02-29', '2000-12-31']) expect(isCalendarDate(ok), ok).toBe(true);
    for (const bad of ['2009-02-30', '2023-02-29', '2025-13-01', '2025-00-10', '14/03/2009', '2009-3-14', '2009-03-14T00:00:00Z', 'tomorrow', ''])
      expect(isCalendarDate(bad), bad).toBe(false);
  });
});

describe('checkStudentDateFormats', () => {
  it('passes absent, null and empty values (empty clears a date on the student page, as today)', () => {
    expect(() => checkStudentDateFormats({})).not.toThrow();
    expect(() => checkStudentDateFormats({ dateOfBirth: null, learnerPermitIssueDate: '', learnerPermitExpiration: undefined })).not.toThrow();
    expect(() => checkStudentDateFormats({ dateOfBirth: '2009-03-14', phone: 'not a date' })).not.toThrow();
  });

  it('a bad date is a 400 naming the field', () => {
    for (const [field, label] of [
      ['dateOfBirth', /date of birth/i],
      ['learnerPermitIssueDate', /permit issue date/i],
      ['learnerPermitExpiration', /permit expiration/i],
    ] as const) {
      try {
        checkStudentDateFormats({ [field]: '2009-02-30' });
        throw new Error('expected a throw');
      } catch (err) {
        expect((err as { statusCode?: number }).statusCode, field).toBe(400);
        expect((err as Error).message, field).toMatch(label);
      }
    }
    expect(() => checkStudentDateFormats({ dateOfBirth: 20090314 })).toThrow(/date of birth/i);
  });
});

describe('checkPermitDateOrder', () => {
  const onFile = { issueDate: '2025-03-01', expiration: '2026-03-01' };

  it('refuses an issue date after the expiration when either permit date changes', () => {
    expect(() => checkPermitDateOrder({ learnerPermitExpiration: '2025-02-01' }, onFile)).toThrow(/expiration/i);
    expect(() => checkPermitDateOrder({ learnerPermitIssueDate: '2026-04-01' }, onFile)).toThrow(/expiration/i);
    expect(() => checkPermitDateOrder({ learnerPermitIssueDate: '2026-04-01', learnerPermitExpiration: '2026-01-01' }, { issueDate: null, expiration: null })).toThrow(/expiration/i);
  });

  it('allows the same day and a valid change', () => {
    expect(() => checkPermitDateOrder({ learnerPermitExpiration: '2025-03-01' }, onFile)).not.toThrow();
    expect(() => checkPermitDateOrder({ learnerPermitExpiration: '2026-09-01' }, onFile)).not.toThrow();
  });

  it('skips the check when no permit date changes, even with bad dates already on file', () => {
    const bad = { issueDate: '2026-05-01', expiration: '2025-05-01' };
    expect(() => checkPermitDateOrder({}, bad)).not.toThrow();
    expect(() => checkPermitDateOrder({ dateOfBirth: '2009-01-01' }, bad)).not.toThrow();
    // The student page sends both dates on every save, unchanged.
    expect(() => checkPermitDateOrder({ learnerPermitIssueDate: '2026-05-01', learnerPermitExpiration: '2025-05-01' }, bad)).not.toThrow();
  });

  it('skips when one date is missing after the change', () => {
    expect(() => checkPermitDateOrder({ learnerPermitExpiration: '' }, onFile)).not.toThrow();
    expect(() => checkPermitDateOrder({ learnerPermitIssueDate: '2026-04-01' }, { issueDate: null, expiration: null })).not.toThrow();
  });
});
