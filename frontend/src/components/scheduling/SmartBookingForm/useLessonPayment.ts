import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { enrollmentsApi, paymentsApi } from '@/api';
import { useDebounce } from '@/hooks/useDebounce';
import type { LessonPaymentInput, PaymentMethod } from '@/types';

/** What somebody chose. The numbers themselves are the server's (docs/ARCHITECTURE.md §127). */
const NOTHING = { amount: 'lesson' as 'lesson' | 'all' | 'other', typed: 0, method: null as PaymentMethod | null, checkNumber: '', despiteArrangement: false };

interface For {
  studentId: string;
  /** Without a program there is nothing to pay on, and the server refuses the booking. */
  enrollmentId: string | undefined;
  /** The lesson's price before any discount. */
  cost: number;
  duration: number;
  instructorId: string;
  enabled: boolean;
}

/** The payment part of "Check and book": what is owed, what was chosen, and what would be sent. */
export function useLessonPayment({ studentId, enrollmentId, cost, duration, instructorId, enabled }: For) {
  const [chosen, setChosen] = useState(NOTHING);
  const [asked, setAsked] = useState(false);
  // Every lesson asks for its own numbers: the last one's must not be shown for the next.
  const [round, setRound] = useState(0);
  const query = useQuery({
    queryKey: ['payment-status', enrollmentId, cost, duration, instructorId, round],
    queryFn: () => enrollmentsApi.getPaymentStatus(enrollmentId!, cost),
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
  const choice = chosen.amount === 'all' && allOwed === null ? 'lesson' : chosen.amount;
  const amount = stage !== 'open' || !numbers ? 0 : choice === 'other' ? chosen.typed : choice === 'all' ? numbers.owedAfter : numbers.dueForLesson;
  const missing = stage !== 'open' ? null : !chosen.method ? 'method' as const : amount <= 0 ? 'amount' as const : null;
  const payment: LessonPaymentInput | null =
    stage === 'open' && chosen.method && amount > 0
      ? { amount, paymentMethod: chosen.method, referenceNumber: (chosen.method === 'check' && chosen.checkNumber.trim()) || null }
      : null;

  // The same question Record Payment asks. It only warns.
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
    stage, numbers, allOwed, chosen: { ...chosen, amount: choice }, amount, missing, payment, alreadyRecorded, choose,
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
