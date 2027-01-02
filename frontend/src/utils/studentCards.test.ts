// What a card says about an adult, whose program only the office can call
// finished (docs/ARCHITECTURE.md §110), and that a minor's says what it did.
import { describe, expect, it } from 'vitest';
import type { OverviewStudent } from '@/api/students';
import { TODAY, book, btw, extraRunning, lessonOn, call, classroom, fee, finish, finished, hours, mark, minor, online, pay, row } from '@/test/studentsPage';
import { ageWords, cardView, lessonsCounted, lessonToBook, nameLabel, nameSpoken, programWords, type Viewer } from './studentCards';

const office = { canWrite: true, canSeeMoney: true };
const VIEWERS: Record<string, Viewer> = {
  'owner or admin': { ...office, isManager: true },
  staff: { ...office, isManager: false },
  viewer: { canWrite: false, isManager: false, canSeeMoney: false },
};
const manager = VIEWERS['owner or admin'];
const see = (over: object, viewer = manager, today = TODAY, program?: 'btw' | 'de') => cardView(row('Nora Hayes', { ...over }) as OverviewStudent, today, viewer, program);
/** "1 to go" doesn't break over two lines. */
const plain = (words: string | null) => words?.replace(/\u00a0/g, ' ');
const words = (view: ReturnType<typeof cardView>) => view.steps.map(({ step }) => step);
const adult = (done: number, planned = done, over: object = {}) => book({ ...btw(done, planned, 'lessons'), ...over });
const EMPTY_RING = { filled: 0, done: false };

describe('an adult with lessons done and none booked', () => {
  it.each([
    ['owner or admin', ['finish', 'book']],
    ['staff', ['finish', 'book']],
    ['viewer', []],
  ])('%s: %j, and everyone reads the same words', (who, steps) => {
    const view = see(adult(2), VIEWERS[who]);
    expect(words(view)).toEqual(steps);
    expect(view).toMatchObject({ line: '2 lessons done, none booked', tone: 'accent', bold: null, progress: '2 lessons done' });
    expect(view.ring).toEqual({ text: '2', unit: 'done', spoken: '2 lessons done', ...EMPTY_RING });
  });

  it('Finish is green, Book the accent', () => {
    expect(see(adult(2)).steps).toEqual([{ step: 'finish', tone: 'done' }, { step: 'book', tone: 'accent' }]);
  });

  it('one lesson is one lesson', () => {
    const view = see(adult(1));
    expect(view).toMatchObject({ line: '1 lesson done, none booked', progress: '1 lesson done' });
    expect(view.ring.spoken).toBe('1 lesson done');
  });

  it('a missed lesson is no lesson to come: 2 of 3 done, none booked', () => {
    expect(words(see(adult(2, 3)))).toEqual(['finish', 'book']);
    expect(see(adult(2, 3)).ring.text).toBe('2');
  });

  it('also when they are in driver education', () => {
    const both = { ...classroom(2), ...btw(2, 2, 'lessons') };
    expect(words(see(book(both)))).toEqual(['finish', 'book']);
    expect(words(see(book({ ...online(3), ...btw(2, 2, 'lessons') })))).toEqual(['finish', 'book']);
    // Filtered to driver education the ring counts the class, as before.
    expect(see(book(both), manager, TODAY, 'de').ring.spoken).toBe('2 of 4 class days');
  });

  it('from the 18th birthday on, by the school\'s day', () => {
    const born = { dateOfBirth: '2008-12-24T00:00:00.000Z' };
    expect(words(see(adult(2, 2, born), manager, '2026-12-23'))).toEqual(['book']);
    expect(words(see(adult(2, 2, born), manager, '2026-12-24'))).toEqual(['finish', 'book']);
    // The school's day isn't known yet.
    expect(words(see(adult(2, 2, born), manager, ''))).toEqual(['book']);
  });
});

