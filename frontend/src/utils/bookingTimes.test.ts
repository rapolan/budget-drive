import { describe, expect, it } from 'vitest';
import type { RankedTimeSlot } from '@/types';
import { distanceWords, firstLook, lengthWords, lessonWords, nextLook, partOfDay, permitWarning, shortAddress, startTimes, stillToCome, studentSearch } from './bookingTimes';
import { datesOf, weekOf } from './lessonsCalendar';

const slot = (date: string, start: string, who: string, over: Partial<RankedTimeSlot> = {}) =>
  ({ date, startTimeLocal: start, endTimeLocal: '23:00', instructorId: who, instructorName: who, instructorZip: '92101', proximityScore: 70, outsideServiceArea: false, ...over }) as RankedTimeSlot;
const NOW = { today: '2026-12-24', time: '09:15' };

describe('startTimes', () => {
  it('each start time once a day, by time, with everyone in the server order', () => {
    const found = startTimes([slot('2026-12-29', '10:00', 'ben'), slot('2026-12-28', '13:00', 'ana'), slot('2026-12-29', '10:00', 'ana'), slot('2026-12-29', '09:00', 'cleo'), slot('2026-12-29', '10:00', 'ben')], NOW);
    expect(found.map((t) => [t.date, t.start, t.options.map((o) => o.instructorId)])).toEqual([
      ['2026-12-28', '13:00', ['ana']],
      ['2026-12-29', '09:00', ['cleo']],
      ['2026-12-29', '10:00', ['ben', 'ana']],
    ]);
  });
  it('leaves out what has started already, by the school clock', () => {
    const found = startTimes([slot('2026-12-23', '10:00', 'a'), slot('2026-12-24', '09:15', 'a'), slot('2026-12-24', '09:30', 'a')], NOW);
    expect(found.map((t) => t.start)).toEqual(['09:30']);
  });
});

it.each([['00:00', 'Morning'], ['05:30', 'Morning'], ['11:59', 'Morning'], ['12:00', 'Afternoon'], ['16:59', 'Afternoon'], ['17:00', 'Evening'], ['21:00', 'Evening'], ['23:45', 'Evening']])('%s is in the %s', (start, part) => {
  expect(partOfDay(start)).toBe(part);
});

describe('what is searched', () => {
  it('starts today and goes on to a Saturday, two weeks or a little more', () => {
    expect(firstLook('2026-12-24', '2026-12-24')).toEqual({ start: '2026-12-24', end: '2027-01-09' });
    expect(firstLook('2026-12-26', '2026-12-26')).toEqual({ start: '2026-12-26', end: '2027-01-09' });
    expect(firstLook('2026-12-27', '2026-12-27')).toEqual({ start: '2026-12-27', end: '2027-01-09' });
    // After a lesson later that week, the whole week is there to look at.
    expect(firstLook('2027-01-13', '2026-12-24')).toEqual({ start: '2027-01-10', end: '2027-01-30' });
  });
  it('no part of a week that is over; none at all when it all is', () => {
    expect(stillToCome({ start: '2026-12-20', end: '2026-12-26' }, '2026-12-24')).toEqual({ start: '2026-12-24', end: '2026-12-26' });
    expect(stillToCome({ start: '2026-12-20', end: '2026-12-26' }, '2026-12-27')).toBeNull();
    expect(stillToCome({ start: '2026-12-27', end: '2027-01-02' }, '2026-12-24')).toEqual({ start: '2026-12-27', end: '2027-01-02' });
  });
  it('further ahead: whole weeks, far below the 180 days of the server', () => {
    const look = nextLook('2027-01-09');
    expect(look).toEqual({ start: '2027-01-10', end: '2027-03-06' });
    expect(weekOf(look.start).start).toBe(look.start);
    expect(weekOf(look.end).end).toBe(look.end);
  });
  it.each([
    ['clocks go forward', '2027-03-14', '2027-03-20'],
    ['clocks go back', '2027-11-07', '2027-11-13'],
    ['New Year', '2026-12-27', '2027-01-02'],
  ])('%s: seven days, Sunday to Saturday, none twice and none missing', (_, start, end) => {
    const days = datesOf({ start, end });
    expect(new Set(days).size).toBe(7);
    for (const day of days) expect(weekOf(day)).toEqual({ start, end });
  });
});

