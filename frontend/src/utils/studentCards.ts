/**
 * What a student's card says (docs/ARCHITECTURE.md §108). The server sends the
 * next step as a code and its numbers; the words are written here, and only
 * here, for the cards, the list and the Call panel. Nothing is worked out
 * again: not the step, not the balance, not the progress.
 */
import type { Contacted, OverviewStudent, StudentNextStep, StudentReason } from '@/api/students';
import type { FeeFlagHistoryEntry } from '@/api/feeFlags';
import type { Lesson, Student, RingProgress } from '@/types';
import { calculateAge } from './age';
import { hoursCount, hoursLine, hoursReached, hoursWords, lessonsDone, lessonsLeft, lessonsLine, lessonsWords } from './drivingHours';
import { feeKindLabel, owedTo } from './feeFlagLabels';
import { feeWithOwner } from './lessonFees';
import { formatMoney } from './moneyFormat';
import { isReadyToMarkComplete, isReadyToMarkDeComplete } from './studentActionEligibility';
import { EXTRA_LESSONS, getCloseOutLabel } from './studentStatus';
import { addCalendarDays, daysBetween, format12Hour, parseLocalDate, toDateOnlyString } from './timeFormat';

/** The rule's next step is to finish (§108): the same words as a group, on a card and under a name. */
export const READY = 'Ready to finish';
export const STEP_WORD: Record<StudentNextStep, string> = { mark: 'Mark', call: 'Call', pay: 'Pay', book: 'Book', add: 'Add', finish: 'Finish' };

const small = (words: string) => words[0].toLowerCase() + words.slice(1);
const capital = (words: string) => words[0].toUpperCase() + words.slice(1);

export const studentName = (student: Pick<Student, 'firstName' | 'lastName' | 'fullName'>): string =>
  [student.firstName, student.lastName].filter(Boolean).join(' ') || student.fullName;

/** "$150", and the cents only when there are any. */
export const dollars = (amount: number) => formatMoney(amount).replace(/\.00$/, '');

/** "Dec 24"; with its year when that isn't this year. */
export function dayWords(date: string, today: string): string {
  const thisYear = date.slice(0, 4) === today.slice(0, 4);
  return parseLocalDate(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(!thisYear && { year: 'numeric' }) });
}

/** The day of a lesson to mark: its year only when that day has been since. */
const lessonDay = (date: string, today: string) => dayWords(date, daysBetween(date, today) < 365 ? date : today);

