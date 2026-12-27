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
  it('renders the hours-track display label exactly, not a recomputed value', () => {
    render(
      <StudentProgressCard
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

    expect(screen.getByText('4.5 / 6 hrs')).toBeInTheDocument();
    // The stale totalHoursCompleted (999) must never leak into the display.
    expect(screen.queryByText(/999/)).not.toBeInTheDocument();
  });

  it('renders "No lessons booked" for a zero-booked lessons-track student, never "0%"', () => {
    render(
      <StudentProgressCard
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

  it('shows the same three achievement badges for a lessons-track (adult) student', () => {
    render(
      <StudentProgressCard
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

    expect(screen.getByText('2 of 3 lessons (67%)')).toBeInTheDocument();
    expect(screen.getByText('Achievement Badges')).toBeInTheDocument();
    expect(screen.getByText('Mile One')).toBeInTheDocument();
    expect(screen.getByText('Cali Cruiser')).toBeInTheDocument();
    expect(screen.getByText('The Golden Ticket')).toBeInTheDocument();
  });

  it('shows the lesson count as the primary label and the hours figure in a separate caption for a minor', () => {
    render(
      <StudentProgressCard
        student={makeStudent({
          track: 'hours',
          hoursCompleted: 4.5,
          hoursRequired: 6,
          hoursScheduled: 0,
          lessonsCompleted: 3,
          lessonsRequired: 3,
          displayLabel: '4.5 / 6 hrs',
          percentComplete: 100,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );

    expect(screen.getByText('3 / 3 lessons')).toBeInTheDocument();
    expect(screen.getByText('Required Hours')).toBeInTheDocument();
    expect(screen.getByText('4.5 / 6 hrs')).toBeInTheDocument();
    expect(screen.getByText(/California requires 6 behind-the-wheel hours/i)).toBeInTheDocument();
  });

  it('does not show the hours caption for an adult (lessons track)', () => {
    render(
      <StudentProgressCard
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

  it('flags lesson-count-met-but-hours-not-met: three 90-minute lessons against a 6-hour/120-minute-standard minor', () => {
    // lessonsRequired = ceil(6*60/120) = 3, lessonsCompleted = 3 (count met),
    // but hoursCompleted = 4.5 < hoursRequired = 6 (hours not met).
    render(
      <StudentProgressCard
        student={makeStudent({
          track: 'hours',
          hoursCompleted: 4.5,
          hoursRequired: 6,
          hoursScheduled: 0,
          lessonsCompleted: 3,
          lessonsRequired: 3,
          displayLabel: '4.5 / 6 hrs',
          percentComplete: 100,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );

    expect(screen.getByText(/Lesson count met, but only 4.5 of 6 required hours logged/i)).toBeInTheDocument();
  });

  // fix/phase1-polish (section 91): numeric strings from the API show as "6", not "6.00".
  it('hours that arrive as numeric strings ("6.00", "4.50") show without forced decimals', () => {
    render(
      <StudentProgressCard
        student={makeStudent({
          track: 'hours',
          hoursCompleted: '4.50' as unknown as number,
          hoursRequired: '6.00' as unknown as number,
          hoursScheduled: 0,
          lessonsCompleted: 3,
          lessonsRequired: 3,
          displayLabel: '4.5 / 6 hrs',
          percentComplete: 100,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );
    expect(screen.getByText(/California requires 6 behind-the-wheel hours/)).toBeInTheDocument();
    expect(screen.getByText(/only 4\.5 of 6 required hours logged/)).toBeInTheDocument();
  });

  it('does not flag the mismatch when both lesson count and hours are met', () => {
    render(
      <StudentProgressCard
        student={makeStudent({
          track: 'hours',
          hoursCompleted: 6,
          hoursRequired: 6,
          hoursScheduled: 0,
          lessonsCompleted: 3,
          lessonsRequired: 3,
          displayLabel: '6 / 6 hrs',
          percentComplete: 100,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );

    expect(screen.queryByText(/Lesson count met, but only/i)).not.toBeInTheDocument();
  });

  it('does not flag the mismatch when the lesson count itself is not yet met', () => {
    render(
      <StudentProgressCard
        student={makeStudent({
          track: 'hours',
          hoursCompleted: 2,
          hoursRequired: 6,
          hoursScheduled: 0,
          lessonsCompleted: 1,
          lessonsRequired: 3,
          displayLabel: '2 / 6 hrs',
          percentComplete: 33,
          needsDateOfBirth: false,
        })}
        lessons={[]}
      />
    );

    expect(screen.queryByText(/Lesson count met, but only/i)).not.toBeInTheDocument();
  });

  it('shows an "add date of birth" prompt when needsDateOfBirth is true', () => {
    render(
      <StudentProgressCard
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
    <StudentProgressCard
      student={makeStudent({ track: 'hours', hoursCompleted: 4, hoursRequired: 6, hoursScheduled: 0, lessonsCompleted: 2, lessonsRequired: 3, displayLabel: '4 / 6 hrs', percentComplete: 67, needsDateOfBirth: false })}
      lessons={[lesson('a', 'completed', true), lesson('b', 'completed', true), lesson('c', 'completed', false), lesson('d', 'scheduled', false)]}
    />
  );
  expect(container).toHaveTextContent('2 / 3 lessons');
  expect(container).toHaveTextContent('2Completed0Scheduled2Total');
});