describe('how far an instructor comes from', () => {
  const words = (...options: Partial<RankedTimeSlot>[]) => {
    const all = options.map((o, i) => slot('2026-12-29', '10:00', String(i), o));
    return all.map((o) => distanceWords(o, all));
  };
  it('one is the closest, and the others say how far', () => {
    expect(words({ proximityScore: 85 }, { proximityScore: 70 }, { proximityScore: 50 }, { proximityScore: 25 })).toEqual(['Closest', 'Nearby', 'A bit further', 'Far']);
  });
  it('two alike: neither is called the closest', () => {
    expect(words({ proximityScore: 85 }, { proximityScore: 85 }, { proximityScore: 50 })).toEqual(['Nearby', 'Nearby', 'A bit further']);
  });
  it('one alone is not the closest of anybody', () => {
    expect(words({ proximityScore: 100 })).toEqual(['Nearby']);
  });
  it('without a ZIP nobody knows, and the usual area is said as well', () => {
    expect(words({ proximityScore: 85, instructorZip: null }, { proximityScore: 50, outsideServiceArea: true })).toEqual(['Distance not known', 'A bit further, outside usual area']);
  });
});

describe('the permit', () => {
  const says = (expires: string | null, lesson = '2027-01-19', today = '2027-01-05') => {
    const w = permitWarning(expires, lesson, today);
    return w && w.bold + w.rest;
  };
  it.each([
    ['the day before the lesson', '2027-01-18', 'Permit expires Jan 18, before this lesson'],
    ['on the day of the lesson', '2027-01-19', null],
    ['the day after', '2027-01-20', null],
    ['yesterday', '2027-01-04', 'Permit expired Jan 4'],
    ['today', '2027-01-05', 'Permit expires Jan 5, before this lesson'],
    ['last year', '2026-12-30', 'Permit expired Dec 30, 2026'],
    ['as the server sends a date', '2027-01-18T00:00:00.000Z', 'Permit expires Jan 18, before this lesson'],
  ])('%s', (_, expires, words) => expect(says(expires)).toBe(words));
  it('nothing on file: nothing is said', () => expect(says(null)).toBeNull());
});

it('lengths and kinds in words', () => {
  expect([60, 90, 120, 75, 150].map(lengthWords)).toEqual(['1 hour', '1.5 hours', '2 hours', '75 minutes', '2.5 hours']);
  expect(lessonWords(120, 'behind_wheel')).toBe('2-hour drive');
  expect(lessonWords(90, 'road_test_prep')).toBe('1.5-hour road test prep');
  expect(lessonWords(75, 'behind_wheel')).toBe('75-minute drive');
  expect(lessonWords(75, 'classroom')).toBe('75-minute classroom lesson');
});

it('an address without its state and ZIP', () => {
  expect(shortAddress('342 Test Ave, National City, CA, 91950')).toBe('342 Test Ave, National City');
  expect(shortAddress('342 Test Ave, National City, CA 91950-1234')).toBe('342 Test Ave, National City');
  expect(shortAddress('Bayview High')).toBe('Bayview High');
});

it.each([
  ['Mia', 'Mia', null],
  ['mia@example.com', 'mia@example.com', null],
  ['0100', '0100', null],
  ['555-0100', '555-0100', null],
  ['5550100', '555-0100', null],
  ['619555', '(619) 555', null],
  ['(619) 555-01', '(619) 555-01', null],
  ['6195550100', '0100', '6195550100'],
  ['+1 619 555 0100', '0100', '6195550100'],
  ['Apt 5', 'Apt 5', null],
])('asked for "%s", the server is asked for "%s"', (text, term, phone) => {
  expect(studentSearch(text)).toEqual({ term, phone });
});