/** On a student's own page, which has room for the time: "Lesson Dec 27, 9:00 AM not marked yet". */
export function markWords({ lessonsToMark = [] }: OverviewStudent, today: string): string {
  const [lesson] = lessonsToMark;
  if (!lesson) return '';
  if (lessonsToMark.length > 1) return `${lessonsToMark.length} lessons not marked yet`;
  return `Lesson ${lesson.date === today ? 'today' : lessonDay(lesson.date, today)}, ${format12Hour(lesson.startTime)} not marked yet`;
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

export function reasonWords(reason: StudentReason, today: string): string {
  const on = (date: string) => (date === today ? 'today' : dayWords(date, today));
  switch (reason.code) {
    case 'not_marked':
      if (reason.count > 1) return `${reason.count} lessons not marked yet`;
      return reason.date === today ? "Today's lesson not marked yet" : `${lessonDay(reason.date, today)} not marked yet`;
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
    case 'lessons_done': return 'All hours done';
    case 'class_done': return 'All class days attended';
    case 'suspended': return 'Program suspended';
    case 'inactive': return 'Program inactive';
  }
}

/** Nothing for a lesson to say: what the student is doing instead. */
function programLine({ activeEnrollment, deEnrollment, extraLessons }: OverviewStudent): string {
  // Nothing is missing: every one was given, and money or a fee is open (§135).
  if (extraLessons) return 'No extra lesson on the calendar';
  if (activeEnrollment) return 'No lesson booked';
  if (deEnrollment?.deDeliveryMode === 'online') return 'Online class';
  if (deEnrollment) return deEnrollment.cohortName ?? 'Not in a class yet';
  return 'No program yet';
}

const owes = (owed: number) => `Owes ${dollars(owed)}`;
const feeDue = (amount: number) => `Fee due ${dollars(amount)}`;
const inCredit = (credit: number) => `${dollars(credit)} credit`;

function money({ balance, hasOutstandingFee, outstandingFeeAmount = 0 }: OverviewStudent): string | null {
  const owed = balance?.owed ?? 0;
  if (owed > 0) return `${owes(owed)}${hasOutstandingFee ? ` + ${dollars(outstandingFeeAmount)} fee` : ''}`;
  if (hasOutstandingFee) return feeDue(outstandingFeeAmount);
  if (balance && balance.credit > 0) return inCredit(balance.credit);
  return balance?.hasMoneyHistory && !balance.unknown ? 'Paid' : null;
}

/** Of somebody who has a lesson to book (§129): "3 lessons left, paid"; "Adult, no lesson booked". */
export function toBookLine(student: OverviewStudent, today: string | null): string {
  const left = lessonsLeft(student.progress);
  // Something is on the calendar, but it is an older lesson that isn't a drive (§121).
  const none = student.nextLesson ? 'no driving lesson booked' : 'no lesson booked';
  const said = left !== null ? `${lessonsWords(left)} left` : isAdult(student, today) ? `Adult, ${none}` : capital(none);
  const paid = money(student);
  return paid ? `${said}, ${small(paid)}` : said;
}

/** The balance on the student's own page (§111), where an unpaid fee has a line of its own: never "Paid" beside one. */
export function balanceWords({ balance, hasOutstandingFee, outstandingFeeAmount = 0 }: OverviewStudent): string {
  if (balance && balance.owed > 0) return owes(balance.owed);
  if (balance && balance.credit > 0) return inCredit(balance.credit);
  if (hasOutstandingFee) return feeDue(outstandingFeeAmount);
  if (!balance || balance.unknown) return 'Balance unknown';
  return balance.hasMoneyHistory ? 'Paid' : 'No payments yet';
}

/**
 * "$50 no-show fee not paid"; with an instructor's among them each fee and whose it is:
 * "$50 no-show fee, owed to Maria Lopez". Nothing without one. The fees themselves may not have loaded.
 */
export function unpaidFeeWords({ hasOutstandingFee, outstandingFeeAmount = 0 }: OverviewStudent, fees: Pick<FeeFlagHistoryEntry, 'reason' | 'amount' | 'status' | 'payee' | 'owedToName'>[] | undefined): string[] {
  if (!hasOutstandingFee) return [];
  if (fees?.some((fee) => fee.payee === 'instructor')) return fees.map((fee) => (fee.payee === 'instructor' ? feeWithOwner(fee) : `${feeWithOwner(fee)}, ${owedTo([null])}`));
  if (fees && fees.length > 1) return [`${fees.length} fees not paid, ${dollars(outstandingFeeAmount)}`];
  return [`${dollars(outstandingFeeAmount)} ${fees?.length === 1 ? `${feeKindLabel(fees[0].reason)} ` : ''}fee not paid`];
}

/** "No-show fee", or "2 fees"; with whose they are when one is an instructor's: "No-show fee, owed to Maria Lopez". */
export function feeKindWords({ outstandingFeeReasons: reasons = [], outstandingFeeOwedTo: owners = [] }: OverviewStudent): string {
  const what = reasons.length > 1 ? `${reasons.length} fees` : reasons[0] ? `${capital(feeKindLabel(reasons[0]))} fee` : 'Unpaid fee';
  return owners.some(Boolean) ? `${what}, ${owedTo(owners)}` : what;
}

export interface Ring {
  /** In the ring: "4/6", or only the number done. */
  text: string;
  /** What it counts, small under it where there is room. */
  unit?: 'hours' | 'done';
  spoken: string;
  /** 0 to 1. */
  filled: number;
  /** All there is to do is done, and the app knows it. */
  done: boolean;
  /** A check mark in place of the text: the program is completed. */
  check?: boolean;
}

export const COMPLETED: Ring = { text: '', spoken: 'Program completed', filled: 1, done: true, check: true };

/** The server sends no count with a completed program: a finished student has a check mark, never "0" (§112). */
function finishedRing({ lifecycleStatus, progress, deEnrollment, extraLessons }: OverviewStudent, program: 'btw' | 'de' | undefined): Ring | null {
  if (lifecycleStatus === 'completed') return COMPLETED;
  if (lifecycleStatus === 'archived' && !progress && deEnrollment?.completed) return COMPLETED;
  if (progress?.track !== 'completed') return null;
  // Dropped later on: what was done is no longer known here, so no count.
  if (lifecycleStatus === 'dropped') return { text: '–', spoken: 'Behind the wheel completed', filled: 0, done: false };
  // Still in driver education: that is what the ring is about now.
  const inClass = deEnrollment && !deEnrollment.completed && !extraLessons;
  return inClass && program !== 'btw' || (extraLessons && program === 'de') ? null : COMPLETED;
}

function ring(student: OverviewStudent, program: 'btw' | 'de' | undefined): Ring {
  const finished = finishedRing(student, program);
  if (finished) return finished;
  const { progress, deEnrollment } = student;
  const lessons = progress?.track !== 'completed' && progress && program !== 'de' && student.reason?.code !== 'class_done';
  if (!lessons && deEnrollment) {
    if (deEnrollment.deDeliveryMode === 'online') {
      const hours = Number(deEnrollment.manualCompletedHours ?? 0);
      return { text: `${hours}h`, spoken: `${hours} ${hours === 1 ? 'hour' : 'hours'} of online class`, filled: deEnrollment.completed ? 1 : 0, done: deEnrollment.completed };
    }
    const days = deEnrollment.classroomAttendance?.attendedCurriculumDays.length ?? 0;
    return { text: `${days}/4`, spoken: `${days} of 4 class days`, filled: days / 4, done: deEnrollment.completed || deEnrollment.classroomAttendance?.isComplete === true };
  }
  if (!progress) return { text: '–', spoken: 'No program', filled: 0, done: false };
  const did = progress.lessonsCompleted ?? 0;
  // What happens to be booked is no goal: the count alone, in an empty ring.
  if (progress.track === 'lessons') return { text: String(did), unit: 'done', spoken: lessonsDone(did), filled: 0, done: false };
  return hoursRing(progress);
}

/** "4/6 hours", for a student whose hours are counted (§122). */
const hoursRing = (progress: RingProgress): Ring =>
  ({ text: hoursCount(progress), unit: 'hours', spoken: hoursLine(progress, 'driving '), filled: progress.percentComplete / 100, done: hoursReached(progress) });

/** For a lesson's panel: the hours, or for an adult the lessons done of those booked. null without a program to count. */
export function lessonPanelRing(progress: RingProgress | null | undefined): Ring | null {
  if (progress?.track === 'hours') return hoursRing(progress);
  const [did, booked] = [progress?.lessonsCompleted ?? 0, progress?.lessonsRequired];
  return booked ? { text: `${did}/${booked}`, unit: 'done', spoken: `${did} of ${booked} lessons done`, filled: did / booked, done: false } : null;
}

/** amber, blue, green, or plain. */
export type Tone = 'attention' | 'accent' | 'done' | 'plain';

export interface CardView {
  name: string;
  ring: Ring;
  /** The list's Progress in words; null: a bar says it. */
  progress: string | null;
  /** Under the name. Where the hours are counted: "2 lessons done, 1 to go"; of who finished and has lessons again: "Extra lessons" (§135). */
  lessons: string | null;
  /** The same with the hours first, for where the ring has no room to name them, or there is none. */
  hoursAndLessons: string | null;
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
  /** Owner or admin: waiving, dropping, deleting, reopening and certificates. */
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
  // Something is on the calendar, but it is an older lesson that isn't a drive (§121).
  else if (reason?.code === 'no_lesson_booked' && next) line = 'No driving lesson booked';
  // The ring says that the hours are done; what the office can do about it stands here.
  else if (reason?.code === 'lessons_done' && viewer.canWrite) line = READY;
  else if (reason && reason.code !== 'owes' && reason.code !== 'fee') line = reasonWords(reason, today);
  else line = next ?? programLine(student);
  // Dropped, completed or archived: that stays true, and the lesson still waits.
  if (reason?.code === 'not_marked' && lifecycleStatus !== 'active') line += `, ${reasonWords(reason, today)}`;

  const tone: Tone = !said ? 'plain' : attention ? 'attention' : said === 'finish' ? 'done' : 'accent';
  const may = said === 'call' || viewer.canWrite;
  const steps: CardView['steps'] = said && may ? [{ step: said, tone }] : [];
  if (maybeDone && may && isAdult(student, today)) steps.unshift({ step: 'finish', tone: 'done' });
  const shown = ring(student, program);
  // Nothing is "to go" for somebody who left.
  const extra = student.extraLessons && lifecycleStatus === 'active' ? EXTRA_LESSONS : null;
  const lessons =
    shown.unit !== 'hours' ? null
    : lifecycleStatus === 'active' ? lessonsLine(student.progress!)
    : lessonsDone(student.progress!.lessonsCompleted ?? 0, student.progress!.hoursElsewhere);
  return {
    name: studentName(student),
    ring: shown,
    lessons: lessons ?? extra,
    hoursAndLessons: extra ?? (lessons && `${hoursLine(student.progress!)}, ${lessons[0].toLowerCase()}${lessons.slice(1)}`),
    progress: extra ?? (!student.progress ? shown.spoken : student.progress.track === 'lessons' ? lessonsDone(student.progress.lessonsCompleted ?? 0) : null),
    line,
    money: viewer.canSeeMoney && !(lifecycleStatus === 'dropped' && student.closeOut) ? money(student) : null,
    steps,
    tone,
    bold: !said || !attention ? null : said === 'call' || said === 'mark' ? 'line' : 'money',
  };
}

/** "Behind the wheel and driver education"; null without a program. */
export function programWords({ activeEnrollment, deEnrollment, extraLessons }: Pick<Student, 'activeEnrollment' | 'deEnrollment' | 'extraLessons'>): string | null {
  if (extraLessons) return deEnrollment && !deEnrollment.completed ? 'Extra lessons and driver education' : EXTRA_LESSONS;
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

/** Of a program that can be marked complete: "All 6 hours done", and which program it is. */
export function completedWords({ progress, deEnrollment }: OverviewStudent, program: 'btw' | 'de'): { title: string; of: string } {
  if (program === 'btw') return { title: progress?.track === 'hours' ? `All ${hoursWords(progress.hoursRequired)} done` : 'Lessons done', of: 'Behind the wheel' };
  const hours = Number(deEnrollment?.manualCompletedHours ?? 0);
  // Online the app doesn't know when they are done, only the hours somebody wrote down.
  const online = hours > 0 ? `Online class, ${hoursWords(hours)}` : 'Online class';
  return { title: deEnrollment?.deDeliveryMode === 'online' ? online : 'All class days attended', of: 'Driver education' };
}

/** Nothing more to press for the rest of the 7 days, unless they missed a lesson since (§108). */
export const mayMarkContacted = ({ contactedOn, noShowAlert }: OverviewStudent): boolean => !contactedOn || Boolean(noShowAlert);

/** Why to call: "No-show Dec 24". An expired permit stays, so it also says what was done: "Permit expired Dec 12. Contacted today." */
export function callWords({ reason, contactedOn, noShowAlert }: OverviewStudent, today: string): string {
  if (!reason) return '';
  const why = reasonWords(reason, today);
  if (reason.code !== 'permit_expired') return why;
  if (noShowAlert) return `${why}. ${reasonWords({ code: 'no_show', date: noShowAlert.date }, today)}.`;
  if (!contactedOn) return why;
  const on = contactedOn === today ? 'today' : contactedOn === addCalendarDays(today, -1) ? 'yesterday' : dayWords(contactedOn, today);
  return `${why}. Contacted ${on}.`;
}

/** After "Mark as contacted": what comes next, as the server worked it out, and nothing when nothing does. */
export function contactedMessage(student: OverviewStudent, answer: Contacted, today: string): string {
  const name = student.firstName || student.fullName;
  const saved = `${name} marked as contacted.`;
  if (answer?.onList) return `${saved} ${name} stays on the list until the permit date is updated.`;
  if (!answer?.back) return saved;
  const back = `${name} is back on the list on ${dayWords(answer.back.date, today)}.`;
  // An expired permit asks for a call whether a lesson is booked or not.
  return answer.back.reason === 'permit_expired' ? `${saved} The permit runs out, so ${back}` : `${saved} If no lesson is booked, ${back}`;
}

/** Whose guardians to show with their numbers. Without a birth date: also. */
export const mayHaveGuardians = (student: Student, today: string): boolean => (calculateAge(student.dateOfBirth, today) ?? 0) < 18;
/** Known to be 18 or older; without a birth date: no. */
const isAdult = (student: Student, today: string | null): boolean => (calculateAge(student.dateOfBirth, today) ?? 0) >= 18;
export const isMinor = (student: Student, today: string): boolean => (calculateAge(student.dateOfBirth, today) ?? 18) < 18;

/** "Sat, Jan 16, 9:00 AM": the day in full, for a page that shows more than this week. */
export function whenWords(lesson: { date: string | Date; startTime: string }, today: string): string {
  const date = toDateOnlyString(lesson.date);
  return `${date === today ? 'Today' : fullDayWords(date, today)}, ${format12Hour(lesson.startTime)}`;
}
/** "Sat, Jan 16"; with its year when that isn't this year. */
export const fullDayWords = (date: string, today: string): string =>
  `${parseLocalDate(date).toLocaleDateString('en-US', { weekday: 'short' })}, ${dayWords(date, today)}`;

/** "16 years old". null: without a birth date nobody knows. */
export const ageWords = (student: Pick<Student, 'dateOfBirth'>, today: string): string | null => {
  const age = calculateAge(student.dateOfBirth, today);
  return age === null ? null : `${age} ${age === 1 ? 'year' : 'years'} old`;
};
export const NO_BIRTH_DATE = 'Birth date missing';

/** The one label under the name; the tone is a <StatusLabel>'s. */
export interface NameLabel {
  words: string;
  tone: 'success' | 'warning' | 'accent' | 'neutral';
}

/** The server's own order (quietReason in studentNextStep.ts). */
function pausedProgram({ activeEnrollment, deEnrollment }: OverviewStudent): 'suspended' | 'inactive' | null {
  const of = (program: { status: string; completed: boolean } | null | undefined) =>
    program && !program.completed && (program.status === 'suspended' || program.status === 'inactive') ? program.status : null;
  const runs = activeEnrollment?.status === 'active' && !activeEnrollment.completed;
  return of(activeEnrollment) ?? (runs ? null : of(deEnrollment));
}

/**
 * How the student stands, in at most one label (§111): the first that fits. What the
 * rule says comes from the server; the hours are its count. null: an adult whose
 * lessons are not counted, or required hours that are not set.
 */
export function nameLabel(student: OverviewStudent, viewer: Viewer, today: string): NameLabel | null {
  const { lifecycleStatus, closeOut, reason, nextStep, progress, activeEnrollment, deEnrollment } = student;
  if (lifecycleStatus === 'archived') return { words: 'Archived', tone: 'neutral' };
  if (lifecycleStatus === 'dropped') return { words: closeOut ? `Dropped ${dayWords(closeOut.closedOnDate, today)}` : 'Dropped', tone: 'warning' };
  if (lifecycleStatus === 'completed') return { words: deEnrollment?.awaitingCertificate ? 'Completed, awaiting certificate' : 'Completed', tone: 'success' };
  // They finished: nothing is to go, to book or to finish behind the wheel (§135).
  if (student.extraLessons) return { words: EXTRA_LESSONS, tone: 'accent' };
  if (reason?.code === 'suspended' || reason?.code === 'inactive') return { words: reasonWords(reason, today), tone: 'warning' };
  // A lesson to mark comes before that reason, and takes its place in the answer.
  const paused = nextStep === 'mark' && pausedProgram(student);
  if (paused) return { words: reasonWords({ code: paused }, today), tone: 'warning' };
  if (nextStep === 'finish' && viewer.canWrite) return { words: READY, tone: 'success' };
  if (progress?.track === 'hours') {
    if (hoursReached(progress)) return { words: 'All hours done', tone: 'neutral' };
    if (progress.lessonsToDo) return { words: `${lessonsWords(progress.lessonsToDo)} to go`, tone: 'accent' };
  }
  if (deEnrollment && !deEnrollment.completed) return { words: 'Driver education', tone: 'neutral' };
  return activeEnrollment ? null : { words: 'No program yet', tone: 'neutral' };
}

/** All of it in one sentence, for a screen reader: "16 years old, 6 of 6 driving hours, 3 lessons done, ready to finish." */
export function nameSpoken(student: OverviewStudent, view: CardView, label: NameLabel | null, today: string): string {
  // "Program completed" and "No program" are what the label says.
  const counted = view.ring.check || (!student.progress && !student.deEnrollment) ? null : view.ring.spoken;
  const lessons = view.ring.unit === 'hours' && lessonsDone(student.progress?.lessonsCompleted ?? 0, student.progress?.hoursElsewhere);
  const [first, ...rest] = [ageWords(student, today) ?? NO_BIRTH_DATE, counted, lessons, label?.words].filter((w): w is string => Boolean(w));
  return `${[first, ...rest.map(small)].join(', ')}.`;
}

/**
 * How many lessons were done, on the student's own page, where the lessons are:
 * "3 lessons done", "2 lessons done, 1 to go", "No lessons yet, required hours not set".
 * null: no lessons are counted now, or an adult has none yet, which the card says itself.
 */
export const lessonsCounted = (student: OverviewStudent, view: CardView): string | null =>
  (student.extraLessons ? null : view.lessons) ?? (student.progress?.track === 'lessons' && student.progress.lessonsCompleted ? lessonsDone(student.progress.lessonsCompleted) : null);

/** The number of the next lesson to book, and the hours that aren't booked yet; null when there are none, or none are counted. */
export function lessonToBook({ progress, activeEnrollment, lifecycleStatus, scheduledDrivingLessons }: OverviewStudent): { number: number; hours: number } | null {
  if (lifecycleStatus !== 'active' || !activeEnrollment || progress?.track !== 'hours' || !progress.hoursToBook) return null;
  return { number: (progress.lessonsCompleted ?? 0) + scheduledDrivingLessons + 1, hours: progress.hoursToBook };
}

/** What else is missing or open, that the line doesn't say already. For the list, which has room for it. */
export function otherFlags(student: OverviewStudent, view: CardView): string[] {
  return [
    student.needsGuardian && 'Guardian missing',
    !student.dateOfBirth && 'Birth date missing',
    student.deEnrollment?.awaitingCertificate && student.lifecycleStatus === 'active' && 'Awaiting certificate',
    student.noShowAlert && !view.line.startsWith('No-show') && 'No-show follow-up',
  ].filter((flag): flag is string => Boolean(flag) && flag !== view.line);
}
