import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildLessonEventContent } from '../services/calendarFeedService';

/**
 * What an instructor's calendar event says (docs/ARCHITECTURE.md §93):
 * contact line (guardians for a minor, otherwise the emergency contact),
 * real progress from studentProgressService, the office's note and the
 * previous lesson's after-lesson note. buildLessonEventContent is shared
 * by Google Calendar sync and the ICS feed, so this covers both.
 *
 * The clock is fixed so "minor" (under 18 by date_of_birth in the school's
 * timezone) is stable: 2026-12-21 noon UTC.
 */

const TZ = 'America/Los_Angeles';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function row(overrides: Record<string, any> = {}): any {
  return {
    id: 'lesson-3',
    date: '2026-12-28',
    start_time: '14:00:00',
    end_time: '16:00:00',
    lesson_type: 'behind_wheel',
    status: 'scheduled',
    pickup_address: '12 Oak St',
    notes: 'Pick up at the side gate',
    duration: 120,
    lesson_number: 2,
    student_id: 'student-1',
    enrollment_id: 'enrollment-1',
    student_name: 'Ava Thompson',
    student_phone: '555-0100',
    student_date_of_birth: '2010-05-01', // 16
    emergency_contact_phone: '555-0199',
    hours_required: '6.00',
    guardians: [],
    progress: {
      track: 'hours',
      hoursCompleted: 2,
      hoursRequired: 6,
      hoursScheduled: 2,
      lessonsCompleted: 1,
      lessonsRequired: 3,
      displayLabel: '2 / 6 hrs',
      percentComplete: 33,
      needsDateOfBirth: false,
    },
    previousLesson: null,
    ...overrides,
  };
}

const description = (r: ReturnType<typeof row>) => buildLessonEventContent(r, TZ).description;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('calendar event: contact line', () => {
  it('a minor with guardians: each guardian with name and phone, primary first, at most 2; no "Parent/Guardian" emergency phone', () => {
    const text = description(
      row({
        guardians: [
          { name: 'Grace Thompson', phone: '555-0111' },
          { name: 'Henry Thompson', phone: '555-0122' },
        ],
      })
    );
    expect(text).toContain('Student phone: 555-0100');
    expect(text).toContain('Guardian: Grace Thompson, 555-0111');
    expect(text).toContain('Guardian: Henry Thompson, 555-0122');
    expect(text.indexOf('Grace')).toBeLessThan(text.indexOf('Henry'));
    expect(text).not.toContain('Parent/Guardian');
    expect(text).not.toContain('555-0199');
    expect(text).not.toContain('Emergency contact');
  });

  it('never more than 2 guardians even if the loader passes more', () => {
    const text = description(
      row({
        guardians: [
          { name: 'One', phone: '1' },
          { name: 'Two', phone: '2' },
          { name: 'Three', phone: '3' },
        ],
      })
    );
    expect(text.match(/Guardian:/g)).toHaveLength(2);
    expect(text).not.toContain('Three');
  });

  it('a guardian with no phone on file is shown by name only', () => {
    const text = description(row({ guardians: [{ name: 'Grace Thompson', phone: null }] }));
    expect(text).toContain('Guardian: Grace Thompson');
    expect(text).not.toMatch(/Guardian: Grace Thompson,/);
  });

  it('a minor with no guardian linked: "Emergency contact: <phone>"', () => {
    const text = description(row({ guardians: [] }));
    expect(text).toContain('Emergency contact: 555-0199');
    expect(text).not.toContain('Guardian:');
    expect(text).not.toContain('Parent/Guardian');
  });

  it('an adult: "Emergency contact", never the guardian even if one is linked', () => {
    const text = description(
      row({
        student_date_of_birth: '1990-02-02',
        guardians: [{ name: 'Grace Thompson', phone: '555-0111' }],
      })
    );
    expect(text).toContain('Emergency contact: 555-0199');
    expect(text).not.toContain('Grace Thompson');
    expect(text).not.toContain('Guardian:');
  });

  it('turns 18 today in the school\'s timezone: an adult (no guardian line)', () => {
    // 2026-12-21 noon UTC = 04:00 on Dec 21 in Los Angeles.
    const text = description(
      row({ student_date_of_birth: '2008-12-21', guardians: [{ name: 'Grace Thompson', phone: '555-0111' }] })
    );
    expect(text).not.toContain('Guardian:');
    expect(text).toContain('Emergency contact: 555-0199');
  });

  it('no date of birth: not known to be a minor, so "Emergency contact"', () => {
    const text = description(
      row({ student_date_of_birth: null, guardians: [{ name: 'Grace Thompson', phone: '555-0111' }] })
    );
    expect(text).toContain('Emergency contact: 555-0199');
    expect(text).not.toContain('Guardian:');
  });

  it('no emergency phone and no guardian: no contact line at all', () => {
    const text = description(row({ emergency_contact_phone: null }));
    expect(text).not.toContain('Emergency contact');
    expect(text).not.toContain('Guardian');
  });
});

