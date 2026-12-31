import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeStudentBadges, computeStudentProgress } from '../services/studentProgressService';

/** The one rule for Mile One, Cali Cruiser and the Golden Ticket (docs/ARCHITECTURE.md §122). */
type Input = Parameters<typeof computeStudentBadges>[0];
type Drive = Parameters<typeof computeStudentBadges>[1][number];

const MINOR = '2010-06-15'; // 16 at the time of these tests
const ADULT = '1996-06-15';
const NOW = new Date('2027-01-20T20:00:00Z');

const program = (over: Partial<Input> = {}): Input => ({
  dateOfBirth: MINOR as unknown as Date,
  hoursRequired: 6,
  completed: false,
  completedAt: null,
  completionReason: null,
  trackOverride: null,
  elsewhere: [],
  ended: false,
  endedOn: null,
  ...over,
});
const drive = (date: string, minutes = 120, over: Partial<Drive> = {}): Drive => ({
  date, startTime: '09:00:00', duration: minutes, status: 'completed', lessonType: 'behind_wheel', ...over,
});
/** One lesson of these minutes on each day from January 1. */
const drives = (...minutes: number[]) => minutes.map((m, i) => drive(`2027-01-0${i + 1}`, m));
const completed = (on: string | null, over: Partial<Input> = {}) => program({ completed: true, completedAt: (on ? new Date(`${on}T20:00:00Z`) : null) as Date, ended: true, endedOn: on, ...over });

/** "Jan 1", "-" for earned without a date, or what is to go. */
const said = (input: Input, lessons: Drive[], standard = 120) =>
  computeStudentBadges(input, lessons, standard).map((b) => (b.earned ? (b.earnedOn ?? '-') : b.toGo));

