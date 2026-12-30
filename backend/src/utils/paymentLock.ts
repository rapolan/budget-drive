/**
 * The lock on a confirmed payment (migration 019, docs/ARCHITECTURE.md §73).
 * The database is the one that refuses; this is how the app says it.
 */

/** The error code payments_guard() raises. */
const PAYMENT_LOCKED_SQLSTATE = 'BD001';

export const PAYMENT_LOCKED_MESSAGE =
  "A confirmed or refunded payment can't be changed or deleted. Use Refund, Void or Correct instead: they keep the original.";

/** The same two as in the migration. 'refunded' is only on payments from before migration 007. */
export const isLockedPayment = (status: unknown): boolean => status === 'confirmed' || status === 'refunded';

export const isPaymentLockError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === PAYMENT_LOCKED_SQLSTATE;
