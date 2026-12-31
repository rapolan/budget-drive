import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { StudentProgressCard } from './StudentProgressCard';
import type { Lesson, Student, StudentProgress } from '@/types';

afterEach(cleanup);

function makeStudent(progress: StudentProgress): Student {
  return {
    id: 'student-1',
    tenantId: 'tenant-1',
    fullName: 'Test Student',
    email: 'test@example.com',
    status: 'active',
    enrollmentDate: new Date('2026-01-01'),
    totalHoursCompleted: 999, // deliberately wrong/stale - must never be read for display
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    progress,
  } as Student;
}

// Regression coverage: StudentProgressCard previously computed its own
// hours/percentage math with a hardcoded || 40 fallback (inconsistent with
// every other || 6 fallback elsewhere in the app). It must now render only
// the backend-computed progress payload's displayLabel.
describe('StudentProgressCard', () => {
  it('the big words are the hours the server sent, not a recomputed value', () => {
    render(
      <StudentProgressCard elsewhere={[]} today="2026-12-24"
        student={makeStudent({
          track: 'hours',
          hoursCompleted: 4.5,
          hoursRequired: 6,
          hoursScheduled: 0,
          displayLabel: '4.5 / 6 hrs',
          percentComplete: 75,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );

    expect(screen.getAllByText('4.5 of 6 hours')).toHaveLength(2);
    // The stale totalHoursCompleted (999) must never leak into the display.
    expect(screen.queryByText(/999/)).not.toBeInTheDocument();
  });

  it('renders "No lessons booked" for a zero-booked lessons-track student, never "0%"', () => {
    render(
      <StudentProgressCard elsewhere={[]} today="2026-12-24"
        student={makeStudent({
          track: 'lessons',
          lessonsCompleted: 0,
          lessonsBooked: 0,
          displayLabel: 'No lessons booked',
          percentComplete: 0,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );

    expect(screen.getByText('No lessons booked')).toBeInTheDocument();
    expect(screen.queryByText(/0%/)).not.toBeInTheDocument();
  });

  it('shows the badges it is given, and nothing about them without any', () => {
    render(
      <StudentProgressCard elsewhere={[]} today="2026-12-24"
        student={makeStudent({
          track: 'lessons',
          lessonsCompleted: 2,
          lessonsBooked: 3,
          lessonsPercent: 67,
          displayLabel: '2 of 3 lessons (67%)',
          percentComplete: 67,
          needsDateOfBirth: false,
        })}
        lessons={[]}
        badges={[{ badge: 'mile_one', earned: true, earnedOn: '2026-12-09', toGo: null }, { badge: 'cali_cruiser', earned: false, earnedOn: null, toGo: 1 }, { badge: 'golden_ticket', earned: false, earnedOn: null, toGo: 'completion' }]}
      />
    );

    expect(screen.getByText('2 of 3 lessons (67%)')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Badges' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Mile One, earned December 9')).toBeInTheDocument();
    cleanup();
    render(<StudentProgressCard elsewhere={[]} today="2026-12-24" student={makeStudent({ track: 'lessons', lessonsCompleted: 2, displayLabel: '', percentComplete: 0, needsDateOfBirth: false })} lessons={[]} />);
    expect(screen.queryByRole('heading', { name: 'Badges' })).toBeNull();
  });

  it('a minor: the hours, the lessons line under the bar, and what California requires', () => {
    render(
      <StudentProgressCard elsewhere={[]} today="2026-12-24"
        student={makeStudent({
          track: 'hours',
          hoursCompleted: 4.5,
          hoursRequired: 6,
          hoursScheduled: 0,
          lessonsCompleted: 3,
          lessonsToDo: 1,
          displayLabel: '4.5 / 6 hrs',
          percentComplete: 75,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );

    expect(screen.getByText('3 lessons done, 1 to go')).toBeInTheDocument();
    expect(screen.getByText('75.0% Complete')).toBeInTheDocument();
    expect(screen.queryByText(/Lesson count met/)).toBeNull();
    expect(screen.getByText('Required Hours')).toBeInTheDocument();
    expect(screen.getAllByText('4.5 of 6 hours')).toHaveLength(2);
    expect(screen.getByText(/California requires 6 behind-the-wheel hours/i)).toBeInTheDocument();
  });

  it('does not show the hours caption for an adult (lessons track)', () => {
    render(
      <StudentProgressCard elsewhere={[]} today="2026-12-24"
        student={makeStudent({
          track: 'lessons',
          lessonsCompleted: 2,
          lessonsBooked: 3,
          lessonsPercent: 67,
          displayLabel: '2 of 3 lessons (67%)',
          percentComplete: 67,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );

    expect(screen.queryByText('Required Hours')).not.toBeInTheDocument();
  });

  // fix/phase1-polish (section 91): numeric strings from the API show as "6", not "6.00".
  it('hours that arrive as numeric strings ("6.00", "4.50") show without forced decimals', () => {
    render(
      <StudentProgressCard elsewhere={[]} today="2026-12-24"
        student={makeStudent({
          track: 'hours',
          hoursCompleted: '4.50' as unknown as number,
          hoursRequired: '6.00' as unknown as number,
          hoursScheduled: 0,
          lessonsCompleted: 3,
          lessonsToDo: 1,
          displayLabel: '4.5 / 6 hrs',
          percentComplete: 75,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );
    expect(screen.getByText(/California requires 6 behind-the-wheel hours/)).toBeInTheDocument();
    expect(screen.getAllByText('4.5 of 6 hours')).toHaveLength(2);
  });

  it('shows an "add date of birth" prompt when needsDateOfBirth is true', () => {
    render(
      <StudentProgressCard elsewhere={[]} today="2026-12-24"
        student={makeStudent({
          track: 'hours',
          hoursCompleted: 0,
          hoursRequired: 6,
          hoursScheduled: 0,
          displayLabel: '0 / 6 hrs',
          percentComplete: 0,
          needsDateOfBirth: true,
        })}
        lessons={[]}
      />
    );

    expect(screen.getByText(/add a date of birth/i)).toBeInTheDocument();
  });
});

it('counts only driving in its boxes, like the progress above them (§121)', () => {
  const lesson = (id: string, status: string, countsAsDriving: boolean) => ({ id, studentId: 'student-1', status, countsAsDriving }) as unknown as Lesson;
  const { container } = render(
    <StudentProgressCard elsewhere={[]} today="2026-12-24"
      student={makeStudent({ track: 'hours', hoursCompleted: 4, hoursRequired: 6, hoursScheduled: 0, lessonsCompleted: 2, lessonsToDo: 1, displayLabel: '4 / 6 hrs', percentComplete: 67, needsDateOfBirth: false })}
      lessons={[lesson('a', 'completed', true), lesson('b', 'completed', true), lesson('c', 'completed', false), lesson('d', 'scheduled', false)]}
    />
  );
  expect(container).toHaveTextContent('2 lessons done, 1 to go');
  expect(container).toHaveTextContent('2Completed0Scheduled2Total');
});

it('hours from another school: read only, and the hours add up (§123)', () => {
  render(
    <StudentProgressCard
      today="2026-12-24"
      student={{ id: 's1', progress: { track: 'hours', hoursCompleted: 4, hoursRequired: 6, hoursElsewhere: 2, hoursToDo: 2, lessonsCompleted: 1, lessonsToDo: 1, displayLabel: '4 / 6 hrs', percentComplete: 67, needsDateOfBirth: false } } as Student}
      lessons={[]}
      elsewhere={[{ id: 'e1', schoolName: 'Golden State Driving School', hours: 2, proofDate: '2025-11-14', proofKind: 'letter', addedAt: '2026-12-01T18:00:00Z', addedByName: 'Rob', removedAt: null, removedByName: null }]}
    />
  );
  expect(screen.getByText('2 hours, Golden State Driving School, Nov 14, 2025. Letter on file')).toBeInTheDocument();
  expect(screen.getByText(/1 lesson done here, 1.to.go/)).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});