describe('not both buttons', () => {
  it.each([
    ['no lesson done', adult(0), ['book'], 'No lesson booked'],
    ['a past lesson nobody marked', adult(1, 2, { scheduledLessons: 1 }), ['book'], 'No lesson booked'],
    ['a lesson to come', { ...btw(1, 2, 'lessons'), scheduledLessons: 1, nextLesson: { id: 'l', date: TODAY, startTime: '08:00:00' } }, [], 'Today, 8:00 AM'],
    ['a call to make', call({ code: 'no_show', date: TODAY }, btw(2, 3, 'lessons')), ['call'], 'No-show today'],
    ['money owed', pay(150, true, btw(2, 2, 'lessons')), ['pay'], 'No lesson booked'],
    ['a fee', fee(40, btw(2, 2, 'lessons')), ['pay'], 'No lesson booked'],
    ['the hours track', book(btw(2, 3)), ['book'], 'No lesson booked'],
    ['only an older classroom lesson on the calendar', book({ ...btw(2, 3), scheduledLessons: 1, scheduledDrivingLessons: 0, nextLesson: lessonOn('2026-12-26') }), ['book'], 'No driving lesson booked'],
    ['the hours track, every hour done', finish(), ['finish'], 'Ready to finish'],
    ['a minor', book({ ...minor, ...btw(2, 3) }), ['book'], 'No lesson booked'],
    ['a minor pinned to the lessons track', adult(2, 2, minor), ['book'], '2 lessons done, none booked'],
    ['no birth date', adult(2, 2, { dateOfBirth: null }), ['book'], '2 lessons done, none booked'],
    ['program not active', adult(2, 2, { activeEnrollment: { ...btw(2, 2).activeEnrollment, status: 'suspended' } }), ['book'], 'No lesson booked'],
  ])('%s', (_who, over, steps, line) => {
    const view = see(over);
    expect(words(view)).toEqual(steps);
    expect(view.line).toBe(line);
  });
});

describe('the ring', () => {
  it.each([
    [0, 0, '0', 'No lessons yet'],
    [0, 3, '0', 'No lessons yet'],
    [1, 3, '1', '1 lesson done'],
    [4, 4, '4', '4 lessons done'],
  ])('lessons track, %s of %s booked: only what is done, never filled, never green', (done, planned, text, spoken) => {
    const view = see({ ...btw(done, planned, 'lessons') });
    expect(view.ring).toEqual({ text, unit: 'done', spoken, ...EMPTY_RING });
    expect(view.progress).toBe(spoken);
  });

  it.each([
    ['a minor under way', book({ ...minor, ...btw(1, 3) }), { text: '2/6', unit: 'hours', spoken: '2 of 6 driving hours', filled: 0.33, done: false }, 'No lesson booked', '1 lesson done, 2 to go'],
    ['a minor who is done', finish(minor), { text: '6/6', unit: 'hours', spoken: '6 of 6 driving hours', filled: 1, done: true }, 'Ready to finish', '3 lessons done'],
  ])('%s: the hours in the ring, the lessons on a line of their own, and the bar in the list', (_who, over, ring, line, lessons) => {
    const view = see(over);
    expect(view).toMatchObject({ ring, line, progress: null });
    expect(plain(view.lessons)).toBe(lessons);
    expect(view.steps).toHaveLength(1);
  });

  // The server sends no count with a completed program (computeStudentProgress).
  const completed = { progress: { track: 'completed', percentComplete: 100, displayLabel: 'Completed' }, activeEnrollment: null };
  const CHECK = { text: '', spoken: 'Program completed', filled: 1, done: true, check: true };
  it.each<[string, object]>([
    ['a completed student', { ...completed, lifecycleStatus: 'completed' }],
    ['completed in driver education only', { ...classroom(4), lifecycleStatus: 'completed' }],
    ['archived after completing', { ...completed, lifecycleStatus: 'archived' }],
  ])('%s: a full green ring with a check mark', (_who, over) => {
    expect(see(over).ring).toEqual(CHECK);
  });

  it('behind the wheel completed, still in the class: the class', () => {
    const both = { ...classroom(2), ...completed };
    expect(see(both).ring).toMatchObject({ text: '2/4', spoken: '2 of 4 class days', done: false });
    expect(see(both, manager, TODAY, 'btw').ring).toEqual(CHECK);
  });

  it('dropped: as before, and never "No lessons yet" when the lessons are done', () => {
    expect(see({ ...btw(1, 3), lifecycleStatus: 'dropped' }).ring).toEqual({ text: '2/6', unit: 'hours', spoken: '2 of 6 driving hours', filled: 0.33, done: false });
    // Nothing is "to go" for somebody who left.
    expect(see({ ...btw(1, 3), lifecycleStatus: 'dropped' })).toMatchObject({ lessons: '1 lesson done', hoursAndLessons: '2 of 6 hours, 1 lesson done' });
    const ring = see({ ...completed, lifecycleStatus: 'dropped' }).ring;
    expect(ring.spoken).not.toBe('No lessons yet');
    expect(ring).toMatchObject({ text: '–', filled: 0, done: false });
  });
});

