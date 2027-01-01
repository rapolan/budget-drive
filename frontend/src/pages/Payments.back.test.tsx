import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FollowHistory } from '@/test/FollowHistory';
import { paymentsServer, TENANT_NOW } from '@/test/paymentsServer';
import { PaymentPage } from './Payment';
import { PaymentsPage } from './Payments';

// To one payment and back (docs/ARCHITECTURE.md §111, §136), with the real router.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ tenantNow: TENANT_NOW, settings: {} }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (path: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <FollowHistory />
        <main>
          <Routes>
            <Route path="/payments" element={<PaymentsPage />} />
            <Route path="/payments/:id" element={<PaymentPage />} />
          </Routes>
        </main>
      </MemoryRouter>
    </QueryClientProvider>
  );

it('a payment and Back: still the same search and period', async () => {
  paymentsServer();
  open('/payments');
  fireEvent.change(await screen.findByPlaceholderText('Name or receipt'), { target: { value: 'kim' } });
  fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'all' } });
  fireEvent.click((await screen.findAllByRole('link', { name: /Ava Kim/ }))[0]);
  await screen.findByRole('heading', { name: 'Payment' });
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await screen.findByRole('heading', { name: 'Payments' });
  expect(screen.getByPlaceholderText('Name or receipt')).toHaveValue('kim');
  expect(screen.getByLabelText('Period')).toHaveValue('all');
});

it('opened by its address, Back goes to the Payments page', async () => {
  paymentsServer();
  open('/payments/p-1');
  fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Payments' })).toBeInTheDocument());
});
