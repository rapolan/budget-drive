/**
 * What a student's card says (docs/ARCHITECTURE.md §108). The server sends the
 * next step as a code and its numbers; the words are written here, and only
 * here, for the cards, the list and the Call panel. Nothing is worked out
 * again: not the step, not the balance, not the progress.
 */
import type { OverviewStudent, StudentNextStep, StudentReason } from '@/api/students';
import type { Lesson, Student } from '@/types';
import { calculateAge } from './age';
import { formatMoney } from './moneyFormat';
import { isReadyToMarkComplete, isReadyToMarkDeComplete } from './studentActionEligibility';
import { getCloseOutLabel } from './studentStatus';
import { addCalendarDays, daysBetween, format12Hour, parseLocalDate, toDateOnlyString } from './timeFormat';

export const STEP_WORD: Record<StudentNextStep, string> = { call: 'Call', pay: 'Pay', book: 'Book', add: 'Add', finish: 'Finish' };

export const studentName = (student: Pick<Student, 'firstName' | 'lastName' | 'fullName'>): string =>
  [student.firstName, student.lastName].filter(Boolean).join(' ') || student.fullName;

/** "$150", and the cents only when there are any. */
const dollars = (amount: number) => formatMoney(amount).replace(/\.00$/, '');

/** "Dec 24"; with its year when that isn't this year. */
function dayWords(date: string, today: string): string {
  const thisYear = date.slice(0, 4) === today.slice(0, 4);
  return parseLocalDate(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(!thisYear && { year: 'numeric' }) });
}

