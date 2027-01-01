/**
 * The words around finishing a program (docs/ARCHITECTURE.md §108): the question before
 * it, and the card right after the last lesson. The server says who is ready and what
 * follows; this only says it.
 */
import type { FinishingProgram, OverviewStudent } from '@/api/students';
import { hoursLine, hoursWords, lessonsDone } from './drivingHours';
import { completedWords, dollars } from './studentCards';

/** On every button that finishes behind the wheel, and on the one that confirms it. */
export const FINISH = 'Finish program';
export const finishTitle = (name: string) => `Finish ${name}'s program?`;

const PROGRAM = { btw: 'Behind the wheel', de: 'Driver education' } as const;
export const programOf = (program: 'btw' | 'de') => PROGRAM[program];

/** "All 6 hours are done": the student's own hours. */
export const allHoursAreDone = (required: number | undefined): string => {
  const all = hoursWords(required);
  return `All ${all} ${all === '1 hour' ? 'is' : 'are'} done`;
};

/** "6 of 6 hours, 3 lessons done"; for an adult only the lessons; for driver education the class. */
export function finishedWords(student: OverviewStudent, program: 'btw' | 'de'): string {
  if (program === 'de') return completedWords(student, 'de').title;
  const { progress } = student;
  const lessons = lessonsDone(progress?.lessonsCompleted ?? 0, progress?.hoursElsewhere);
  return progress?.track === 'hours' ? `${hoursLine(progress)}, ${lessons[0].toLowerCase()}${lessons.slice(1)}` : lessons;
}

/** What is owed, what is not paid, or what is left over; nothing when it is even. */
export function finishMoney({ balance, hasOutstandingFee, outstandingFeeAmount = 0 }: OverviewStudent): { words: string; due: boolean }[] {
  return [
    ...(balance && balance.owed > 0 ? [{ words: `Owes ${dollars(balance.owed)}`, due: true }] : []),
    ...(hasOutstandingFee ? [{ words: `Fee due ${dollars(outstandingFeeAmount)}`, due: true }] : []),
    ...(balance && balance.credit > 0 ? [{ words: `${dollars(balance.credit)} credit on the account`, due: false }] : []),
  ];
}

const OTHER = { driver_training: 'behind the wheel', driver_education: 'driver education' } as const;

/** "Isla moves from Active to Completed. Next comes the certificate." */
export function whatFollows(student: OverviewStudent, { lifecycle, otherOpen, certificateNext }: FinishingProgram): string {
  const name = student.firstName || student.fullName;
  const where =
    lifecycle === 'completed' ? `${name} moves from Active to Completed.`
    : otherOpen ? `${name} stays Active: ${OTHER[otherOpen]} is still open.`
    : lifecycle === 'dropped' ? `${name} moves from Active to Dropped, because another program was left before its end.`
    : lifecycle === 'archived' ? `${name} stays in the archive.`
    : `${name} stays Active.`;
  return certificateNext ? `${where} Next comes the certificate.` : where;
}