describe('required driving hours (§122)', () => {
  const at = (did: number, required: number, lessons: number, over?: Parameters<typeof hours>[3]) => see({ ...minor, ...hours(did, required, lessons, over) });
  it.each<[string, ReturnType<typeof at>, string, string, string, number]>([
    ['three 1-hour drives', at(3, 6, 3), '3/6', '3 of 6 driving hours', '3 lessons done, 2 to go', 0.5],
    ['nothing yet', at(0, 6, 0), '0/6', '0 of 6 driving hours', 'No lessons yet, 3 to go', 0],
    ['nothing yet, 1-hour lessons', at(0, 6, 0, { standard: 1 }), '0/6', '0 of 6 driving hours', 'No lessons yet, 6 to go', 0],
    ['nothing yet, 1.5-hour lessons', at(0, 6, 0, { standard: 1.5 }), '0/6', '0 of 6 driving hours', 'No lessons yet, 4 to go', 0],
    ['1.5 hours', at(1.5, 6, 1), '1.5/6', '1.5 of 6 driving hours', '1 lesson done, 3 to go', 0.25],
    ['5.5 hours', at(5.5, 6, 3), '5.5/6', '5.5 of 6 driving hours', '3 lessons done, 1 to go', 0.92],
    ['another number of hours', at(4, 10, 2), '4/10', '4 of 10 driving hours', '2 lessons done, 3 to go', 0.4],
    ['one hour required and done', at(1, 1, 1), '1/1', '1 of 1 driving hour', '1 lesson done', 1],
    ['six 1-hour drives', at(6, 6, 6), '6/6', '6 of 6 driving hours', '6 lessons done', 1],
    ['past the goal', at(7, 6, 4), '7', '7 driving hours', '4 lessons done', 1],
    ['no required hours: never full, never done', at(4, 0, 2), '4', '4 driving hours', '2 lessons done, required hours not set', 0],
  ])('%s', (_what, view, text, spoken, lessons, filled) => {
    expect(view.ring).toEqual({ text, unit: 'hours', spoken, filled, done: filled === 1 });
    expect(plain(view.lessons)).toBe(lessons);
  });

  it('the row for the lesson that is not booked: there while there are hours still to book', () => {
    const toBook = (over: object, booked = 0) => lessonToBook(row('Mia Minor', { ...minor, ...over, scheduledDrivingLessons: booked }) as OverviewStudent);
    expect(toBook(hours(4, 6, 2))).toEqual({ number: 3, hours: 2 });
    expect(toBook(hours(3, 6, 3, { booked: 2 }), 1)).toEqual({ number: 5, hours: 1 });
    expect(toBook(hours(4, 6, 2, { booked: 2 }), 1)).toBeNull();
    expect(toBook(hours(6, 6, 6))).toBeNull();
    expect(toBook(hours(4, 0, 2))).toBeNull();
    expect(toBook({ ...hours(4, 6, 2), lifecycleStatus: 'dropped' })).toBeNull();
    expect(toBook({ ...btw(1, 3, 'lessons') })).toBeNull();
  });

  it('an adult: nothing about hours', () => {
    expect(see(adult(2))).toMatchObject({ lessons: null, hoursAndLessons: null });
  });
});

