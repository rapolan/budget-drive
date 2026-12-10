import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BalanceBox } from './BalanceBox';
import { balanceHeadline } from '@/utils/balanceText';
import { paymentsApi } from '@/api';
import type { Student, StudentBalance } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    paymentsApi: { ...actual.paymentsApi, getCreditsToRefund: vi.fn() },
  };
});

afterEach(cleanup);

const balance = (b: Partial<StudentBalance> = {}): StudentBalance => ({
  owed: 0,
  credit: 0,
  unknown: false,
  hasMoneyHistory: true,
  ...b,
});

function student(overrides: Partial<Student> = {}): Student {
  return {
    id: 'student-1',
    fullName: 'Dana Driver',
    archivedAt: null,
    writeOffAvailable: false,
    balance: balance(),
    ...overrides,
  } as unknown as Student;
}

function renderBox(s: Student, canSeeMoney: boolean, canManageMoney: boolean, canRequestMoney = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <BalanceBox student={s} canSeeMoney={canSeeMoney} canManageMoney={canManageMoney} canRequestMoney={canRequestMoney} />
    </QueryClientProvider>
  );
}

const buttonNames = () =>
  screen
    .queryAllByRole('button')
    .map((b) => b.textContent?.trim());

// Role -> what the Students page passes (Students.tsx canSeeMoney /
// canManageStudents): owner/admin see and manage, staff only sees.
const ROLES = {
  owner: { see: true, manage: true },
  admin: { see: true, manage: true },
  staff: { see: true, manage: false },
  instructor: { see: false, manage: false },
  viewer: { see: false, manage: false },
} as const;

describe('balanceHeadline (docs/ARCHITECTURE.md section 67)', () => {
  it('credit reads "Paid ahead" for an active student, "You owe them ... credit" once they leave', () => {
    expect(balanceHeadline(balance({ credit: 75 }), 'active')).toEqual({ text: 'Paid ahead $75.00', tone: 'paidAhead' });
    for (const status of ['dropped', 'completed', 'archived'] as const) {
      expect(balanceHeadline(balance({ credit: 200 }), status)).toEqual({ text: 'You owe them $200.00 credit', tone: 'credit' });
    }
    // Owing always wins, whatever the status.
    expect(balanceHeadline(balance({ owed: 20 }), 'active').text).toBe('Owes you $20.00');
  });

  it('owes / credit / unknown / settled', () => {
    expect(balanceHeadline(balance({ owed: 150 })).text).toBe('Owes you $150.00');
    expect(balanceHeadline(balance({ credit: 200 })).text).toBe('You owe them $200.00 credit');
    expect(balanceHeadline(balance({ unknown: true })).text).toBe('Balance unknown: check the enrollment cost');
    expect(balanceHeadline(balance()).text).toBe('Balance settled');
  });
});

describe('BalanceBox - states and roles (docs/ARCHITECTURE.md section 67)', () => {
  it('renders nothing for a student with no money history', () => {
    renderBox(student({ balance: balance({ hasMoneyHistory: false }) }), true, true);
    expect(screen.queryByRole('region', { name: 'Balance' })).not.toBeInTheDocument();
  });

  it.each(['instructor', 'viewer'] as const)('%s: never sees the Balance box', (role) => {
    renderBox(student({ balance: balance({ credit: 200 }) }), ROLES[role].see, ROLES[role].manage);
    expect(screen.queryByRole('region', { name: 'Balance' })).not.toBeInTheDocument();
  });

  it('active student with credit: "Paid ahead $75.00", Refund credit still offered to owner/admin', () => {
    renderBox(student({ lifecycleStatus: 'active', balance: balance({ credit: 75 }) }), true, true);
    expect(screen.getByText('Paid ahead $75.00')).toBeInTheDocument();
    expect(screen.queryByText(/You owe them/)).not.toBeInTheDocument();
    expect(buttonNames()).toEqual(['Record payment', 'Refund credit', 'History']);
  });

  it.each(['owner', 'admin'] as const)('%s: credit held -> Record payment, Refund credit, History', (role) => {
    renderBox(student({ balance: balance({ credit: 200 }) }), ROLES[role].see, ROLES[role].manage);
    expect(screen.getByText('You owe them $200.00 credit')).toBeInTheDocument();
    expect(buttonNames()).toEqual(['Record payment', 'Refund credit', 'History']);
  });

  it.each(['owner', 'admin'] as const)('%s: dropped/completed and owing -> Write off offered', (role) => {
    renderBox(student({ writeOffAvailable: true, balance: balance({ owed: 150 }) }), ROLES[role].see, ROLES[role].manage);
    expect(screen.getByText('Owes you $150.00')).toBeInTheDocument();
    expect(buttonNames()).toEqual(['Record payment', 'Write off', 'History']);
  });

  it('active and owing (server says no write-off) -> no Write off', () => {
    renderBox(student({ writeOffAvailable: false, balance: balance({ owed: 150 }) }), true, true);
    expect(buttonNames()).toEqual(['Record payment', 'History']);
  });

  it('staff: Record payment and History only, even with credit or a write-off available', () => {
    renderBox(student({ balance: balance({ credit: 200 }) }), ROLES.staff.see, ROLES.staff.manage);
    expect(buttonNames()).toEqual(['Record payment', 'History']);
    cleanup();
    renderBox(student({ writeOffAvailable: true, balance: balance({ owed: 150 }) }), ROLES.staff.see, ROLES.staff.manage);
    expect(buttonNames()).toEqual(['Record payment', 'History']);
  });

  // §73: what StudentModal passes staff (canSeeMoney && !canCloseOut).
  it('staff with requests on: Request credit refund / Request write-off, opening the dialog in request mode', async () => {
    (paymentsApi.getCreditsToRefund as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));
    renderBox(student({ balance: balance({ credit: 200 }) }), true, false, true);
    expect(buttonNames()).toEqual(['Record payment', 'Request credit refund', 'History']);
    fireEvent.click(screen.getByRole('button', { name: 'Request credit refund' }));
    expect(await screen.findByRole('heading', { name: 'Request a credit refund - Dana Driver' })).toBeInTheDocument();
    expect(screen.getByText(/approves this before anything changes/i)).toBeInTheDocument();
    cleanup();
    renderBox(student({ writeOffAvailable: true, balance: balance({ owed: 150 }) }), true, false, true);
    expect(buttonNames()).toEqual(['Record payment', 'Request write-off', 'History']);
  });

  it('settled: "Balance settled" with Record payment and History', () => {
    renderBox(student(), true, true);
    expect(screen.getByText('Balance settled')).toBeInTheDocument();
    expect(buttonNames()).toEqual(['Record payment', 'History']);
  });

  it('archived: still shows the balance, but only History', () => {
    renderBox(student({ archivedAt: '2026-12-01T00:00:00Z' as never, balance: balance({ credit: 200 }) }), true, true);
    expect(screen.getByText('You owe them $200.00 credit')).toBeInTheDocument();
    expect(screen.getByText(/restore the student to settle it/i)).toBeInTheDocument();
    expect(buttonNames()).toEqual(['History']);
  });

  it('Refund credit opens the refund dialog for that student', async () => {
    (paymentsApi.getCreditsToRefund as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));
    renderBox(student({ balance: balance({ credit: 200 }) }), true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Refund credit' }));
    expect(await screen.findByRole('heading', { name: 'Refund credit - Dana Driver' })).toBeInTheDocument();
    expect(paymentsApi.getCreditsToRefund).toHaveBeenCalledWith('student-1');
  });
});
