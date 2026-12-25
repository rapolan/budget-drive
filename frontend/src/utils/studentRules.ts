/**
 * What a student's record must keep to, for every form that edits one: the full
 * form (StudentModal) and the panels of the student's own page
 * (docs/ARCHITECTURE.md §112). The server checks what matters again.
 */
import type { Student } from '@/types';
import { trainingHoursProblem } from './trainingHours';

/** One name out of three, as it is saved in full_name. */
export const fullNameOf = (first?: string | null, middle?: string | null, last?: string | null): string =>
  [first, middle, last].filter(Boolean).join(' ').trim();

/** The server's own words (studentService). */
export const ADULT_EMAIL_NEEDED = 'Email is required for adult students (18+)';
export const adultEmailProblem = (email: string | null | undefined, adult: boolean): string | null => (adult && !email?.trim() ? ADULT_EMAIL_NEEDED : null);

export const isWholePhone = (phone?: string | null): boolean => (phone ?? '').replace(/\D/g, '').length >= 10;
const looksLikeEmail = (email?: string | null): boolean => /\S+@\S+\.\S+/.test(email ?? '');

/**
 * Somebody must be reachable: the student's own phone or the emergency
 * contact's, or for a minor a guardian with a phone or an email.
 */
export const hasRequiredContact = (
  { phone, emergencyContactPhone }: { phone?: string | null; emergencyContactPhone?: string | null },
  adult: boolean,
  guardians: { phone?: string | null; email?: string | null }[]
): boolean =>
  isWholePhone(phone) || isWholePhone(emergencyContactPhone) || (!adult && guardians.some((g) => isWholePhone(g.phone) || looksLikeEmail(g.email)));

/** The school's own number of hours, when the program has none. */
export const defaultHoursOf = (settings: { defaultHoursRequired?: number | string | null } | null | undefined): number => Number(settings?.defaultHoursRequired ?? 6) || 6;

/**
 * The program's own hours; progress only carries them on the hours track (§87).
 * Postgres sends "6.00", so a number: "unchanged" compares numbers (§91).
 */
export const hoursOnFile = (student: Pick<Student, 'activeEnrollment' | 'progress'>, defaultHours: number): number =>
  Number(student.activeEnrollment?.hoursRequired || student.progress?.hoursRequired || defaultHours);

/** As trainingHoursProblem, for a box that has to have a number in it. */
export const hoursProblem = (typed: string): string | null => trainingHoursProblem(typed.trim() === '' ? 0 : typed);
