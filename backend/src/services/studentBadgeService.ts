/**
 * Student badges (docs/ARCHITECTURE.md §122): reading what the one rule needs
 * (computeStudentBadges), and what one action earned. Nothing is stored and
 * nothing is sent to anybody.
 */

import { query } from '../config/database';
import type { BadgesEarned, EarnedBadge, Enrollment, Lesson, StudentBadge } from '../types';
import { createLogger } from '../utils/logger';
import { resolveTenantTimezone, tenantLocalDateSql } from '../utils/tenantTime';
import { getDisplayDriverTrainingEnrollmentsBatch } from './enrollmentService';
import { loadOtherSchoolHours } from './otherSchoolHoursReads';
import { getGuardiansForStudentsBatch } from './studentGuardianService';
import { calculateAge, computeStudentBadges, progressTrackOf } from './studentProgressService';
import { getTenantSettings } from './tenantService';

const logger = createLogger('StudentBadgeService');

interface Records {
  student: { id: string; name: string; phone: string | null; dateOfBirth: string | null };
  /** The one progress shows; null for a student in driver education only. */
  program: Enrollment | null;
  input: Parameters<typeof computeStudentBadges>[0];
  lessons: (Parameters<typeof computeStudentBadges>[1][number] & { id: string })[];
  standard: number;
  timezone: string;
}

/** null: no such student in this school. */
async function load(tenantId: string, studentId: string): Promise<Records | null> {
  const settings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(settings?.timezone);
  const program = (await getDisplayDriverTrainingEnrollmentsBatch([studentId], tenantId)).get(studentId) ?? null;
  // Days and the birth date as text: a Date would read them in the server's own zone.
  const { rows } = await query(
    `SELECT s.id, COALESCE(NULLIF(TRIM(s.first_name), ''), s.full_name) AS name, s.phone, s.date_of_birth::text AS date_of_birth,
            s.archived_at IS NOT NULL AS archived,
            ${tenantLocalDateSql('s.archived_at', 3)} AS archived_on,
            ${tenantLocalDateSql('e.completed_at', 3)} AS completed_on,
            CASE WHEN e.status = 'withdrawn' THEN ${tenantLocalDateSql('e.withdrawn_at', 3)} END AS withdrawn_on
       FROM students s
       LEFT JOIN enrollments e ON e.id = $4 AND e.student_id = s.id AND e.tenant_id = s.tenant_id
      WHERE s.id = $1 AND s.tenant_id = $2`,
    [studentId, tenantId, timezone, program?.id ?? null]
  );
  if (rows.length === 0) return null;
  const row = rows[0];

  const lessons = program
    ? (await query(
        `SELECT id, date::text AS date, start_time::text AS start_time, duration, status, lesson_type
           FROM lessons WHERE tenant_id = $1 AND enrollment_id = $2`,
        [tenantId, program.id]
      )).rows
    : [];
  const elsewhere = program ? ((await loadOtherSchoolHours(tenantId, [program.id])).get(program.id) ?? []) : [];

  return {
    student: { id: row.id, name: row.name, phone: row.phone, dateOfBirth: row.date_of_birth },
    program,
    input: {
      dateOfBirth: row.date_of_birth,
      hoursRequired: program?.hoursRequired ?? 0,
      completed: program?.completed ?? false,
      completedAt: program?.completedAt ?? null,
      completionReason: program?.completionReason ?? null,
      trackOverride: program?.trackOverride ?? null,
      elsewhere: elsewhere.filter((e) => !e.removedAt).map((e) => ({ minutes: e.minutes, provedOn: e.proofDate })),
      ended: Boolean(program?.completed) || row.archived || (program !== null && program.status !== 'active'),
      endedOn: program?.completed ? row.completed_on : (row.withdrawn_on ?? row.archived_on),
    },
    lessons: lessons.map((l) => ({
      id: l.id, date: l.date, startTime: l.start_time, duration: Number(l.duration), status: l.status, lessonType: l.lesson_type,
    })),
    standard: settings?.standardLessonLengthMinutes ?? 120,
    timezone,
  };
}

/** As an object, so that a test can make it fail. */
export const badgeReads = { load };

const badgesOf = ({ standard, timezone }: Records, input: Records['input'], lessons: Records['lessons']): StudentBadge[] =>
  computeStudentBadges(input, lessons, standard, timezone);

