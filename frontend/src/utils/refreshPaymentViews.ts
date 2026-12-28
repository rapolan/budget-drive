import type { QueryClient } from '@tanstack/react-query';

const SHOWS_MONEY = ['students', 'payments', 'who-owes-you', 'payment-status', 'payment-quick-amounts', 'payment-duplicate-check'];

/** After a payment was saved, wherever it was taken: everything that shows a balance or a payment is loaded again. */
export const refreshPaymentViews = (queryClient: QueryClient) => {
  for (const key of SHOWS_MONEY) queryClient.invalidateQueries({ queryKey: [key] });
};