describe('under the name: the age and at most one label (§111)', () => {
  const dropped = { lifecycleStatus: 'dropped', closeOut: { closedOnDate: '2026-12-01', reasonCode: 'moved' } };
  const paused = (code: string, over: object = {}) => ({ reason: { code }, group: 'quiet', activeEnrollment: null, progress: undefined, ...over });
  const both = { ...hours(4, 6, 2), deEnrollment: classroom(2).deEnrollment };
  const over = { nextStep: null, reason: null, group: null, activeEnrollment: null, progress: undefined };
  it.each<[string, object, string | null, string | null, string]>([
    ['archived comes first', { ...over, lifecycleStatus: 'archived' }, 'Archived', 'neutral', '16 years old, archived.'],
    ['dropped, with the day', { ...over, ...dropped }, 'Dropped Dec 1', 'warning', '16 years old, dropped Dec 1.'],
    ['completed', { ...over, lifecycleStatus: 'completed' }, 'Completed', 'success', '16 years old, completed.'],
    ['completed, and the certificate is to come', { ...over, lifecycleStatus: 'completed', deEnrollment: { ...classroom(4).deEnrollment, completed: true, awaitingCertificate: true } }, 'Completed, awaiting certificate', 'success', '16 years old, completed, awaiting certificate.'],
    ['suspended', paused('suspended'), 'Program suspended', 'warning', '16 years old, program suspended.'],
    ['inactive', paused('inactive'), 'Program inactive', 'warning', '16 years old, program inactive.'],
    ['ready', finish(), 'Ready to finish', 'success', '16 years old, 6 of 6 driving hours, 3 lessons done, ready to finish.'],
    ['ready in driver education', finish({ ...classroom(4), reason: { code: 'class_done' } }), 'Ready to finish', 'success', '16 years old, 4 of 4 class days, ready to finish.'],
    ['the hours are done, but money comes first', pay(150, true, btw(3, 3)), 'All hours done', 'neutral', '16 years old, 6 of 6 driving hours, 3 lessons done, all hours done.'],
    ['two to go', hours(2, 6, 1), '2 lessons to go', 'accent', '16 years old, 2 of 6 driving hours, 1 lesson done, 2 lessons to go.'],
    ['one to go', hours(4, 6, 2), '1 lesson to go', 'accent', '16 years old, 4 of 6 driving hours, 2 lessons done, 1 lesson to go.'],
    ['both programs: the lessons', both, '1 lesson to go', 'accent', '16 years old, 4 of 6 driving hours, 2 lessons done, 1 lesson to go.'],
    ['classroom', classroom(2), 'Driver education', 'neutral', '16 years old, 2 of 4 class days, driver education.'],
    ['online', online(12), 'Driver education', 'neutral', '16 years old, 12 hours of online class, driver education.'],
    ['no program', { activeEnrollment: null, progress: undefined }, 'No program yet', 'neutral', '16 years old, no program yet.'],
    ['required hours not set: nothing is to go', hours(4, 0, 2), null, null, '16 years old, 4 driving hours, 2 lessons done.'],
    ['an adult', { ...btw(2, 3, 'lessons'), dateOfBirth: '1990-01-01T00:00:00.000Z' }, null, null, '36 years old, 2 lessons done.'],
    ['without a birth date', { ...hours(4, 6, 2), dateOfBirth: null }, '1 lesson to go', 'accent', 'Birth date missing, 4 of 6 driving hours, 2 lessons done, 1 lesson to go.'],
  ])('%s', (_what, said, words, tone, spoken) => {
    const student = row('Nora Hayes', { ...minor, ...said }) as OverviewStudent;
    const label = nameLabel(student, manager, TODAY);
    expect(label).toEqual(words === null ? null : { words, tone });
    expect(nameSpoken(student, cardView(student, TODAY, manager), label, TODAY)).toBe(spoken);
  });

  it('"Ready to finish" is for the office; a viewer reads what the hours say, on the card too', () => {
    const student = row('Nora Hayes', { ...finish(minor) }) as OverviewStudent;
    expect(nameLabel(student, VIEWERS.staff, TODAY)?.words).toBe('Ready to finish');
    expect(nameLabel(student, VIEWERS.viewer, TODAY)?.words).toBe('All hours done');
    expect([cardView(student, TODAY, VIEWERS.staff).line, cardView(student, TODAY, VIEWERS.viewer).line]).toEqual(['Ready to finish', 'All hours done']);
  });

  it('the age in words, and how many lessons were done where the lessons are', () => {
    expect(ageWords({ dateOfBirth: null } as unknown as OverviewStudent, TODAY)).toBeNull();
    const counted = (given: object) => { const student = row('Nora Hayes', { ...minor, ...given }) as OverviewStudent; return plain(lessonsCounted(student, cardView(student, TODAY, manager))); };
    expect(counted(finish())).toBe('3 lessons done');
    expect(counted(hours(4, 6, 2))).toBe('2 lessons done, 1 to go');
    expect(counted(hours(4, 0, 2))).toBe('2 lessons done, required hours not set');
    expect(counted({ ...btw(2, 3, 'lessons') })).toBe('2 lessons done');
    expect(counted({ ...btw(0, 0, 'lessons') })).toBeUndefined();
    expect(counted(classroom(2))).toBeUndefined();
  });
});

