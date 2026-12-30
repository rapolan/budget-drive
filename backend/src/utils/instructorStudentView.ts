/**
 * What an instructor sees of a student (docs/ARCHITECTURE.md §72).
 *
 * A WHITELIST, not a strip-list: every field is named here, so a field
 * added to Student later is never sent to an instructor by accident, at
 * any depth.
 *
 * SHOW: name, phone, pickup address (the home address only when it is the
 * pickup address), permit status and expiry, whether they are a minor,
 * the primary guardian's name and phone, training progress, the last
 * completed lesson's after-lesson note, and each enrollment's program and
 * status (who it is assigned to, for the instructor's own checks).
 *
 * HIDE: email, date of birth, the home address (when pickup is elsewhere),
 * the permit number, students.notes (the office's note), emergency
 * contacts, and all money (payment summary, balance, fees, prices,
 * payment arrangements).
 *
 * Only for the instructor's ASSIGNED students - the controllers refuse
 * anyone else's with 403 before this runs. Of a student who isn't theirs they
 * get two things, for a lesson they teach (§28): who to call
 * (lessonContactForInstructor), and the last note and the hours
 * (lessonTrainingForInstructor).
 */

import type { Student, StudentProgress } from '../types';
import { calculateAge } from '../services/studentProgressService';
import { tenantToday } from './tenantTime';

/**
 * Is this instructor assigned to the student - at least one of the
 * student's enrollments names them (assignedInstructorId lives on
 * enrollments, Constraint A/D). An instructor membership not linked to an
 * instructor record is assigned to no one.
 */
export function isAssignedInstructor(
  student: { enrollments?: { assignedInstructorId: string | null }[] },
  instructorId: string | undefined
): boolean {
  if (!instructorId) return false;
  return student.enrollments?.some((e) => e.assignedInstructorId === instructorId) ?? false;
}

/** The same 30-day "expiring" window as the dashboard's Permits Expiring tile. */
export const PERMIT_EXPIRING_WITHIN_DAYS = 30;

export type PermitStatus = 'none' | 'valid' | 'expiring' | 'expired';

export interface InstructorPickupAddress {
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
}

export interface InstructorEnrollmentView {
  id: string;
  studentId: string | null;
  programType: string;
  status: string;
  assignedInstructorId: string | null;
  progress: StudentProgress | null; // training progress - no money in it
}

export interface InstructorStudentView {
  id: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  pickupAddress: InstructorPickupAddress | null;
  permitStatus: PermitStatus;
  permitExpiration: string | null; // YYYY-MM-DD
  isMinor: boolean | null; // null = no date of birth on file
  primaryGuardian: { firstName: string | null; lastName: string | null; phone: string | null } | null;
  progress: StudentProgress | null;
  activeEnrollment: { id: string; programType: string; status: string } | null;
  enrollments: InstructorEnrollmentView[];
  lastLessonNote: { date: string; note: string } | null;
}

/**
 * A DATE column as its own YYYY-MM-DD. node-postgres builds a DATE as
 * local midnight in the server's zone, so the LOCAL getters give back the
 * stored calendar day in any zone (no shift). A string is passed through.
 */
