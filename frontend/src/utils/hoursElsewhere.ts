/** Hours a student drove at another school (docs/ARCHITECTURE.md §123): the words for one entry. */
import type { Enrollment, OtherSchoolHours, ProofKind, Student } from '@/types';
import { dayWords } from './studentCards';

/** The most characters a school's name can have; the server's OTHER_SCHOOL_NAME_MAX. */
export const SCHOOL_NAME_MAX = 120;

export const PROOFS: { kind: ProofKind; word: string; onFile: string }[] = [
  { kind: 'transcript', word: 'Transcript', onFile: 'Transcript on file' },
  { kind: 'letter', word: 'Letter', onFile: 'Letter on file' },
  { kind: 'other', word: 'Other', onFile: 'Other proof on file' },
];
export const proofOf = (entry: OtherSchoolHours) => PROOFS.find((proof) => proof.kind === entry.proofKind) ?? PROOFS[2];

/** "Golden State Driving School, Nov 14"; with the year when that isn't this year. */
export const whereWords = (entry: OtherSchoolHours, today: string): string => `${entry.schoolName}, ${dayWords(entry.proofDate, today)}`;

/** The entries that count for the program on the page; of a student without one, all there are. */
export const entriesOf = (student: Pick<Student, 'activeEnrollment'>, enrollments: Enrollment[] | undefined): OtherSchoolHours[] =>
  (enrollments ?? [])
    .filter((e) => !student.activeEnrollment || e.id === student.activeEnrollment.id)
    .flatMap((e) => e.otherSchoolHours ?? [])
    .filter((entry) => !entry.removedAt);
