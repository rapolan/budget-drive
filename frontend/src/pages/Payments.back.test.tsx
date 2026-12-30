import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { paymentsApi, studentsApi } from '@/api';
import { FollowHistory } from '@/test/FollowHistory';
import { PaymentsPage } from './Payments';

// To a student's own page and back (docs/ARCHITECTURE.md §111), with the real router.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    tenantNow: {
      timezone: 'America/Los_Angeles', today: '2026-08-17', tomorrow: '2026-08-18', currentTime: '12:00',
      weekStart: '2026-08-16', weekEnd: '2026-08-22', monthBoundaries: { start: '2026-08-01', end: '2026-08-31' },
    },
    settings: { enableBlockchainPayments: false },
  }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const Student = () => {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>{`Back from ${useParams().id}`}</button>;
};

it('the student from the payment history, and Back: still the same search', async () => {
  const people = [{ id: 's-1', fullName: 'Nora Hayes' }, { id: 's-2', fullName: 'Eli Foster' }].map((s) => ({
    ...s, email: `${s.id}@example.com`, paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 },
  }));
  vi.spyOn(studentsApi, 'getAll').mockResolvedValue({ success: true, data: people } as never);
  for (const call of ['getAll', 'getByStudent', 'getWhoOwesYou'] as const) vi.spyOn(paymentsApi, call).mockResolvedValue({ success: true, data: [] } as never);
  vi.spyOn(paymentsApi, 'getPeriodSummary').mockResolvedValue({
    success: true,
    data: { start: '2026-08-01', end: '2026-08-31', collected: { amount: 0, count: 0 }, refunded: { amount: 0, count: 0 }, net: 0, outstanding: 0, paidNotYetScheduled: 0, collectedByMethod: [] },
  } as never);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/payments']}>
        {/* As the app has: the history has a place for the window (§133). */}
        <FollowHistory />
        <main>
          <Routes>
            <Route path="/payments" element={<PaymentsPage />} />
            <Route path="/students/:id" element={<Student />} />
          </Routes>
        </main>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const box = () => screen.findByPlaceholderText(/search/i);
  fireEvent.change(await box(), { target: { value: 'Nora' } });
  const table = (await screen.findAllByRole('table')).find((t) => within(t).queryByText('Nora Hayes'))!;
  expect(within(table).queryByText('Eli Foster')).toBeNull();
  fireEvent.click(within(table).getByText('Nora Hayes'));
  fireEvent.click(await screen.findByRole('button', { name: /view student record/i }));
  fireEvent.click(await screen.findByRole('button', { name: 'Back from s-1' }));
  expect(await box()).toHaveValue('Nora');
  expect(screen.queryByText('Eli Foster')).toBeNull();
});
