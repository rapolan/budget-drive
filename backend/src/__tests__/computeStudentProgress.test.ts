import { describe, it, expect } from 'vitest';
import { computeStudentProgress } from '../services/studentProgressService';
import { DEFAULT_TENANT_TIMEZONE, tenantToday, parseTenantDateOnly } from '../utils/tenantTime';

function minor(overrides: Partial<Parameters<typeof computeStudentProgress>[0]> = {}) {
  const seventeenYearsAgo = new Date();
  seventeenYearsAgo.setFullYear(seventeenYearsAgo.getFullYear() - 17);
  return {
    dateOfBirth: seventeenYearsAgo,
    hoursRequired: 6,
    completed: false,
    completedAt: null,
    completionReason: null,
    trackOverride: null,
    minutesElsewhere: 0,
    ...overrides,
  };
}

function adult(overrides: Partial<Parameters<typeof computeStudentProgress>[0]> = {}) {
  const twentyYearsAgo = new Date();
  twentyYearsAgo.setFullYear(twentyYearsAgo.getFullYear() - 20);
  return {
    dateOfBirth: twentyYearsAgo,
    hoursRequired: 6,
    completed: false,
    completedAt: null,
    completionReason: null,
    trackOverride: null,
    minutesElsewhere: 0,
    ...overrides,
  };
}