export function dateOnly(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function permitStatusFor(expiration: string | null, today: string): PermitStatus {
  if (!expiration) return 'none';
  if (expiration < today) return 'expired';
  if (expiration <= addDays(today, PERMIT_EXPIRING_WITHIN_DAYS)) return 'expiring';
  return 'valid';
}

function pickupAddressFor(student: Student): InstructorPickupAddress | null {
  const address = student.pickupAddressDifferentFromHome
    ? {
        line1: student.pickupAddressLine1,
        line2: student.pickupAddressLine2,
        city: student.pickupCity,
        state: student.pickupState,
        zipCode: student.pickupZipCode,
      }
    : {
        line1: student.addressLine1,
        line2: student.addressLine2,
        city: student.city,
        state: student.state,
        zipCode: student.zipCode,
      };
  return Object.values(address).some((part) => part) ? address : null;
}

export function studentForInstructor(
  student: Student,
  timezone: string,
  lastLesson: { date: string; instructorNote: string | null } | undefined
): InstructorStudentView {
  const today = tenantToday(timezone);
  const permitExpiration = dateOnly(student.learnerPermitExpiration);
  const age = calculateAge(student.dateOfBirth, timezone);
  const guardian = student.primaryGuardian;

  return {
    id: student.id,
    fullName: student.fullName,
    firstName: student.firstName,
    lastName: student.lastName,
    phone: student.phone,
    pickupAddress: pickupAddressFor(student),
    permitStatus: permitStatusFor(permitExpiration, today),
    permitExpiration,
    isMinor: age === null ? null : age < 18,
    primaryGuardian: guardian
      ? { firstName: guardian.firstName, lastName: guardian.lastName, phone: guardian.phone }
      : null,
    progress: student.progress ?? null,
    activeEnrollment: student.activeEnrollment
      ? {
          id: student.activeEnrollment.id,
          programType: student.activeEnrollment.programType,
          status: student.activeEnrollment.status,
        }
      : null,
    enrollments: (student.enrollments ?? []).map(enrollmentForInstructor),
    lastLessonNote:
      lastLesson && lastLesson.instructorNote
        ? { date: lastLesson.date, note: lastLesson.instructorNote }
        : null,
  };
}

export function enrollmentForInstructor(enrollment: {
  id: string;
  studentId?: string;
  programType: string;
  status: string;
  assignedInstructorId: string | null;
  progress?: StudentProgress;
}): InstructorEnrollmentView {
  return {
    id: enrollment.id,
    studentId: enrollment.studentId ?? null,
    programType: enrollment.programType,
    status: enrollment.status,
    assignedInstructorId: enrollment.assignedInstructorId,
    progress: enrollment.progress ?? null,
  };
}

/** A guardian as an instructor sees one: name and phone (and the row's id, for the screen's list key). */
export function guardianForInstructor(guardian: {
  id?: string;
  guardianId?: string;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
}): { id: string | null; firstName: string | null; lastName: string | null; phone: string | null } {
  return {
    id: guardian.guardianId ?? guardian.id ?? null,
    firstName: guardian.firstName ?? null,
    lastName: guardian.lastName ?? null,
    phone: guardian.phone ?? null,
  };
}

/** Who an instructor can call about a lesson they teach (docs/ARCHITECTURE.md §28). */
export interface InstructorLessonContact {
  studentPhone: string | null;
  /** The main guardian of a student under 18; null for an adult, or when there is none. */
  guardian: { firstName: string | null; lastName: string | null; phone: string | null } | null;
}

/** Without a date of birth a student counts as under 18, as everywhere else. */
export function needsGuardianContact(dateOfBirth: Date | string | null, timezone: string): boolean {
  const age = calculateAge(dateOfBirth, timezone);
  return age === null || age < 18;
}

/** A WHITELIST, as above. `guardian` is only passed for a student under 18. */
export function lessonContactForInstructor(
  studentPhone: string | null | undefined,
  guardian: { firstName?: string | null; lastName?: string | null; phone?: string | null } | undefined
): InstructorLessonContact {
  return {
    studentPhone: studentPhone?.trim() || null,
    guardian: guardian
      ? { firstName: guardian.firstName ?? null, lastName: guardian.lastName ?? null, phone: guardian.phone?.trim() || null }
      : null,
  };
}

/** What an instructor needs to know to teach a student, also one they only cover (docs/ARCHITECTURE.md §28). */
export interface InstructorLessonTraining {
  /** For the ring. null: the lesson isn't in the student's current program. */
  progress: Pick<
    StudentProgress,
    'track' | 'hoursCompleted' | 'hoursRequired' | 'lessonsCompleted' | 'lessonsToDo' | 'lessonsRequired' | 'percentComplete'
  > | null;
  lastLessonNote: { date: string; note: string } | null;
}

/** A WHITELIST, as above. */
export function lessonTrainingForInstructor(
  progress: StudentProgress | undefined,
  lastLesson: { date: string; instructorNote: string | null } | undefined
): InstructorLessonTraining {
  return {
    progress: progress
      ? {
          track: progress.track,
          hoursCompleted: progress.hoursCompleted,
          hoursRequired: progress.hoursRequired,
          lessonsCompleted: progress.lessonsCompleted,
          lessonsToDo: progress.lessonsToDo,
          lessonsRequired: progress.lessonsRequired,
          percentComplete: progress.percentComplete,
        }
      : null,
    lastLessonNote: lastLesson?.instructorNote ? { date: lastLesson.date, note: lastLesson.instructorNote } : null,
  };
}
