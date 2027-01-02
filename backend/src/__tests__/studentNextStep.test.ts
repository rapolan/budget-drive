import { describe, expect, it } from 'vitest';
import { nextCallOf, nextStepFor, NO_LESSONS, type LessonFacts, type NextStepFacts } from '../utils/studentNextStep';

/**
 * "All hours done" (docs/ARCHITECTURE.md §108): Finish stays until somebody
 * marks the program complete. The situations themselves are in
 * fixtures/nextStepCases.json; this is every day in a row, and nextCallOf.
 */
const TODAY = '2027-03-03';
const plus = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const on = (day: string) => ({ today: day, todayStart: new Date(`${day}T08:00:00Z`) });
const dayAfter = (days: number) => on(plus(TODAY, days));

const facts = (over: Partial<Omit<NextStepFacts, 'lessons'>> = {}, lessons: Partial<LessonFacts> = {}): NextStepFacts => ({
  ...on(TODAY),
  hasBirthDate: true,
  needsGuardian: false,
  permitExpiration: null,
  lastContactedAt: null,
  btw: { status: 'active', completed: false, enrollmentDate: plus(TODAY, -300), hoursDone: true },
  de: null,
  extra: false,
  owed: 0,
  fee: null,
  noShowFollowUp: null,
  ...over,
  lessons: { ...NO_LESSONS, total: 3, lastPast: TODAY, lastCompleted: TODAY, ...lessons },
});
const short = { btw: { status: 'active', completed: false, enrollmentDate: plus(TODAY, -300), hoursDone: false } };
const FINISH = { group: 'finish', nextStep: 'finish', attention: false, reason: { code: 'lessons_done' }, fits: { call: false, pay: false, book: false, finish: true } };

describe('all hours done: Finish stays (§108)', () => {
  it('on each of the 400 days after the last lesson, also once the permit runs out', () => {
    for (let days = 0; days <= 400; days++) {
      expect(nextStepFor({ ...facts({ permitExpiration: plus(TODAY, 30) }), ...dayAfter(days) }), `day ${days}`).toMatchObject(FINISH);
    }
  });

  it('one hour short: Book, from day 14 Call, from day 61 Quiet', () => {
    const at = (days: number) => nextStepFor({ ...facts(short), ...dayAfter(days) });
    expect([13, 14, 60].map((d) => at(d).nextStep)).toEqual(['book', 'call', 'call']);
    expect(at(61)).toMatchObject({ group: 'quiet', nextStep: null });
  });

  it('a paused driver education does not make them quiet, a paused driving program does', () => {
    expect(nextStepFor(facts({ de: { status: 'suspended', completed: false, allDaysAttended: false } }, { lastPast: plus(TODAY, -100) }))).toMatchObject(FINISH);
    expect(nextStepFor(facts({ btw: { ...short.btw, status: 'suspended', hoursDone: true } }))).toMatchObject({ group: 'quiet', reason: { code: 'suspended' } });
  });
});

describe('nextCallOf', () => {
  it.each<[string, NextStepFacts]>([
    ['the last lesson today', facts()],
    ['the last lesson 10 days ago', facts({}, { lastPast: plus(TODAY, -10), lastCompleted: plus(TODAY, -10) })],
    ['a lesson cancelled yesterday', facts({}, { lastMissed: { date: plus(TODAY, -1), status: 'cancelled' } })],
    ['contacted today', facts({ lastContactedAt: `${TODAY}T20:00:00Z` }, { lastMissed: { date: plus(TODAY, -1), status: 'no_show' } })],
    ['a permit that runs out in 2 days', facts({ permitExpiration: plus(TODAY, 2) })],
    ['every hour at another school', facts({}, NO_LESSONS)],
  ])('all hours done, %s: no later call', (_what, now) => {
    expect(nextCallOf(now, dayAfter)).toBeNull();
    // The same student an hour short does come back, so the null says something.
    expect(nextCallOf({ ...now, ...short, ...(now.lessons.total === 0 && { btw: { ...short.btw, enrollmentDate: plus(TODAY, -5) } }) }, dayAfter)).not.toBeNull();
  });
});

/** The situations are in nextStepCases.json; this is what "Mark as contacted" may say about them. */
describe('a lesson to mark (§108)', () => {
  const toMark = { count: 1, date: plus(TODAY, -5), startTime: '09:00:00' };
  const waiting = { scheduled: 1, drivingScheduled: 1, lastPast: plus(TODAY, -10), lastCompleted: plus(TODAY, -10), toMark };

  it('promises no day: what became of the lesson decides', () => {
    expect(nextCallOf(facts(short, { ...waiting, toMark: null }), dayAfter)).toEqual({ date: plus(TODAY, 4), reason: 'lesson_gap' });
    expect(nextCallOf(facts(short, waiting), dayAfter)).toBeNull();
    expect(nextCallOf(facts({ ...short, lastContactedAt: `${TODAY}T20:00:00Z` }, { ...waiting, lastMissed: { date: plus(TODAY, -1), status: 'cancelled' } }), dayAfter)).toBeNull();
  });

  it('but the permit still runs out on its day', () => {
    expect(nextCallOf(facts({ ...short, permitExpiration: plus(TODAY, 2) }, waiting), dayAfter)).toEqual({ date: plus(TODAY, 3), reason: 'permit_expired' });
  });

  it('on each of the 400 days after it, also once they would have gone quiet, and never for a paused student to call', () => {
    for (let days = 0; days <= 400; days++) {
      expect(nextStepFor({ ...facts(short, waiting), ...dayAfter(days) }), `day ${days}`).toMatchObject({
        group: 'next', nextStep: 'mark', reason: { code: 'not_marked', date: toMark.date, count: 1 }, since: `${toMark.date} 09:00:00`, callFor: null,
      });
    }
    const paused = facts({ btw: { ...short.btw, status: 'suspended' }, permitExpiration: plus(TODAY, -1), noShowFollowUp: TODAY }, waiting);
    expect(nextStepFor(paused)).toMatchObject({ nextStep: 'mark', fits: { mark: true, call: false, book: false, finish: false } });
  });
});