describe('computeStudentProgress', () => {
  it('minor at 4.5 of 6 hours - HOURS track', () => {
    const progress = computeStudentProgress(minor(), [
      { status: 'completed', duration: 270, lessonType: 'behind_wheel' }, // 4.5 hrs
    ]);

    expect(progress.track).toBe('hours');
    expect(progress.hoursCompleted).toBe(4.5);
    expect(progress.hoursRequired).toBe(6);
    expect(progress.displayLabel).toBe('4.5 / 6 hrs');
  });

  it('adult at 2 of 3 lessons (one cancelled excluded from denominator) - LESSONS track', () => {
    const progress = computeStudentProgress(adult(), [
      { status: 'completed', duration: 60, lessonType: 'behind_wheel' },
      { status: 'completed', duration: 60, lessonType: 'behind_wheel' },
      { status: 'scheduled', duration: 60, lessonType: 'behind_wheel' },
      { status: 'cancelled', duration: 60, lessonType: 'behind_wheel' },
    ]);

    expect(progress.track).toBe('lessons');
    expect(progress.lessonsCompleted).toBe(2);
    expect(progress.lessonsBooked).toBe(3);
    expect(progress.lessonsPercent).toBe(67);
    expect(progress.displayLabel).toBe('2 of 3 lessons (67%)');
  });

  it('adult with a no_show lesson: counted in the denominator, not the numerator', () => {
    const progress = computeStudentProgress(adult(), [
      { status: 'completed', duration: 60, lessonType: 'behind_wheel' },
      { status: 'no_show', duration: 60, lessonType: 'behind_wheel' },
    ]);

    expect(progress.lessonsCompleted).toBe(1);
    expect(progress.lessonsBooked).toBe(2);
  });

  it('adult with zero booked lessons shows "No lessons booked", never "0%"', () => {
    const progress = computeStudentProgress(adult(), []);

    expect(progress.displayLabel).toBe('No lessons booked');
    expect(progress.displayLabel).not.toMatch(/0%/);
    expect(progress.percentComplete).toBe(0);
  });

  it('a cancelled-only lesson list is also treated as zero booked lessons', () => {
    const progress = computeStudentProgress(adult(), [
      { status: 'cancelled', duration: 60, lessonType: 'behind_wheel' },
    ]);

    expect(progress.displayLabel).toBe('No lessons booked');
  });

  it('completed program short-circuits regardless of lesson data', () => {
    const progress = computeStudentProgress(
      minor({ completed: true, completedAt: new Date('2026-01-01'), completionReason: 'Finished early' }),
      [{ status: 'no_show', duration: 60, lessonType: 'behind_wheel' }] // would otherwise indicate a very incomplete minor
    );

    expect(progress.track).toBe('completed');
    expect(progress.displayLabel).toBe('Completed');
    expect(progress.percentComplete).toBe(100);
    expect(progress.completionReason).toBe('Finished early');
  });

  it('null date of birth defaults to HOURS track and flags needsDateOfBirth', () => {
    const progress = computeStudentProgress(minor({ dateOfBirth: null }), []);

    expect(progress.track).toBe('hours');
    expect(progress.needsDateOfBirth).toBe(true);
  });

  it('a known date of birth does not flag needsDateOfBirth', () => {
    const progress = computeStudentProgress(minor(), []);
    expect(progress.needsDateOfBirth).toBe(false);
  });

  it('trackOverride pins the track regardless of age (adult forced to hours)', () => {
    const progress = computeStudentProgress(adult({ trackOverride: 'hours' }), [
      { status: 'completed', duration: 60, lessonType: 'behind_wheel' },
    ]);
    expect(progress.track).toBe('hours');
  });

  it('trackOverride pins the track regardless of age (minor forced to lessons)', () => {
    const progress = computeStudentProgress(minor({ trackOverride: 'lessons' }), [
      { status: 'completed', duration: 60, lessonType: 'behind_wheel' },
    ]);
    expect(progress.track).toBe('lessons');
  });

  it('age boundary: birthday is today crosses into adult (18+) on the LESSONS track', () => {
    // computeStudentProgress's default timezone is DEFAULT_TENANT_TIMEZONE
    // (Pacific) - "today" must be derived the same way calculateAge derives
    // it internally, via tenantToday, not process-local new Date(). Under
    // TZ=UTC (item 7's server config) those two can disagree by a day.
    const today = tenantToday(DEFAULT_TENANT_TIMEZONE);
    const eighteenToday = parseTenantDateOnly(today);
    eighteenToday.setUTCFullYear(eighteenToday.getUTCFullYear() - 18);

    const progress = computeStudentProgress(minor({ dateOfBirth: eighteenToday }), []);
    expect(progress.track).toBe('lessons');
  });

  it('age boundary: one day before an 18th birthday stays a minor on the HOURS track', () => {
    const today = tenantToday(DEFAULT_TENANT_TIMEZONE);
    const almostEighteen = parseTenantDateOnly(today);
    almostEighteen.setUTCFullYear(almostEighteen.getUTCFullYear() - 18);
    almostEighteen.setUTCDate(almostEighteen.getUTCDate() + 1);

    const progress = computeStudentProgress(minor({ dateOfBirth: almostEighteen }), []);
    expect(progress.track).toBe('hours');
  });

  // Hours decide (docs/ARCHITECTURE.md §122). The lessons beside them are
  // worked out here and nowhere else (Constraint A).
  describe('hours track: done when the hours are done', () => {
    const drives = (...minutes: number[]) => minutes.map((duration) => ({ status: 'completed' as const, duration, lessonType: 'behind_wheel' as const }));
    const booked = (duration: number) => ({ status: 'scheduled' as const, duration, lessonType: 'behind_wheel' as const });
    const of = (hoursRequired: unknown, lessons: Parameters<typeof computeStudentProgress>[1], standard = 120) =>
      computeStudentProgress(minor({ hoursRequired: hoursRequired as number }), lessons, standard);

    it.each([
      ['nothing yet', [], 120, { percentComplete: 0, lessonsCompleted: 0, hoursToDo: 6, hoursToBook: 6, lessonsToDo: 3, lessonsToBook: 3 }],
      ['nothing yet, 1-hour lessons', [], 60, { lessonsToDo: 6, lessonsToBook: 6 }],
      ['nothing yet, 1.5-hour lessons', [], 90, { lessonsToDo: 4, lessonsToBook: 4 }],
      ['three of 1 hour', [60, 60, 60], 120, { hoursCompleted: 3, percentComplete: 50, lessonsCompleted: 3, hoursToDo: 3, lessonsToDo: 2 }],
      ['one of 1.5 hours', [90], 120, { hoursCompleted: 1.5, percentComplete: 25, hoursToDo: 4.5, lessonsToDo: 3 }],
      ['six of 1 hour', Array(6).fill(60), 120, { hoursCompleted: 6, percentComplete: 100, hoursToDo: 0, lessonsToDo: 0 }],
      ['four of 1.5 hours', Array(4).fill(90), 120, { hoursCompleted: 6, percentComplete: 100, hoursToDo: 0, lessonsToDo: 0 }],
      ['three of 2 hours', Array(3).fill(120), 120, { hoursCompleted: 6, percentComplete: 100, hoursToDo: 0, lessonsToDo: 0 }],
      ['5.5 hours', [120, 120, 90], 120, { hoursCompleted: 5.5, percentComplete: 92, hoursToDo: 0.5, lessonsToDo: 1 }],
      ['7 hours', [120, 120, 120, 60], 120, { hoursCompleted: 7, percentComplete: 100, hoursToDo: 0, hoursToBook: 0, lessonsToDo: 0, lessonsToBook: 0 }],
    ])('%s of 6 hours', (_what, minutes, standard, expected) => {
      expect(of(6, drives(...minutes), standard)).toMatchObject(expected);
    });

    it('one minute short is not done, and never 100% or "6 hours" by rounding', () => {
      const progress = of(6, drives(120, 120, 119));
      expect(progress).toMatchObject({ percentComplete: 99, lessonsToDo: 1 });
      expect(progress.hoursCompleted).toBeLessThan(6);
      // 5.99 hours, as the numeric column could hold it.
      expect(of(6, drives(359.4)).percentComplete).toBe(99);
      expect(of(200, drives(200 * 60 - 1)).percentComplete).toBe(99);
    });

    it('booked lessons are taken off what is still to book, not off what is still to do', () => {
      expect(of(6, [...drives(120, 120), booked(120)])).toMatchObject({ percentComplete: 67, hoursScheduled: 2, hoursToDo: 2, lessonsToDo: 1, hoursToBook: 0, lessonsToBook: 0 });
      expect(of(6, [...drives(120), booked(60)])).toMatchObject({ hoursToDo: 4, lessonsToDo: 2, hoursToBook: 3, lessonsToBook: 2 });
    });

    it('a school that requires 10 hours, and odd numbers of hours', () => {
      expect(of(10, drives(120, 120, 120))).toMatchObject({ percentComplete: 60, hoursToDo: 4, lessonsToDo: 2 });
      // 4.17 hours is 250 minutes; 1.1 * 60 is a little more than 66 in floating point.
      expect(of(4.17, drives(120, 130)).percentComplete).toBe(100);
      expect(of('1.10', drives(66)).percentComplete).toBe(100);
    });

    it.each([0, '0.00', null, undefined])('without required hours (%s) it is never done by itself', (hoursRequired) => {
      expect(of(hoursRequired, drives(120, 120))).toMatchObject({ hoursCompleted: 4, hoursRequired: 0, percentComplete: 0, hoursToDo: 0, lessonsToDo: 0, displayLabel: '4 hrs' });
    });

    it('an older lesson that is no drive counts for nothing', () => {
      expect(of(6, [...drives(120, 120), { status: 'completed', duration: 120, lessonType: 'classroom' }])).toMatchObject({ hoursCompleted: 4, lessonsCompleted: 2, lessonsToDo: 1 });
    });

    it('no number of required lessons is sent: how many it takes is not fixed', () => {
      expect(of(6, [])).not.toHaveProperty('lessonsRequired');
    });
  });

  describe('adults: counted in lessons, as before', () => {
    it("an adult's lessonsRequired equals their booked-lesson count, unaffected by standardLessonLengthMinutes", () => {
      const progress = computeStudentProgress(adult(), [
        { status: 'completed', duration: 60, lessonType: 'behind_wheel' },
        { status: 'scheduled', duration: 60, lessonType: 'behind_wheel' },
      ], 90);
      expect(progress.track).toBe('lessons');
      expect(progress.lessonsRequired).toBe(2);
      expect(progress.lessonsRequired).toBe(progress.lessonsBooked);
    });

    it('an adult with zero booked lessons has lessonsRequired 0', () => {
      const progress = computeStudentProgress(adult(), []);
      expect(progress.lessonsRequired).toBe(0);
    });
  });

  describe('hours from another school (§123)', () => {
    const drive = (duration: number, status = 'completed') => ({ status, duration, lessonType: 'behind_wheel' });

    it('adds them to the one sum, and keeps the lessons ours', () => {
      const progress = computeStudentProgress(minor({ minutesElsewhere: 120 }), [drive(120)], 120);
      expect(progress).toMatchObject({
        hoursCompleted: 4, hoursElsewhere: 2, hoursToDo: 2, hoursToBook: 2, lessonsCompleted: 1, lessonsToDo: 1, percentComplete: 67,
      });
    });

    it('a booked lesson is taken off what is still to book, not off what is still to do', () => {
      const progress = computeStudentProgress(minor({ minutesElsewhere: 120 }), [drive(120), drive(120, 'scheduled')], 120);
      expect(progress).toMatchObject({ hoursToDo: 2, hoursToBook: 0 });
    });

    it.each([
      [105, 255, 100, 0],
      [105, 254, 99, 1],
      [360, 0, 100, 0],
      [359, 0, 99, 1],
      [420, 0, 100, 0],
    ])('%i minutes there and %i here: %i%%, %i lessons to go', (minutesElsewhere, here, percentComplete, lessonsToDo) => {
      const progress = computeStudentProgress(minor({ minutesElsewhere }), here ? [drive(here)] : [], 120);
      expect(progress).toMatchObject({ percentComplete, lessonsToDo });
    });

    it('an adult on the lessons track is not counted in hours, also with entries from before', () => {
      const without = computeStudentProgress(adult(), [drive(120)], 120);
      expect(computeStudentProgress(adult({ minutesElsewhere: 120 }), [drive(120)], 120)).toEqual(without);
    });
  });

  // Regression: Postgres numeric columns (lessons.duration,
  // students.hours_required) come back through the DB driver as strings
  // ("270.00", not 270) unless a caller remembers to parseFloat first. This
  // function must coerce its own inputs rather than trust every caller to -
  // an uncoerced string here previously reached `+` and silently
  // string-concatenated instead of adding.
  describe('numeric-string inputs (Postgres numeric-column shape)', () => {
    it('coerces string-typed lesson durations before summing hoursCompleted', () => {
      const progress = computeStudentProgress(minor(), [
        { status: 'completed', duration: '270.00' as unknown as number, lessonType: 'behind_wheel' }, // 4.5 hrs
      ]);
      expect(progress.hoursCompleted).toBe(4.5);
    });

    it('coerces a string-typed hoursRequired', () => {
      const progress = computeStudentProgress(
        minor({ hoursRequired: '6.00' as unknown as number }),
        [{ status: 'completed', duration: 270, lessonType: 'behind_wheel' }]
      );
      expect(progress.hoursRequired).toBe(6);
      expect(progress.displayLabel).toBe('4.5 / 6 hrs');
    });
  });
});
