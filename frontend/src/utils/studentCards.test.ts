// What a card says about an adult, whose program only the office can call
// finished (docs/ARCHITECTURE.md §110), and that a minor's says what it did.
import { describe, expect, it } from 'vitest';
import type { OverviewStudent } from '@/api/students';
import { TODAY, book, btw, lessonOn, call, classroom, fee, finish, minor, online, pay, row } from '@/test/studentsPage';
import { cardView, type Viewer } from './studentCards';

const office = { canWrite: true, canSeeMoney: true };
const VIEWERS: Record<string, Viewer> = {
  'owner or admin': { ...office, isManager: true },
  staff: { ...office, isManager: false },
  viewer: { canWrite: false, isManager: false, canSeeMoney: false },
};
const manager = VIEWERS['owner or admin'];
const see = (over: object, viewer = manager, today = TODAY, program?: 'btw' | 'de') => cardView(row('Nora Hayes', { ...over }) as OverviewStudent, today, viewer, program);
const words = (view: ReturnType<typeof cardView>) => view.steps.map(({ step }) => step);
const adult = (done: number, planned = done, over: object = {}) => book({ ...btw(done, planned, 'lessons'), ...over });
const EMPTY_RING = { filled: 0, done: false };

describe('an adult with lessons done and none booked', () => {
  it.each([
    ['owner or admin', ['finish', 'book']],
    ['staff', ['book']],
    ['viewer', []],
  ])('%s: %j, and everyone reads the same words', (who, steps) => {
    const view = see(adult(2), VIEWERS[who]);
    expect(words(view)).toEqual(steps);
    expect(view).toMatchObject({ line: '2 lessons done, none booked', tone: 'accent', bold: null, progress: '2 lessons done' });
    expect(view.ring).toEqual({ text: '2', spoken: '2 lessons done', ...EMPTY_RING });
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
    ['the hours track, every hour done', finish(), ['finish'], 'All lessons done'],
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
    expect(view.ring).toEqual({ text, spoken, ...EMPTY_RING });
    expect(view.progress).toBe(spoken);
  });

  it.each([
    ['a minor under way', book({ ...minor, ...btw(1, 3) }), { text: '1/3', spoken: '1 of 3 lessons', filled: 1 / 3, done: false }, 'No lesson booked'],
    ['a minor who is done', finish(minor), { text: '3/3', spoken: '3 of 3 lessons', filled: 1, done: true }, 'All lessons done'],
  ])('%s reads as before, and keeps the bar in the list', (_who, over, ring, line) => {
    const view = see(over);
    expect(view).toMatchObject({ ring, line, progress: null });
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
    expect(see({ ...btw(1, 3), lifecycleStatus: 'dropped' }).ring).toEqual({ text: '1/3', spoken: '1 of 3 lessons', filled: 1 / 3, done: false });
    const ring = see({ ...completed, lifecycleStatus: 'dropped' }).ring;
    expect(ring.spoken).not.toBe('No lessons yet');
    expect(ring).toMatchObject({ text: '–', filled: 0, done: false });
  });
});
