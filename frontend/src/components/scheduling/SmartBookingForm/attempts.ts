import { lessonsApi, paymentsApi } from '@/api';
import type { LessonPaymentInput, PaymentMethod } from '@/types';
import { toDateOnlyString } from '@/utils/timeFormat';

/** A booking that was sent, and how to find out whether it was saved when no answer came back (docs/ARCHITECTURE.md §127). */
export interface Attempt {
  studentId: string;
  date: string;
  /** "10:00" */
  start: string;
  instructorId: string;
  payment: LessonPaymentInput | null;
  /** The student's payments just before it was sent: an older one just like it is not this one. */
  paymentsBefore: string[];
  /** What "Lesson booked" says about it. */
  rows: { name: string; value: string }[];
}
export interface Saved {
  attempt: Attempt;
  lessonId: string;
  payment: { id: string; amount: number; paymentMethod: PaymentMethod } | null;
  /** Only when the server said it with the lesson. */
  balance: { owed: number; credit: number } | null;
}

/** So that somebody can look again instead of waiting for ever. */
const soon = <T>(request: Promise<T>): Promise<T> =>
  new Promise((done, failed) => {
    const timer = setTimeout(() => failed(new Error('No answer in time')), 20_000);
    request.then(done, failed).finally(() => clearTimeout(timer));
  });

const lessonsOf = async (studentId: string) => (await soon(lessonsApi.getByStudent(studentId))).data ?? [];
export const paymentsOf = async (studentId: string) => (await soon(paymentsApi.getByStudent(studentId))).data ?? [];

/**
 * Looks for the newest of these that was saved after all, all of one student;
 * null when none was. The lessons first: a lesson and its payment are saved at
 * one moment, so a lesson that is there has its payment there too.
 */
export async function findSaved(attempts: Attempt[], second = false): Promise<Saved | null> {
  const newestFirst = [...attempts].reverse();
  const [{ studentId }] = newestFirst;
  const lessons = await lessonsOf(studentId);
  const payments = newestFirst.some((a) => a.payment) ? await paymentsOf(studentId) : [];
  const paymentOf = ({ payment, paymentsBefore }: Attempt) =>
    payment && payments.find((p) => !paymentsBefore.includes(p.id) && p.status === 'confirmed' && Number(p.amount) === payment.amount && p.paymentMethod === payment.paymentMethod);
  for (const attempt of newestFirst) {
    const lesson = lessons.find((l) =>
      l.status !== 'cancelled' && l.instructorId === attempt.instructorId && toDateOnlyString(l.date) === attempt.date && l.startTime.slice(0, 5) === attempt.start);
    if (!lesson) continue;
    const paid = paymentOf(attempt);
    return { attempt, lessonId: lesson.id, payment: paid ? { id: paid.id, amount: Number(paid.amount), paymentMethod: paid.paymentMethod } : null, balance: null };
  }
  // Saved between the two answers.
  if (!second && newestFirst.some(paymentOf)) return findSaved(attempts, true);
  return null;
}
