import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { enrollmentsApi, paymentsApi } from '@/api';
import { useDebounce } from '@/hooks/useDebounce';
import type { LessonPaymentInput, PaymentMethod } from '@/types';

/** What somebody chose. The numbers themselves are the server's (docs/ARCHITECTURE.md §127). */
const NOTHING = { amount: 'lesson' as 'lesson' | 'first' | 'all' | 'other', typed: 0, method: null as PaymentMethod | null, checkNumber: '', despiteArrangement: false };

interface For {
  studentId: string;
  /** Without a program there is nothing to pay on, and the server refuses the booking. */
  enrollmentId: string | undefined;
  /** Of one lesson, before any discount. */
  cost: number;
  /** How many lessons are booked at once (§128). */
  count: number;
  duration: number;
  instructorId: string;
  enabled: boolean;
}

/** The payment part of "Check and book": what is owed, what was chosen, and what would be sent. */
export function useLessonPayment({ studentId, enrollmentId, cost, count, duration, instructorId, enabled }: For) {
  const [chosen, setChosen] = useState(NOTHING);
  const [asked, setAsked] = useState(false);
  // Every lesson asks for its own numbers: the last one's must not be shown for the next.
  const [round, setRound] = useState(0);
  const query = useQuery({
    queryKey: ['payment-status', enrollmentId, cost, count, duration, instructorId, round],
    queryFn: () => enrollmentsApi.getPaymentStatus(enrollmentId!, cost, count > 1 ? count : undefined),
    enabled: enabled && Boolean(enrollmentId),
    gcTime: 0,
  });
  const numbers = query.isError ? undefined : query.data?.data;

  const stage =
    !enrollmentId ? 'none' as const
    : query.isError ? 'failed' as const
    : !numbers ? 'loading' as const
    : numbers.hasPaymentArrangement && !chosen.despiteArrangement ? 'arranged' as const
    : numbers.dueForLesson <= 0 ? 'nothing-due' as const
    : 'open' as const;

  const allOwed = numbers && numbers.owedAfter > numbers.dueForLesson ? numbers.owedAfter : null;
  const dueForFirst = (count > 1 && numbers?.dueForFirst) || 0;
  const first = numbers && dueForFirst > 0 && dueForFirst !== numbers.dueForLesson ? dueForFirst : null;
  const choice = (chosen.amount === 'all' && allOwed === null) || (chosen.amount === 'first' && first === null) ? 'lesson' : chosen.amount;
  const amount =
    stage !== 'open' || !numbers ? 0 : choice === 'other' ? chosen.typed : choice === 'all' ? numbers.owedAfter : choice === 'first' ? dueForFirst : numbers.dueForLesson;
  const missing = stage !== 'open' ? null : !chosen.method ? 'method' as const : amount <= 0 ? 'amount' as const : null;
  const payment: LessonPaymentInput | null =
    stage === 'open' && chosen.method && amount > 0
      ? { amount, paymentMethod: chosen.method, referenceNumber: (chosen.method === 'check' && chosen.checkNumber.trim()) || null }
      : null;

  // The same question Take a payment asks. It only warns.
  const settled = useDebounce(amount, 300);
  const duplicate = useQuery({
    queryKey: ['payment-duplicate-check', studentId, settled, chosen.method],
    queryFn: () => paymentsApi.checkDuplicate(studentId, settled, chosen.method!),
    enabled: enabled && stage === 'open' && settled > 0 && settled === amount && chosen.method !== null,
  });
  const alreadyRecorded = payment && settled === amount && duplicate.data?.data?.isDuplicate ? amount : null;

  const choose = (more: Partial<typeof NOTHING>) => {
    setChosen((now) => ({ ...now, ...more }));
    setAsked(false);
  };
  return {
    stage, numbers, count, first, allOwed, chosen: { ...chosen, amount: choice }, amount, missing, payment, alreadyRecorded, choose,
    /** Somebody pressed the button before it could be sent. */
    asked, ask: () => setAsked(true),
    again: () => void query.refetch(),
    loadingAgain: query.isFetching,
    touched: chosen.amount !== 'lesson' || chosen.typed !== 0 || chosen.method !== null || chosen.checkNumber.trim() !== '',
    /** For another lesson, or another student. */
    clear: () => {
      setChosen(NOTHING);
      setAsked(false);
      setRound((n) => n + 1);
    },
  };
}
export type LessonPaymentState = ReturnType<typeof useLessonPayment>;