/** The three badges, or none for driver education only. null: no such student in this school. */
export const getStudentBadges = async (tenantId: string, studentId: string): Promise<StudentBadge[] | null> => {
  const records = await badgeReads.load(tenantId, studentId);
  if (!records) return null;
  return records.program ? badgesOf(records, records.input, records.lessons) : [];
};

/**
 * Who hears of it: under 18 the main guardian, otherwise the student, also
 * without a birth date (as "who to call" on the student's page, §111). null
 * when that one has no number.
 *
 * Only for somebody who just marked this student's lesson or program: the office,
 * or the instructor of that lesson, who has these same two numbers with it (§28).
 */
async function whoToText(tenantId: string, { student, timezone }: Records): Promise<BadgesEarned['textTo']> {
  const age = calculateAge(student.dateOfBirth, timezone);
  if (age === null || age >= 18) {
    const phone = student.phone?.trim();
    return phone ? { who: 'student', firstName: student.name, phone } : null;
  }
  const guardian = (await getGuardiansForStudentsBatch([student.id], tenantId)).get(student.id);
  const phone = guardian?.phone?.trim();
  return phone ? { who: 'guardian', firstName: guardian?.firstName?.trim() || null, phone } : null;
}

const HOW: Record<StudentBadge['badge'], Record<'hours' | 'lessons', EarnedBadge['how']>> = {
  mile_one: { hours: 'first_lesson', lessons: 'first_lesson' },
  cali_cruiser: { hours: 'half_hours', lessons: 'second_lesson' },
  golden_ticket: { hours: 'all_hours', lessons: 'program' },
};

/**
 * What an action earned: the badges there are now and wouldn't be without it.
 * It comes after the save and never fails it.
 */
async function earned(
  tenantId: string,
  studentId: string,
  without: (records: Records & { program: Enrollment }) => { input: Records['input']; lessons: Records['lessons']; how?: EarnedBadge['how'] } | null
): Promise<BadgesEarned[]> {
  try {
    const records = await badgeReads.load(tenantId, studentId);
    if (!records?.program) return [];
    const before = without({ ...records, program: records.program });
    if (!before) return [];
    const had = new Set(badgesOf(records, before.input, before.lessons).filter((b) => b.earned).map((b) => b.badge));
    const track = progressTrackOf(records.input, records.timezone);
    const badges = badgesOf(records, records.input, records.lessons)
      .filter((b) => b.earned && !had.has(b.badge))
      .map(({ badge }) => ({ badge, how: before.how ?? HOW[badge][track] }));
    if (badges.length === 0) return [];
    return [{
      studentId,
      firstName: records.student.name,
      hoursRequired: (track === 'hours' && Number(records.program.hoursRequired)) || null,
      badges,
      textTo: await whoToText(tenantId, records),
    }];
  } catch (error) {
    logger.warn('Badges could not be worked out (non-blocking)', { tenantId, studentId, error: error instanceof Error ? error.message : 'Unknown error' });
    return [];
  }
}

/** Only for a lesson that this request itself marked completed. */
export const badgesEarnedByLesson = (tenantId: string, lesson: Pick<Lesson, 'id' | 'studentId'>): Promise<BadgesEarned[]> =>
  earned(tenantId, lesson.studentId, ({ input, lessons }) =>
    // Of another program than the one that shows: nothing.
    lessons.some((l) => l.id === lesson.id) ? { input, lessons: lessons.filter((l) => l.id !== lesson.id) } : null
  );

/** Only for a program that this request itself completed. */
export const badgesEarnedByProgram = (tenantId: string, enrollment: Pick<Enrollment, 'id' | 'studentId'>): Promise<BadgesEarned[]> =>
  earned(tenantId, enrollment.studentId, ({ program, input, lessons }) =>
    program.id === enrollment.id ? { input: { ...input, completed: false, ended: false, endedOn: null }, lessons, how: 'program' } : null
  );

/** One entry for each student, whatever the number of lessons. */
export const mergeEarned = (all: BadgesEarned[]): BadgesEarned[] => {
  const byStudent = new Map<string, BadgesEarned>();
  for (const one of all) {
    const has = byStudent.get(one.studentId);
    byStudent.set(one.studentId, has ? { ...one, badges: [...has.badges, ...one.badges] } : one);
  }
  return [...byStudent.values()];
};
