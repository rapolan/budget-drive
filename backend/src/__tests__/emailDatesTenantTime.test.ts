import { describe, it, expect } from 'vitest';
import {
  formatTenantDateLong,
  formatWallClockTime12h,
  instantBeforeTenantWallClock,
  utcTimestampParamSql,
  formatInTenantZone,
} from '../utils/tenantTime';

// email-dates-tenant-time: the pure helpers behind every lesson date/time
// printed in an outgoing email and every reminder send time. A lesson's
// date/start_time are the SCHOOL's wall-clock (docs/ARCHITECTURE.md section
// 7), so these tests use a Pacific school and instants where the UTC date
// and the school's date disagree. Nothing here reads the process's own zone,
// so the file passes under any machine TZ and at any time of day (it is run
// under several TZ values in verification - see docs/TESTING.md).

const PACIFIC = 'America/Los_Angeles';

describe('formatTenantDateLong - the school calendar day, never a UTC re-read', () => {
  it('keeps the school date for an evening lesson that is already the next day in UTC', () => {
    // 5:30 PM PST on Dec 31 is 01:30 UTC on Jan 1.
    const lessonInstant = new Date('2027-01-01T01:30:00Z');
    expect(lessonInstant.toISOString().slice(0, 10)).toBe('2027-01-01'); // UTC says Jan 1
    expect(formatTenantDateLong('2026-12-31', PACIFIC)).toBe('Thursday, December 31, 2026');
  });

  it('renders the same school date regardless of which timezone the school is in', () => {
    expect(formatTenantDateLong('2026-07-15', 'America/Los_Angeles')).toBe('Wednesday, July 15, 2026');
    expect(formatTenantDateLong('2026-07-15', 'America/New_York')).toBe('Wednesday, July 15, 2026');
    expect(formatTenantDateLong('2026-07-15', 'Pacific/Kiritimati')).toBe('Wednesday, July 15, 2026');
  });

  it('renders the right day on both daylight-saving transition days', () => {
    expect(formatTenantDateLong('2026-03-08', PACIFIC)).toBe('Sunday, March 8, 2026'); // spring forward
    expect(formatTenantDateLong('2026-11-01', PACIFIC)).toBe('Sunday, November 1, 2026'); // fall back
  });
});

describe('formatWallClockTime12h - the school clock reading as 12-hour text', () => {
  it.each([
    ['17:30:00', '5:30 PM'],
    ['17:30', '5:30 PM'],
    ['00:05:00', '12:05 AM'],
    ['12:00:00', '12:00 PM'],
    ['09:00:00', '9:00 AM'],
    ['23:59:59', '11:59 PM'],
  ])('%s -> %s', (input, expected) => {
    expect(formatWallClockTime12h(input)).toBe(expected);
  });

  it('returns an unrecognised value unchanged instead of printing NaN', () => {
    expect(formatWallClockTime12h('not a time')).toBe('not a time');
    expect(formatWallClockTime12h('')).toBe('');
  });
});

describe('instantBeforeTenantWallClock - reminder due times are real elapsed hours', () => {
  it('an evening Pacific lesson near midnight UTC: 24h reminder is due the previous evening, school time', () => {
    // Lesson: Dec 31 5:30 PM PST = 2027-01-01T01:30Z.
    const due = instantBeforeTenantWallClock('2026-12-31', '17:30:00', PACIFIC, 24);
    expect(due.toISOString()).toBe('2026-12-31T01:30:00.000Z');
    expect(formatInTenantZone(due, PACIFIC, 'yyyy-MM-dd HH:mm')).toBe('2026-12-30 17:30');

    const oneHour = instantBeforeTenantWallClock('2026-12-31', '17:30:00', PACIFIC, 1);
    expect(oneHour.toISOString()).toBe('2027-01-01T00:30:00.000Z');
    expect(formatInTenantZone(oneHour, PACIFIC, 'yyyy-MM-dd HH:mm')).toBe('2026-12-31 16:30');
  });

  it('across spring-forward, 24h before a 9:00 AM lesson is 8:00 AM the day before (23 local hours earlier, 24 real hours)', () => {
    // Mar 8 2026 9:00 AM PDT = 16:00Z; Mar 7 is still PST (UTC-8).
    const due = instantBeforeTenantWallClock('2026-03-08', '09:00:00', PACIFIC, 24);
    expect(due.toISOString()).toBe('2026-03-07T16:00:00.000Z');
    expect(formatInTenantZone(due, PACIFIC, 'yyyy-MM-dd HH:mm')).toBe('2026-03-07 08:00');
  });

  it('across fall-back, 24h before a 9:00 AM lesson is 10:00 AM the day before', () => {
    // Nov 1 2026 9:00 AM PST = 17:00Z; Oct 31 is still PDT (UTC-7).
    const due = instantBeforeTenantWallClock('2026-11-01', '09:00:00', PACIFIC, 24);
    expect(due.toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(formatInTenantZone(due, PACIFIC, 'yyyy-MM-dd HH:mm')).toBe('2026-10-31 10:00');
  });

  it('1h before the first lesson slot after the spring-forward gap is 1:00 AM PST', () => {
    // 2:00-2:59 AM does not exist on Mar 8 2026; 3:00 AM PDT = 10:00Z.
    const due = instantBeforeTenantWallClock('2026-03-08', '03:00:00', PACIFIC, 1);
    expect(due.toISOString()).toBe('2026-03-08T09:00:00.000Z');
    expect(formatInTenantZone(due, PACIFIC, 'yyyy-MM-dd HH:mm')).toBe('2026-03-08 01:00');
  });

  it('honours the school zone: the same wall-clock in a different zone is a different instant', () => {
    const due = instantBeforeTenantWallClock('2026-07-15', '17:30:00', 'America/New_York', 24);
    expect(due.toISOString()).toBe('2026-07-14T21:30:00.000Z'); // EDT, UTC-4
  });
});

describe('utcTimestampParamSql - writing an instant into a UTC wall-clock column', () => {
  it('parses the bound ISO string as timestamptz and converts to UTC wall-clock in SQL', () => {
    expect(utcTimestampParamSql(6)).toBe(`($6::timestamptz AT TIME ZONE 'UTC')`);
  });
});