describe('extra lessons after a finished program (§135)', () => {
  const running = (over: object = {}) => row('Leo Whitfield', { ...minor, ...extraRunning(), ...over }) as OverviewStudent;
  const NEVER = /of 6|to go|to book|to finish|ready to finish|No lesson for/i;
  const everyWord = (student: OverviewStudent, viewer = manager) => {
    const view = cardView(student, TODAY, viewer);
    const label = nameLabel(student, viewer, TODAY);
    return [view.line, view.lessons, view.hoursAndLessons, view.progress, view.money, view.ring.text, view.ring.spoken, label?.words, nameSpoken(student, view, label, TODAY), lessonsCounted(student, view), programWords(student)].filter(Boolean).join('|');
  };

  it('"Extra lessons" under the name, the check mark in the ring, and the next lesson', () => {
    const student = running({ nextLesson: lessonOn('2026-12-28', '11:15:00'), scheduledLessons: 2 });
    const view = cardView(student, TODAY, manager);
    expect(view).toMatchObject({ ring: { check: true }, lessons: 'Extra lessons', hoursAndLessons: 'Extra lessons', progress: 'Extra lessons', line: 'Mon, 11:15 AM', steps: [], tone: 'plain' });
    expect(nameLabel(student, manager, TODAY)).toEqual({ words: 'Extra lessons', tone: 'accent' });
    expect(nameSpoken(student, view, nameLabel(student, manager, TODAY), TODAY)).toBe('16 years old, extra lessons.');
    expect([lessonsCounted(student, view), lessonToBook(student), programWords(student)]).toEqual([null, null, 'Extra lessons']);
  });

  it.each<[string, object]>([
    ['one booked', { nextLesson: lessonOn('2026-12-28'), scheduledLessons: 1 }],
    ['none left, money is owed', pay(150, true)],
    ['none left, a fee is unpaid', fee(50)],
    ['missed', call({ code: 'no_show', date: '2026-12-22' })],
    ['to mark', mark(['2026-12-22'])],
    ['the driver education is done too', { ...classroom(4), ...extraRunning(), nextStep: 'finish', reason: { code: 'class_done' }, group: 'finish' }],
    ['in a class too', { ...classroom(2), ...extraRunning() }],
  ])('%s: never hours, "to go", "to book" or "to finish"', (_what, over) => {
    for (const viewer of Object.values(VIEWERS)) {
      const student = running(over);
      expect(everyWord(student, viewer)).not.toMatch(NEVER);
      expect(nameLabel(student, viewer, TODAY)?.words).toBe('Extra lessons');
      expect(cardView(student, TODAY, viewer).ring.check).toBe(true);
    }
  });

  it('over again, they are Completed as before', () => {
    const student = row('Leo Whitfield', { ...minor, ...finished() }) as OverviewStudent;
    expect(nameLabel(student, manager, TODAY)).toEqual({ words: 'Completed', tone: 'success' });
    expect(cardView(student, TODAY, manager)).toMatchObject({ line: 'Completed', lessons: null });
  });
});