describe('calendar event: progress from studentProgressService', () => {
  it('"Lesson 2 · 2 of 6 hours done" (no estimate, no "6.00")', () => {
    const text = description(row());
    expect(text).toContain('Lesson 2 · 2 of 6 hours done');
    expect(text).not.toMatch(/Lesson #/);
    expect(text).not.toContain('6.00');
  });

  it('numeric strings from Postgres are coerced and shown without trailing zeros', () => {
    const text = description(
      row({ progress: { ...row().progress, hoursCompleted: '4.50', hoursRequired: '6.00' } })
    );
    expect(text).toContain('4.5 of 6 hours done');
  });

  it('no lesson number set: the hours alone', () => {
    const text = description(row({ lesson_number: null }));
    expect(text).toContain('2 of 6 hours done');
    expect(text).not.toMatch(/Lesson \d/);
  });

  it('lessons track (adult): "N of M lessons done"', () => {
    const text = description(
      row({
        student_date_of_birth: '1990-02-02',
        progress: {
          track: 'lessons',
          lessonsCompleted: 1,
          lessonsBooked: 3,
          lessonsRequired: 3,
          lessonsPercent: 33,
          displayLabel: '1 of 3 lessons (33%)',
          percentComplete: 33,
          needsDateOfBirth: false,
        },
      })
    );
    expect(text).toContain('Lesson 2 · 1 of 3 lessons done');
  });

  it('a completed program says so', () => {
    const text = description(
      row({
        progress: {
          track: 'completed',
          completedAt: null,
          completionReason: null,
          displayLabel: 'Completed',
          percentComplete: 100,
          needsDateOfBirth: false,
        },
      })
    );
    expect(text).toContain('Lesson 2 · Program completed');
  });

  it('an extra lesson after finishing (§135): that, and no number and no hours', () => {
    const text = description(row({ isExtra: true, lesson_number: 4 }));
    expect(text).toMatch(/^Extra lesson$/m);
    expect(text).not.toMatch(/Lesson 4|hours done|Program completed/);
  });

  it('no progress available: no progress line, and never the old estimate', () => {
    const text = description(row({ progress: null }));
    expect(text).not.toMatch(/hours done|lessons done|Lesson #/);
  });
});

describe('calendar event: notes', () => {
  it('the office note stays the "Notes:" line', () => {
    expect(description(row())).toContain('Notes: Pick up at the side gate');
  });

  it('the previous lesson\'s after-lesson note, with its date and the instructor\'s first name', () => {
    const text = description(
      row({ previousLesson: { date: '2026-12-14', instructorFirstName: 'James', note: 'Work on lane changes' } })
    );
    expect(text).toContain('Last lesson (Dec 14, James): Work on lane changes');
  });

  it('no instructor name on file: the date alone', () => {
    const text = description(
      row({ previousLesson: { date: '2026-12-14', instructorFirstName: null, note: 'Work on lane changes' } })
    );
    expect(text).toContain('Last lesson (Dec 14): Work on lane changes');
  });

  it('no previous note: the line is left out', () => {
    expect(description(row({ previousLesson: null }))).not.toContain('Last lesson');
  });
});

describe('calendar event: never on the calendar', () => {
  it('no date of birth, permit number, email, money or student record notes, even if present on the row', () => {
    const content = buildLessonEventContent(
      row({
        student_date_of_birth: '2010-05-01',
        // Extra fields a careless query could add: the builder must not print them.
        student_email: 'ava@example.test',
        permit_number: 'PERMIT-998877',
        student_notes: 'SECRET-OFFICE-NOTE',
        balance: '125.00',
        guardians: [{ name: 'Grace Thompson', phone: '555-0111' }],
        previousLesson: { date: '2026-12-14', instructorFirstName: 'James', note: 'Work on lane changes' },
      }),
      TZ
    );
    const all = `${content.summary}\n${content.description}\n${content.location}`;
    for (const forbidden of ['2010-05-01', '2010', 'May 1', 'ava@example.test', '@', 'PERMIT-998877', 'SECRET-OFFICE-NOTE', '125', '$', 'balance', 'Balance']) {
      expect(all).not.toContain(forbidden);
    }
  });
});
