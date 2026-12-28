import { lessonsApi, paymentsApi } from '@/api';
import type { LessonPaymentInput, PaymentMethod } from '@/types';
import { toDateOnlyString } from '@/utils/timeFormat';

/** One of the lessons that were sent, and what is said about it afterwards. */
export interface SentLesson {
  date: string;
  /** "10:00" */
  start: string;
  instructorId: string;
  /** "Tue, Dec 29, 10:00 AM" */
  when: string;
  instructor: string;
  /** "Home", "342 Test Ave, National City" */
  pickup: string;
  /** For the row of one of several: "home", "Bayview High". */
  place: string;
}
/**
 * A booking that was sent, and how to find out whether it was saved when no
 * answer came back (docs/ARCHITECTURE.md §127); of one lesson, or of several (§128).
 */
export interface Attempt {
  studentId: string;
  /** By date and time. */
  lessons: SentLesson[];
  payment: LessonPaymentInput | null;
  /** The student's payments just before it was sent: an older one just like it is not this one. */
  paymentsBefore: string[];
  /** The same for lessons; only looked up for several. */
  lessonsBefore: string[];
}
export interface LeftOut {
  lesson: SentLesson;
  /** null: it was looked up, and nobody knows why it isn't there. */
  conflictType: string | null;
}
export interface Saved {
  attempt: Attempt;
  /** The first one that was saved. */
  lessonId: string;
  booked: SentLesson[];
  leftOut: LeftOut[];
  payment: { id: string; amount: number; paymentMethod: PaymentMethod } | null;
  /** Only when the server said it with the lesson. */
  balance: { owed: number; credit: number } | null;
  /** What stays as credit because of the ones that were left out, as the server says it. */
  keptAsCredit: number;
}

/** So that somebody can look again instead of waiting for ever. */
const soon = <T>(request: Promise<T>): Promise<T> =>
  new Promise((done, failed) => {
    const timer = setTimeout(() => failed(new Error('No answer in time')), 20_000);
    request.then(done, failed).finally(() => clearTimeout(timer));
  });

export const lessonsOf = async (studentId: string) => (await soon(lessonsApi.getByStudent(studentId))).data ?? [];
export const paymentsOf = async (studentId: string) => (await soon(paymentsApi.getByStudent(studentId))).data ?? [];

/**
 * Looks for the newest of these that was saved after all, all of one student;
 * null when none was. The lessons first: the lessons and their payment are saved
 * at one moment, so when one of them is there, all that were saved are, and so is
 * the payment.
 */
export async function findSaved(attempts: Attempt[], second = false): Promise<Saved | null> {
  const newestFirst = [...attempts].reverse();
  const [{ studentId }] = newestFirst;
  const lessons = await lessonsOf(studentId);
  const payments = newestFirst.some((a) => a.payment) ? await paymentsOf(studentId) : [];
  const paymentOf = ({ payment, paymentsBefore }: Attempt) =>
    payment && payments.find((p) => !paymentsBefore.includes(p.id) && p.status === 'confirmed' && Number(p.amount) === payment.amount && p.paymentMethod === payment.paymentMethod);
  for (const attempt of newestFirst) {
    const there = (sent: SentLesson) => lessons.find((l) =>
      !attempt.lessonsBefore.includes(l.id) && l.status !== 'cancelled' && l.instructorId === sent.instructorId && toDateOnlyString(l.date) === sent.date && l.startTime.slice(0, 5) === sent.start);
    const booked = attempt.lessons.filter(there);
    if (booked.length === 0) continue;
    const paid = paymentOf(attempt);
    return {
      attempt, lessonId: there(booked[0])!.id, booked,
      leftOut: attempt.lessons.filter((l) => !booked.includes(l)).map((lesson) => ({ lesson, conflictType: null })),
      payment: paid ? { id: paid.id, amount: Number(paid.amount), paymentMethod: paid.paymentMethod } : null,
      balance: null, keptAsCredit: 0,
    };
  }
  // Saved between the two answers.
  if (!second && newestFirst.some(paymentOf)) return findSaved(attempts, true);
  return null;
}