/** "Today, 8:00 AM"; "Sat, 9:00 AM" within a week; "Jan 4, 9:00 AM". */
export function lessonWords(lesson: { date: string; startTime: string }, today: string): string {
  const date = toDateOnlyString(lesson.date);
  const away = daysBetween(today, date);
  const day =
    away === 0
      ? 'Today'
      : date === addCalendarDays(today, 1)
        ? 'Tomorrow'
        : parseLocalDate(date).toLocaleDateString('en-US', away > 1 && away < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' });
  return `${day}, ${format12Hour(lesson.startTime)}`;
}

function reasonWords(reason: StudentReason, today: string): string {
  const on = (date: string) => (date === today ? 'today' : dayWords(date, today));
  switch (reason.code) {
    case 'permit_expired': return `Permit expired ${on(reason.date)}`;
    case 'cancelled': return `Lesson cancelled ${on(reason.date)}`;
    case 'no_show': return `No-show ${on(reason.date)}`;
    case 'no_lessons': return `Enrolled ${on(reason.date)}, no lesson yet`;
    case 'lesson_gap':
    case 'quiet': return `No lesson for ${reason.days} days`;
    case 'owes': return 'Money owed';
    case 'fee': return 'Fee due';
    case 'no_lesson_booked': return 'No lesson booked';
    case 'no_birth_date': return 'Birth date missing';
    case 'no_guardian': return 'Guardian missing';
    case 'no_program': return 'No program yet';
    case 'lessons_done': return 'All lessons done';
    case 'class_done': return 'All class days attended';
    case 'suspended': return 'Program suspended';
    case 'inactive': return 'Program inactive';
  }
}

/** Nothing for a lesson to say: what the student is doing instead. */
function programLine({ activeEnrollment, deEnrollment }: OverviewStudent): string {
  if (activeEnrollment) return 'No lesson booked';
  if (deEnrollment?.deDeliveryMode === 'online') return 'Online class';
  if (deEnrollment) return deEnrollment.cohortName ?? 'Not in a class yet';
  return 'No program yet';
}

function money({ balance, hasOutstandingFee, outstandingFeeAmount = 0 }: OverviewStudent): string | null {
  const owed = balance?.owed ?? 0;
  if (owed > 0) return `Owes ${dollars(owed)}${hasOutstandingFee ? ` + ${dollars(outstandingFeeAmount)} fee` : ''}`;
  if (hasOutstandingFee) return `Fee due ${dollars(outstandingFeeAmount)}`;
  if (balance && balance.credit > 0) return `${dollars(balance.credit)} credit`;
  return balance?.hasMoneyHistory && !balance.unknown ? 'Paid' : null;
}

export interface Ring {
  /** In the ring: "1/3", or only the number done. */
  text: string;
  spoken: string;
  /** 0 to 1. */
  filled: number;
  /** All there is to do is done, and the app knows it. */
  done: boolean;
}

/** "2 lessons done": all there is to say without a set number to reach. */
const lessonsDone = (done: number): string => (done === 0 ? 'No lessons yet' : `${done} ${done === 1 ? 'lesson' : 'lessons'} done`);

function ring(student: OverviewStudent, program: 'btw' | 'de' | undefined): Ring {
  const { progress, deEnrollment } = student;
  const lessons = progress && program !== 'de' && student.reason?.code !== 'class_done';
  if (!lessons && deEnrollment) {
    if (deEnrollment.deDeliveryMode === 'online') {
      const hours = Number(deEnrollment.manualCompletedHours ?? 0);
      return { text: `${hours}h`, spoken: `${hours} ${hours === 1 ? 'hour' : 'hours'} of online class`, filled: deEnrollment.completed ? 1 : 0, done: deEnrollment.completed };
    }
    const days = deEnrollment.classroomAttendance?.attendedCurriculumDays.length ?? 0;
    return { text: `${days}/4`, spoken: `${days} of 4 class days`, filled: days / 4, done: deEnrollment.completed || deEnrollment.classroomAttendance?.isComplete === true };
  }
  if (!progress) {
    const over = student.lifecycleStatus === 'completed';
    return { text: '–', spoken: over ? 'Program completed' : 'No program', filled: over ? 1 : 0, done: over };
  }
  const did = progress.lessonsCompleted ?? 0;
  // What happens to be booked is no goal: the count alone, in an empty ring.
  if (progress.track === 'lessons') return { text: String(did), spoken: lessonsDone(did), filled: 0, done: false };
  const planned = progress.lessonsRequired ?? 0;
  // Only the hours track has a finish line (isReadyToMarkComplete).
  const done = progress.track === 'completed' || (progress.track === 'hours' && progress.percentComplete >= 100);
  if (planned === 0 && did === 0) return { text: '0', spoken: 'No lessons yet', filled: 0, done: false };
  if (did > planned || (done && did < planned)) return { text: String(did), spoken: lessonsDone(did), filled: 1, done };
  return { text: `${did}/${planned}`, spoken: `${did} of ${planned} lessons`, filled: done ? 1 : did / planned, done };
}

/** amber, blue, green, or plain. */
export type Tone = 'attention' | 'accent' | 'done' | 'plain';

export interface CardView {
  name: string;
  ring: Ring;
  /** The list's Progress in words; null: a bar says it. */
  progress: string | null;
  line: string;
  /** null: nothing to say, or not to this person. */
  money: string | null;
  /** The buttons, for someone who may press them: the next step, and Finish before Book for an adult who may be done. */
  steps: { step: StudentNextStep; tone: Tone }[];
  /** How the next step looks. */
  tone: Tone;
  /** What is written in bold amber. */
  bold: 'line' | 'money' | null;
}

export interface Viewer {
  canWrite: boolean;
  /** Completing a program is the owner's and the admins'. */
  isManager: boolean;
  canSeeMoney: boolean;
}

export function cardView(student: OverviewStudent, today: string, viewer: Viewer, program?: 'btw' | 'de'): CardView {
  const { nextStep, attention, reason, nextLesson, lifecycleStatus } = student;
  const next = nextLesson ? lessonWords(nextLesson, today) : null;
  // Without the money there is nothing to say about a step that is money.
  const said = nextStep === 'pay' && !viewer.canSeeMoney ? null : nextStep;
  // Without a set number of lessons only the office knows whether this was the last one.
  const maybeDone = said === 'book' && student.progress?.track === 'lessons' && completable(student).some((c) => c.program === 'btw');

  let line: string;
  if (lifecycleStatus === 'dropped') line = (viewer.canSeeMoney && getCloseOutLabel(student)) || 'Dropped';
  else if (lifecycleStatus === 'completed') line = student.deEnrollment?.awaitingCertificate ? 'Completed, awaiting certificate' : 'Completed';
  else if (lifecycleStatus === 'archived') line = 'Archived';
  else if (maybeDone) line = `${lessonsDone(student.progress?.lessonsCompleted ?? 0)}, none booked`;
  else if (reason && reason.code !== 'owes' && reason.code !== 'fee') line = reasonWords(reason, today);
  else line = next ?? programLine(student);

  const tone: Tone = !said ? 'plain' : attention ? 'attention' : said === 'finish' ? 'done' : 'accent';
  const may = said === 'call' || (viewer.canWrite && (said !== 'finish' || viewer.isManager));
  const steps: CardView['steps'] = said && may ? [{ step: said, tone }] : [];
  if (maybeDone && may && viewer.isManager && isAdult(student, today)) steps.unshift({ step: 'finish', tone: 'done' });
  return {
    name: studentName(student),
    ring: ring(student, program),
    progress: !student.progress ? ring(student, program).spoken : student.progress.track === 'lessons' ? lessonsDone(student.progress.lessonsCompleted ?? 0) : null,
    line,
    money: viewer.canSeeMoney && !(lifecycleStatus === 'dropped' && student.closeOut) ? money(student) : null,
    steps,
    tone,
    bold: !said || !attention ? null : said === 'call' ? 'line' : 'money',
  };
}

/** "Behind the wheel and driver education"; null without a program. */
export function programWords({ activeEnrollment, deEnrollment }: Pick<Student, 'activeEnrollment' | 'deEnrollment'>): string | null {
  if (activeEnrollment && deEnrollment) return 'Behind the wheel and driver education';
  return activeEnrollment ? 'Behind the wheel' : deEnrollment ? 'Driver education' : null;
}

/** The programs of this student that can be marked complete now, by the rules every page uses. */
export function completable(student: OverviewStudent): { enrollmentId: string; program: 'btw' | 'de' }[] {
  const scheduled = student.scheduledLessons > 0 ? [{ studentId: student.id, status: 'scheduled' } as Lesson] : [];
  const { activeEnrollment, deEnrollment } = student;
  return [
    ...(activeEnrollment && isReadyToMarkComplete(student, scheduled) ? [{ enrollmentId: activeEnrollment.id, program: 'btw' as const }] : []),
    ...(deEnrollment && isReadyToMarkDeComplete(deEnrollment) ? [{ enrollmentId: deEnrollment.id, program: 'de' as const }] : []),
  ];
}

/** Whose guardians to show with their numbers. Without a birth date: also. */
export const mayHaveGuardians = (student: Student, today: string): boolean => (calculateAge(student.dateOfBirth, today) ?? 0) < 18;
/** Known to be 18 or older; without a birth date: no. */
const isAdult = (student: Student, today: string): boolean => (calculateAge(student.dateOfBirth, today) ?? 0) >= 18;
export const isMinor = (student: Student, today: string): boolean => (calculateAge(student.dateOfBirth, today) ?? 18) < 18;

/** What else is missing or open, that the line doesn't say already. For the list, which has room for it. */
export function otherFlags(student: OverviewStudent, view: CardView): string[] {
  return [
    student.needsGuardian && 'Guardian missing',
    !student.dateOfBirth && 'Birth date missing',
    student.deEnrollment?.awaitingCertificate && student.lifecycleStatus === 'active' && 'Awaiting certificate',
    student.noShowAlert && !view.line.startsWith('No-show') && 'No-show follow-up',
  ].filter((flag): flag is string => Boolean(flag) && flag !== view.line);
}
