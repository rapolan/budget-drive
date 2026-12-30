/**
 * Every payment method the database accepts - the same list as
 * payments_payment_method_check (001_baseline.sql) and
 * payment_adjustments_refund_method_check (011_refund_method.sql). A
 * refund's method (how the money went back) uses this same list.
 */
export const PAYMENT_METHODS = [
  'bsv',
  'mnee',
  'stripe_card',
  'paypal',
  'cash',
  'check',
  'debit',
  'credit',
  'venmo',
  'zelle',
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && (PAYMENT_METHODS as readonly string[]).includes(value);
}

/** What a payment can be for. The column takes any text; the payment routes and the logbook only these. */
export const PAYMENT_TYPES: readonly string[] = ['lesson_payment', 'package', 'registration_fee', 'late_fee', 'refund', 'cancellation_fee'];
