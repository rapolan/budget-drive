import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CreditsToRefundList } from './CreditsToRefundList';
import { paymentsApi } from '@/api';
import type { CreditToRefundRow } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    paymentsApi: { ...actual.paymentsApi, getCreditsToRefund: vi.fn() },
  };
});

afterEach(cleanup);

const dropped: CreditToRefundRow = {
  studentId: 's-dropped',
  studentName: 'Prepaid Dropped',
  lifecycleStatus: 'dropped',
  credit: 200,
  enrollments: [],
};
const completed: CreditToRefundRow = {
  studentId: 's-completed',
  studentName: 'Overpaid Finisher',
  lifecycleStatus: 'completed',
  credit: 35.5,
  enrollments: [],
};

function renderList(canRefund: boolean) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenStudent = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <CreditsToRefundList onOpenStudent={onOpenStudent} canRefund={canRefund} />
    </QueryClientProvider>
  );
  return { onOpenStudent };
}

async function openMenu(name: string) {
  const { default: userEvent } = await import('@testing-library/user-event');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: `More actions for ${name}` }));
  const menu = await screen.findByRole('menu');
  return { user, menu, items: within(menu).getAllByRole('menuitem').map((i) => i.textContent) };
}

describe('CreditsToRefundList (docs/ARCHITECTURE.md section 67)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (paymentsApi.getCreditsToRefund as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [dropped, completed] });
  });

  it('lists every student the school holds credit for, with status and amount', async () => {
    renderList(true);
    expect(await screen.findByRole('heading', { name: 'Credits to refund' })).toBeInTheDocument();
    expect(paymentsApi.getCreditsToRefund).toHaveBeenCalledWith();
    expect(screen.getByText('Prepaid Dropped')).toBeInTheDocument();
    expect(screen.getByText('Dropped - you owe them $200.00 credit')).toBeInTheDocument();
    expect(screen.getByText('Completed - you owe them $35.50 credit')).toBeInTheDocument();
  });

  it('is hidden when no credit is held', async () => {
    (paymentsApi.getCreditsToRefund as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    renderList(true);
    await waitFor(() => expect(paymentsApi.getCreditsToRefund).toHaveBeenCalled());
    expect(screen.queryByText('Credits to refund')).not.toBeInTheDocument();
  });

  it('owner/admin menu: Refund credit and Open student', async () => {
    renderList(true);
    const { items } = await openMenu('Prepaid Dropped');
    expect(items).toEqual(['Refund credit', 'Open student']);
  });

  it('staff menu: Open student only', async () => {
    renderList(false);
    const { items } = await openMenu('Prepaid Dropped');
    expect(items).toEqual(['Open student']);
  });

  it('Open student hands over the student id', async () => {
    const { onOpenStudent } = renderList(false);
    const { user, menu } = await openMenu('Overpaid Finisher');
    await user.click(within(menu).getByRole('menuitem', { name: 'Open student' }));
    expect(onOpenStudent).toHaveBeenCalledWith('s-completed');
  });

  it('Refund credit opens the refund dialog for that student', async () => {
    renderList(true);
    const { user, menu } = await openMenu('Prepaid Dropped');
    (paymentsApi.getCreditsToRefund as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));
    await user.click(within(menu).getByRole('menuitem', { name: 'Refund credit' }));
    expect(await screen.findByRole('heading', { name: 'Refund credit - Prepaid Dropped' })).toBeInTheDocument();
    expect(paymentsApi.getCreditsToRefund).toHaveBeenCalledWith('s-dropped');
  });
});
