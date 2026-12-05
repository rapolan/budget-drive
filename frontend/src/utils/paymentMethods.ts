// Payment method labels and the refund-method choices (migration 011:
// payment_adjustments.refund_method takes the same values as
// payments.payment_method).

const LABELS: Record<string, string> = {
  cash: 'Cash',
  credit: 'Card',
  debit: 'Card (debit)',
  stripe_card: 'Card (Stripe)',
  check: 'Check',
  paypal: 'PayPal',
  venmo: 'Venmo',
  zelle: 'Zelle',
  bsv: 'BSV',
  mnee: 'MNEE',
};

export function getPaymentMethodLabel(method: string | null | undefined): string {
  if (!method) return 'Method not recorded';
  return LABELS[method] ?? method;
}

// The everyday methods a school hands money back by (the Record Payment
// chips). The original payment's own method is always offered too.
const EVERYDAY_METHODS = ['cash', 'check', 'credit', 'zelle', 'venmo', 'paypal'];

export function refundMethodOptions(originalMethod?: string | null): { value: string; label: string }[] {
  const values =
    originalMethod && !EVERYDAY_METHODS.includes(originalMethod) && LABELS[originalMethod]
      ? [originalMethod, ...EVERYDAY_METHODS]
      : EVERYDAY_METHODS;
  return values.map((value) => ({ value, label: getPaymentMethodLabel(value) }));
}

/** A refund defaults to going back the way the money came in. */
export function defaultRefundMethod(originalMethod?: string | null): string {
  return originalMethod && LABELS[originalMethod] ? originalMethod : 'cash';
}
