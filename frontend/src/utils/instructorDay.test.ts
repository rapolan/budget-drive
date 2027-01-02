import { describe, expect, it } from 'vitest';
import type { Lesson } from '@/types';
import { hoursOf, instructorDay, lessonStudent, nextOfEach, stateNow } from './instructorDay';

const lesson = (id: string, date: string, startTime: string, endTime: string, more: Partial<Lesson> = {}) =>
  ({ id, date, startTime, endTime, status: 'scheduled', studentId: `s-${id}`, enrollmentId: 'e', ...more }) as unknown as Lesson;
const at = (time: string, today = '2026-12-29') => ({ today, time });

describe('hoursOf', () => {
  it.each([
    ['19:00', '21:00', '7:00 to 9:00 PM'],
    ['11:00:00', '13:00:00', '11:00 AM to 1:00 PM'],
    ['23:00', '01:00', '11:00 PM to 1:00 AM'],
  ])('%s-%s: %s', (startTime, endTime, words) => expect(hoursOf({ startTime, endTime })).toBe(words));
});

describe('a lesson over midnight', () => {
  const night = lesson('n', '2026-12-28', '23:00', '01:00');
  it.each([
    ['before it', at('22:59', '2026-12-28'), 'upcoming'],
    ['before midnight', at('23:30', '2026-12-28'), 'now'],
    ['after midnight', at('00:59'), 'now'],
    ['when it is over', at('01:00'), 'mark'],
    ['a day later', at('00:30', '2026-12-30'), 'mark'],
  ])('%s', (_when, clock, state) => expect(stateNow(night, clock)).toBe(state));
  it('one that ends at midnight is over then', () => expect(stateNow(lesson('m', '2026-12-28', '22:00', '00:00'), at('00:00'))).toBe('mark'));
  it('is the main card early the next day', () => {
    expect(instructorDay([night, lesson('x', '2026-12-29', '09:00', '10:00')], at('00:30')).main).toEqual([{ lesson: night, now: true }]);
  });
});

describe('instructorDay', () => {
  it('every lesson in one place', () => {
    const lessons = [
      lesson('later', '2026-12-29', '21:15', '22:15'), lesson('next', '2026-12-29', '19:00', '21:00'),
      lesson('mark', '2026-12-29', '09:00', '10:00'), lesson('older', '2026-12-20', '09:00', '10:00'),
      lesson('done', '2026-12-29', '08:00', '09:00', { status: 'completed' }),
      lesson('recent', '2026-12-27', '08:00', '09:00', { status: 'completed', instructorNoteEditable: true }),
      lesson('old', '2026-12-01', '08:00', '09:00', { status: 'completed', instructorNoteEditable: false }),
      lesson('cancelled', '2026-12-29', '10:00', '11:00', { status: 'cancelled' }), lesson('missed', '2026-12-29', '11:00', '12:00', { status: 'no_show' }),
      lesson('tomorrow', '2026-12-30', '08:00', '09:00'),
    ];
    const day = instructorDay(lessons, at('15:00'));
    const ids = (list: Lesson[]) => list.map(({ id }) => id);
    expect(day.main.map(({ lesson: { id }, now }) => [id, now])).toEqual([['next', false]]);
    expect([ids(day.toMark), ids(day.later), ids(day.done), ids(day.recent), day.upcoming?.id]).toEqual([['older', 'mark'], ['later'], ['done'], ['recent'], 'tomorrow']);
    const during = instructorDay(lessons, at('19:00'));
    expect([during.main.map(({ lesson: { id }, now }) => [id, now]), ids(during.later)]).toEqual([[['next', true]], ['later']]);
  });
  it('two lessons that overlap are both there', () => {
    expect(instructorDay([lesson('a', '2026-12-29', '09:00', '11:00'), lesson('b', '2026-12-29', '10:00', '12:00')], at('10:30')).main).toHaveLength(2);
  });
});

it('the next lesson of each student, never one of an earlier day', () => {
  const lessons = [lesson('old', '2026-12-28', '09:00', '10:00', { studentId: 'a' }), lesson('b', '2026-12-30', '09:00', '10:00', { studentId: 'a' }), lesson('a', '2026-12-29', '19:00', '20:00', { studentId: 'a' })];
  expect([...nextOfEach(lessons, '2026-12-29')]).toEqual(['a']);
});

describe('"Lesson 2 of 3"', () => {
  const place = (lessonNumber: number | null, progress: object | null, more: Partial<Lesson> = {}) =>
    lessonStudent(lesson('l', '2026-12-29', '09:00', '10:00', { lessonNumber, studentId: 's', ...more }), [{ id: 's', activeEnrollment: { id: 'e' }, enrollments: [], progress }] as never).place;
  const hours = { track: 'hours', hoursRequired: 6, hoursCompleted: 2, lessonsCompleted: 1, lessonsToDo: 2, percentComplete: 33 };
  it.each([
    ['a minor: done and to go', 2, hours, 'Lesson 2 of 3'],
    ['an adult: those booked', 1, { track: 'lessons', lessonsRequired: 4 }, 'Lesson 1 of 4'],
    ['past the plan', 5, hours, 'Lesson 5'],
    ['no hours set', 2, { ...hours, hoursRequired: 0 }, 'Lesson 2'],
    ['not on the roster', 2, null, 'Lesson 2'],
    ['no number', null, hours, null],
  ])('%s', (_what, number, progress, words) => expect(place(number, progress)).toBe(words));
  it('of another program: only its own number', () => expect(place(2, hours, { enrollmentId: 'older' })).toBe('Lesson 2'));
  it('an extra lesson of who finished (§135): no number, and the check mark', () => {
    const roster = [{ id: 's', activeEnrollment: { id: 'e' }, enrollments: [], progress: { track: 'completed', percentComplete: 100 } }] as never;
    const extra = lessonStudent(lesson('l', '2026-12-29', '09:00', '10:00', { lessonNumber: 4, studentId: 's', enrollmentId: 'x', isExtra: true }), roster);
    expect(extra).toMatchObject({ place: 'Extra lesson', ring: { check: true, spoken: 'Program completed' } });
  });
  it('not for a lesson that is no drive (§121)', () => expect(place(2, hours, { countsAsDriving: false })).toBeNull());
});

describe('a student they only cover for (§28)', () => {
  const progress = { track: 'hours', hoursRequired: 6, hoursCompleted: 2, lessonsCompleted: 1, lessonsToDo: 2, percentComplete: 33 };
  const lastLessonNote = { date: '2026-12-20', note: 'Practise parking' };
  const covered = lesson('c', '2026-12-29', '09:00', '10:00', { lessonNumber: 2, training: { progress, lastLessonNote } } as never);
  it('has the ring, the place and the last note, from the lesson', () => {
    const known = lessonStudent(covered, []);
    expect(known).toEqual({ ring: expect.anything(), place: 'Lesson 2 of 3', lastNote: lastLessonNote });
    // The same as for one of their own.
    expect(known).toEqual(lessonStudent({ ...covered, training: null }, [{ id: covered.studentId, activeEnrollment: { id: 'e' }, enrollments: [], progress, lastLessonNote }] as never));
  });
  it('outside the days the server has nothing, and so has the page', () => {
    expect(lessonStudent({ ...covered, training: null }, [])).toEqual({ ring: null, place: 'Lesson 2', lastNote: null });
  });
});
