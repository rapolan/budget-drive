import type { QueryClient } from '@tanstack/react-query';

// What shows a student's fees or balance: the student page and record, the list and Home,
// Payments, the numbers in a payment form, the instructor's own fees and students, what they collect for a colleague, the archive
// and the requests to waive (docs/ARCHITECTURE.md §72).
const SHOWS_FEES = [
  'fee-flags', 'instructor-fee-flags', 'fees-to-collect', 'instructor-students', 'students', 'student', 'payments', 'who-owes-you', 'payment-status',
  'payment-quick-amounts', 'payment-duplicate-check', 'close-out-preview', 'approvals', 'archive',
];

/**
 * After a fee was waived, marked paid or put back, wherever that was: everything
 * that shows one is loaded again. The one list, so that no place forgets a screen.
 */
export const refreshFeeViews = (queryClient: QueryClient) => {
  for (const key of SHOWS_FEES) void queryClient.invalidateQueries({ queryKey: [key] });
};
