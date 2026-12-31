// The shared table of cases (docs/ARCHITECTURE.md §108): the server's rule for
// a student's next step (backend/src/utils/studentNextStep.ts) and
// computeStudentStatus, which Home and the student's record use, must agree on
// who to follow up and who has gone quiet. The backend runs the same file
// against its endpoint (studentOverviewRealDb.integration.test.ts).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ActiveEnrollmentSummary, DeEnrollmentSummary, Lesson, Student } from '@/types';
import { isReadyToMarkComplete, isReadyToMarkDeComplete } from '../studentActionEligibility';
import { computeStudentStatus, isToFollowUp } from '../studentStatus';
import { addCalendarDays, parseLocalDate } from '../timeFormat';

interface Case {
  name: string;
  birth: 'adult' | 'minor' | null;
  permitDay: number | null;
  contactedDaysAgo: number | null;
  btw: { status: string; completed: boolean; enrolledDay: number } | null;
  de: { status: string; completed: boolean; mode: 'classroom' | 'online'; days: number } | null;
  /** Hours at another school (§123). */
  elsewhere?: number;
  lessons: { day: number; status: Lesson['status'] }[];
  noShowAlert: boolean;
  status: string;
  expect: { group: string; step: string | null; attention: boolean; reason: string | null };
}

const CASES: Case[] = JSON.parse(readFileSync(resolve(__dirname, '../../../../backend/src/__tests__/fixtures/nextStepCases.json'), 'utf8'));
const TODAY = '2027-01-14';
const NOW = parseLocalDate(TODAY);
const day = (n: number) => `${addCalendarDays(TODAY, n)}T00:00:00.000Z`;
const REQUIRED = 6; // hours; each lesson is 2

function build(c: Case) {
  const lessons = c.lessons.map((l, i) => ({ id: `l${i}`, studentId: 's', date: day(l.day), startTime: '09:00:00', status: l.status }) as unknown as Lesson);
  const done = c.lessons.filter((l) => l.status === 'completed').length;
  const adult = c.birth === 'adult';
  const activeEnrollment = c.btw && ({ id: 'e', status: c.btw.status, completed: c.btw.completed, enrollmentDate: day(c.btw.enrolledDay) } as unknown as ActiveEnrollmentSummary);
  const deEnrollment = c.de && ({
    id: 'd', status: c.de.status, completed: c.de.completed, deDeliveryMode: c.de.mode, manualCompletedHours: null, cohortName: null, awaitingCertificate: false,
    classroomAttendance: { attendedCurriculumDays: [1, 2, 3, 4].slice(0, c.de.days), isComplete: c.de.days === 4 },
  } as DeEnrollmentSummary);
  const student = {
    id: 's',
    lifecycleStatus: 'active',
    activeEnrollment,
    deEnrollment,
    learnerPermitExpiration: c.permitDay === null ? null : day(c.permitDay),
    lastContactedAt: c.contactedDaysAgo === null ? null : new Date(NOW.getTime() - c.contactedDaysAgo * 24 * 60 * 60 * 1000),
    progress: activeEnrollment && {
      track: adult ? 'lessons' : 'hours', lessonsCompleted: done,
      percentComplete: adult ? 100 : Math.min(100, Math.round(((done * 2 + (c.elsewhere ?? 0)) / REQUIRED) * 100)),
    },
  } as unknown as Student;
  return { student, lessons };
}

describe('the shared table of next-step cases', () => {
  it('is the table the backend runs', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(90);
    expect(new Set(CASES.map((c) => c.name)).size).toBe(CASES.length);
  });

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const { student, lessons } = build(c);
    const { status, displayStatus, reason: why, actionRequired } = computeStudentStatus(student, lessons, NOW, student.activeEnrollment ?? null);
    expect(status).toBe(c.status);
    // Home's "to follow up" has exactly who the Follow up filter on Students has.
    expect(isToFollowUp(student, lessons, NOW, c.noShowAlert)).toBe(c.expect.step === 'call');

    // Asking to follow up here is asking to call there, and the other way
    // round but for a no-show follow-up, which Home counts by itself.
    const { step, group, reason } = c.expect;
    if (status === 'needs_attention') expect(step).toBe('call');
    if (step === 'call' && !c.noShowAlert) expect(status).toBe('needs_attention');
    // Gone quiet there is "Inactive" here (which also stands for no program).
    if (group === 'quiet' && c.btw) expect(status).toBe('inactive');
    // A finish step only where Mark complete is offered too.
    if (reason === 'lessons_done') {
      expect(isReadyToMarkComplete(student, lessons)).toBe(true);
      expect({ displayStatus, why, actionRequired }).toEqual({ displayStatus: 'All hours done', why: 'Mark the program complete', actionRequired: undefined });
    }
    if (reason === 'class_done') expect(isReadyToMarkDeComplete(student.deEnrollment)).toBe(true);
  });
});