describe('computeStudentBadges', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('sends which, earned or not, the date and what is to go, and nothing else', () => {
    expect(computeStudentBadges(program(), drives(120))).toEqual([
      { badge: 'mile_one', earned: true, earnedOn: '2027-01-01', toGo: null },
      { badge: 'cali_cruiser', earned: false, earnedOn: null, toGo: 1 },
      { badge: 'golden_ticket', earned: false, earnedOn: null, toGo: 'later' },
    ]);
  });

  describe('counted in hours', () => {
    it.each([
      ['no lesson yet', [], [1, 'later', 'later']],
      ['6 hours in 3 lessons: 1', [120], ['2027-01-01', 1, 'later']],
      ['6 hours in 3 lessons: 2', [120, 120], ['2027-01-01', '2027-01-02', 1]],
      ['6 hours in 3 lessons: 3', [120, 120, 120], ['2027-01-01', '2027-01-02', '2027-01-03']],
      ['6 hours in 4 lessons: 1', [90], ['2027-01-01', 1, 'later']],
      ['6 hours in 4 lessons: 2, exactly half', [90, 90], ['2027-01-01', '2027-01-02', 2]],
      ['6 hours in 4 lessons: 3', [90, 90, 90], ['2027-01-01', '2027-01-02', 1]],
      ['6 hours in 4 lessons: 4', [90, 90, 90, 90], ['2027-01-01', '2027-01-02', '2027-01-04']],
      ['one long lesson earns two', [180], ['2027-01-01', '2027-01-01', 2]],
      ['one lesson of all the hours earns three', [360], ['2027-01-01', '2027-01-01', '2027-01-01']],
      ['a minute short of half', [179], ['2027-01-01', 1, 'later']],
      ['a minute short of all', [180, 179], ['2027-01-01', '2027-01-01', 1]],
      ['more than all', [120, 120, 120, 120], ['2027-01-01', '2027-01-02', '2027-01-03']],
    ] as const)('%s', (_what, minutes, expected) => {
      expect(said(program(), drives(...minutes))).toEqual(expected);
    });

    it('"to go" is in the school\'s own standard lessons', () => {
      expect(said(program(), drives(60), 60)).toEqual(['2027-01-01', 2, 'later']);
      expect(said(program(), drives(60), 90)).toEqual(['2027-01-01', 2, 'later']);
      expect(said(program(), drives(60), 120)).toEqual(['2027-01-01', 1, 'later']);
    });

    it('5 required hours: half is 2.5', () => {
      expect(said(program({ hoursRequired: 5 }), drives(120))).toEqual(['2027-01-01', 1, 'later']);
      expect(said(program({ hoursRequired: 5 }), drives(150))).toEqual(['2027-01-01', '2027-01-01', 2]);
    });

    it('numbers that come as text are added, not put together', () => {
      const text = (date: string) => drive(date, '120.00' as unknown as number);
      expect(said(program({ hoursRequired: '6.00' as unknown as number }), [text('2027-01-01'), text('2027-01-02')])).toEqual(['2027-01-01', '2027-01-02', 1]);
    });

    it('no required hours: the last two only with the program', () => {
      for (const hoursRequired of [0, null] as unknown as number[]) {
        expect(said(program({ hoursRequired }), [])).toEqual([1, 'completion', 'completion']);
        expect(said(program({ hoursRequired }), drives(120, 120, 120, 120))).toEqual(['2027-01-01', 'completion', 'completion']);
        expect(said(completed('2027-01-10', { hoursRequired }), drives(120))).toEqual(['2027-01-01', '2027-01-10', '2027-01-10']);
      }
    });

    it('no birth date: counted in hours, as progress does', () => {
      expect(said(program({ dateOfBirth: null }), drives(180))).toEqual(['2027-01-01', '2027-01-01', 2]);
    });
  });

  describe('counted in lessons', () => {
    const adult = program({ dateOfBirth: ADULT as unknown as Date });
    it.each([
      ['none', 0, [1, 'later', 'completion']],
      ['1', 1, ['2027-01-01', 1, 'completion']],
      ['2', 2, ['2027-01-01', '2027-01-02', 'completion']],
      ['9, and still not the Golden Ticket', 9, ['2027-01-01', '2027-01-02', 'completion']],
    ] as const)('%s lessons', (_what, n, expected) => {
      expect(said(adult, drives(...Array(n).fill(120)))).toEqual(expected);
    });

    it('one long lesson is one lesson', () => {
      expect(said(adult, drives(360))).toEqual(['2027-01-01', 1, 'completion']);
    });

    it('completed: the Golden Ticket has the day of that', () => {
      expect(said(completed('2027-01-09', { dateOfBirth: ADULT as unknown as Date }), drives(120, 120))).toEqual(['2027-01-01', '2027-01-02', '2027-01-09']);
    });

    it('trackOverride decides, not the age', () => {
      expect(said(program({ dateOfBirth: ADULT as unknown as Date, trackOverride: 'hours' }), drives(180))).toEqual(['2027-01-01', '2027-01-01', 2]);
      expect(said(program({ trackOverride: 'lessons' }), drives(180))).toEqual(['2027-01-01', 1, 'completion']);
    });
  });

  describe('hours from another school', () => {
    const from = (minutes: number, provedOn: string, over: Partial<Input> = {}) => program({ elsewhere: [{ minutes, provedOn }], ...over });

    it('before the first lesson: they count, and the lesson that reached it has the date', () => {
      expect(said(from(120, '2026-11-14'), drives(120))).toEqual(['2027-01-01', '2027-01-01', 1]);
    });
    it('they reached it by themselves: earned, without a date, and Mile One is for a lesson here', () => {
      expect(said(from(180, '2026-11-14'), [])).toEqual([1, '-', 'later']);
      expect(said(from(180, '2026-11-14'), drives(120))).toEqual(['2027-01-01', '-', 1]);
    });
    it('all of them elsewhere: nothing is left to drive, so nothing says a lesson is to go', () => {
      expect(said(from(360, '2026-11-14'), [])).toEqual(['later', '-', '-']);
    });
    it('proof dated after the lesson: it counts, but nobody knows which came first', () => {
      expect(said(from(120, '2027-01-15'), drives(120))).toEqual(['2027-01-01', '-', 1]);
    });
    it('proof dated after, but our lessons reached it either way on that day', () => {
      expect(said(from(30, '2027-01-15'), drives(180, 60))).toEqual(['2027-01-01', '2027-01-01', 1]);
    });
    it('never for a program counted in lessons', () => {
      expect(said(from(360, '2026-11-14', { dateOfBirth: ADULT as unknown as Date }), drives(120))).toEqual(['2027-01-01', 1, 'completion']);
    });
  });

  it('turned 18 halfway: the column progress is in, on the birthday', () => {
    const born = '2009-01-20';
    const lessons = drives(180);
    vi.setSystemTime(new Date('2027-01-20T07:59:00Z')); // still the 19th in Los Angeles
    expect(said(program({ dateOfBirth: born as unknown as Date }), lessons)).toEqual(['2027-01-01', '2027-01-01', 2]);
    vi.setSystemTime(new Date('2027-01-20T08:01:00Z'));
    expect(said(program({ dateOfBirth: born as unknown as Date }), lessons)).toEqual(['2027-01-01', 1, 'completion']);
    expect(computeStudentProgress({ ...program({ dateOfBirth: born as unknown as Date }), minutesElsewhere: 0 }, lessons).track).toBe('lessons');
  });

  describe('completed', () => {
    it('all three, each with its own day', () => {
      expect(said(completed('2027-01-10'), drives(120, 120, 120))).toEqual(['2027-01-01', '2027-01-02', '2027-01-03']);
    });
    it('completed short: what wasn\'t reached has the day of completion', () => {
      expect(said(completed('2027-01-10'), drives(120))).toEqual(['2027-01-01', '2027-01-10', '2027-01-10']);
      expect(said(completed('2027-01-10'), [])).toEqual(['2027-01-10', '2027-01-10', '2027-01-10']);
    });
    it('no date of completion: no date', () => {
      expect(said(completed(null), drives(120))).toEqual(['2027-01-01', '-', '-']);
    });
    it('reached before it, but nobody knows when: no date, not the day of completion', () => {
      expect(said(completed('2027-01-10', { elsewhere: [{ minutes: 240, provedOn: '2026-11-14' }] }), drives(120))).toEqual(['2027-01-01', '-', '2027-01-01']);
    });
    it('a lesson after it changes no date', () => {
      expect(said(completed('2027-01-02'), drives(120, 60, 180))).toEqual(['2027-01-01', '2027-01-02', '2027-01-02']);
    });
    it('the dates stay when the student turns 18 later', () => {
      vi.setSystemTime(new Date('2031-01-20T20:00:00Z'));
      expect(said(completed('2027-01-10'), drives(180, 180))).toEqual(['2027-01-01', '2027-01-01', '2027-01-02']);
    });
    it('opened again: by the records', () => {
      expect(said(program(), drives(120))).toEqual(['2027-01-01', 1, 'later']);
    });
  });

  it('ended without being completed: keeps what was earned, nothing to go, also years later', () => {
    const dropped = program({ ended: true, endedOn: '2027-01-15' });
    expect(said(dropped, drives(180))).toEqual(['2027-01-01', '2027-01-01', null]);
    vi.setSystemTime(new Date('2031-01-20T20:00:00Z'));
    expect(said(dropped, drives(180, 180))).toEqual(['2027-01-01', '2027-01-01', '2027-01-02']);
    expect(said(program({ ended: true, dateOfBirth: ADULT as unknown as Date }), drives(120))).toEqual(['2027-01-01', null, null]);
  });

  it('only completed drives count, in the order of the calendar and not of the list', () => {
    const lessons = [
      drive('2027-01-05'),
      drive('2027-01-01', 120, { lessonType: 'classroom' as Drive['lessonType'] }),
      drive('2027-01-02', 120, { status: 'no_show' }),
      drive('2027-01-03', 120, { status: 'scheduled' }),
      drive('2027-01-04'),
    ];
    expect(said(program(), lessons)).toEqual(['2027-01-04', '2027-01-05', 1]);
  });

  it('done here is done in progress: no second way of counting', () => {
    for (const minutes of [[], [120], [179.6], [180], [120, 120, 119.5], [120, 120, 120], [400]]) {
      const lessons = drives(...minutes);
      const progress = computeStudentProgress({ ...program(), minutesElsewhere: 0 }, lessons);
      const golden = computeStudentBadges(program(), lessons)[2];
      expect(golden.earned, String(minutes)).toBe(progress.percentComplete === 100);
      if (typeof golden.toGo === 'number') expect(golden.toGo).toBe(progress.lessonsToDo);
    }
  });
});
