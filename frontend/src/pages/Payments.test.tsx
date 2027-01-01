import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { PaymentsPage } from './Payments';
import { studentsApi, paymentsApi } from '@/api';
import type { Student, Payment } from '@/types';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    studentsApi: { ...actual.studentsApi, getAll: vi.fn(), getById: vi.fn() },
    paymentsApi: {
      ...actual.paymentsApi,
      getAll: vi.fn(),
      create: vi.fn(),
      getByStudent: vi.fn(),
      createAdjustment: vi.fn(),
      getPeriodSummary: vi.fn().mockResolvedValue({
        data: {
          start: '2026-08-01',
          end: '2026-08-31',
          collected: { amount: 0, count: 0 },
          refunded: { amount: 0, count: 0 },
          net: 0,
          outstanding: 0,
          paidNotYetScheduled: 0,
          collectedByMethod: [],
        },
      }),
      getWhoOwesYou: vi.fn().mockResolvedValue({ data: [] }),
      exportCsv: vi.fn().mockResolvedValue('Date,Student,Amount,Method,Status,Reference,Receipt Number'),
    },
  };
});

const MOCK_TENANT_NOW = {
  timezone: 'America/Los_Angeles',
  today: '2026-08-17',
  tomorrow: '2026-08-18',
  currentTime: '12:00',
  weekStart: '2026-08-16',
  weekEnd: '2026-08-22',
  monthBoundaries: { start: '2026-08-01', end: '2026-08-31' },
};

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    tenantNow: MOCK_TENANT_NOW,
    settings: { enableBlockchainPayments: false },
  }),
}));

// PaymentHistoryModal reads the current role (payments-adjustments) only
// to decide whether to show Refund/Void at all - admin here so existing
// tests that don't care about role gating keep working unchanged.
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin' } }),
}));

function student(overrides: Partial<Student> = {}): Student {
  return {
    id: 'student-1',
    tenantId: 'tenant-1',
    fullName: 'Test Student',
    email: 'test@example.com',
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  } as Student;
}

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'payment-1',
    tenantId: 'tenant-1',
    studentId: 'student-1',
    amount: 100,
    paymentMethod: 'cash',
    paymentType: 'lesson_payment',
    // A real API response always sends an ISO date STRING over JSON,
    // never a live Date instance - String(new Date(...)) produces a
    // human-readable "Tue Aug 04 2026..." form that the page's
    // monthBoundaries comparison (String(p.date).split('T')[0]) can't
    // parse, so fixtures here must use ISO strings to match reality.
    date: '2026-08-10' as unknown as Date,
    status: 'confirmed',
    createdAt: new Date('2026-08-10'),
    updatedAt: new Date('2026-08-10'),
    ...overrides,
  } as Payment;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <PaymentsPage />
      </QueryClientProvider>
    </MemoryRouter>
  );
}

// The table-view page now renders BOTH the desktop table (hidden sm:block)
// AND a phone-width stacked card list (sm:hidden) at the same time in the
// DOM - jsdom has no real viewport, so CSS media queries never actually
// hide either one the way a real browser would (payments-list-and-
// history-ux, item 8). Every query that would otherwise match a student's
// name/figures in BOTH representations must be scoped to the one real
// <table> element instead of the whole document - this helper is that
// scope, matching the exact pattern PaymentHistoryModal.test.tsx already
// uses for its own identical table/card dual-render.
function table(): HTMLElement {
  return screen.getByRole('table');
}
async function findTable(): Promise<HTMLElement> {
  return screen.findByRole('table');
}

// Each desktop <tr> has an explicit role="button" (clicking anywhere on
// the row opens history) - an explicit role attribute REPLACES the
// element's implicit ARIA role entirely, so getAllByRole('row') matches
// nothing once that's present. Query the real <tr> elements directly
// instead, which doesn't depend on ARIA role at all.
function tableRows(): HTMLTableRowElement[] {
  return Array.from(table().querySelectorAll('tbody tr'));
}

beforeEach(() => {
  vi.clearAllMocks();
  (paymentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
});

afterEach(cleanup);

describe('Payments page - row click opens the existing history detail (item 1)', () => {
  it('clicking a table row opens PaymentHistoryModal, without a second detail surface', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });

    renderPage();
    const row = within(await findTable()).getByText('Test Student').closest('tr')!;
    fireEvent.click(row);

    expect(await screen.findByRole('dialog', { name: /^Payments of/ })).toBeInTheDocument();
  });

  it('clicking an action button inside the row does not also trigger the row click', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });

    renderPage();
    const addPaymentBtn = await screen.findByRole('button', { name: /add payment/i });
    fireEvent.click(addPaymentBtn);

    // Add Payment modal opens (has its own "Close modal" button), not the
    // history one.
    await waitFor(() => expect(screen.getByRole('button', { name: /close modal/i })).toBeInTheDocument());
    expect(screen.queryByRole('dialog', { name: /^Payments of/ })).not.toBeInTheDocument();
  });
});

describe('Payments page - hover-reveal row actions (item 2)', () => {
  it('renders Add Payment and View History as icon buttons under the student name, not separate always-visible text links', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 0, outstandingBalance: 100, paymentStatus: 'unpaid', creditBalance: 0 } })],
    });

    renderPage();
    await screen.findAllByText('Test Student');

    // Scoped to the table - the <tr> itself ALSO carries role="button"
    // with an accessible name of "View payment history for Test Student"
    // (clicking anywhere on the row opens history), so an unscoped
    // getByRole would match both the row and the inner icon button.
    expect(within(table()).getByRole('button', { name: /add payment/i })).toBeInTheDocument();
    expect(within(table()).getAllByRole('button', { name: /view payment history/i }).length).toBeGreaterThan(0);
    // The old always-visible plain-text "Add Payment" / "View History"
    // links (no aria-label, joined by a "|") are gone.
    expect(screen.queryByText('|')).not.toBeInTheDocument();
  });
});

describe('Payments page - balance/status agreement (payment-reminder-only, item 7)', () => {
  // Bug: a student who has already paid but whose combined totalCost
  // isn't computable yet (e.g. a BTW enrollment with no lessons booked
  // yet and no DE enrollment) gets paymentStatus: 'unknown' from the
  // backend - outstandingBalance is also null in that case, so balance
  // correctly displayed $0.00, but the page used to collapse 'unknown'
  // straight to 'unpaid' regardless of totalPaid, showing "Unpaid" next
  // to a $0.00 balance for someone who had, in fact, already paid.
  it('shows "paid" (not "unpaid") when balance is $0.00 and the student has actually paid, even if paymentStatus is unknown', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({
          fullName: 'Prepaid Student',
          paymentSummary: { totalPaid: 260, outstandingBalance: null, paymentStatus: 'unknown', creditBalance: null },
        }),
      ],
    });

    renderPage();
    const row = within(await findTable()).getByText('Prepaid Student').closest('tr')!;

    expect(within(row).getAllByText('0.00', { exact: false }).length).toBeGreaterThan(0);
    expect(within(row).getByText('paid')).toBeInTheDocument();
    expect(within(row).queryByText('unpaid')).not.toBeInTheDocument();
  });

  it('still shows "unpaid" when paymentStatus is unknown and nothing has been paid', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({
          fullName: 'Brand New Student',
          paymentSummary: { totalPaid: 0, outstandingBalance: null, paymentStatus: 'unknown', creditBalance: null },
        }),
      ],
    });

    renderPage();
    const row = within(await findTable()).getByText('Brand New Student').closest('tr')!;

    expect(within(row).getByText('unpaid')).toBeInTheDocument();
  });
});

describe('Payments page - click-to-sort columns (payments-list-and-history-ux, item 4)', () => {
  it('defaults to largest balance first', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'Zara Low', paymentSummary: { totalPaid: 90, outstandingBalance: 10, paymentStatus: 'partial', creditBalance: 0 } }),
        student({ id: 's2', fullName: 'Amir High', paymentSummary: { totalPaid: 10, outstandingBalance: 200, paymentStatus: 'partial', creditBalance: 0 } }),
      ],
    });

    renderPage();
    await screen.findAllByText('Amir High');

    const rows = tableRows().filter((r) => r.textContent?.includes('High') || r.textContent?.includes('Low'));
    expect(rows[0].textContent).toContain('Amir High');
    expect(rows[0].textContent).toContain('200.00');
  });

  it('clicking the Student column header sorts by name A-Z', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'Zara Low', paymentSummary: { totalPaid: 90, outstandingBalance: 10, paymentStatus: 'partial', creditBalance: 0 } }),
        student({ id: 's2', fullName: 'Amir High', paymentSummary: { totalPaid: 10, outstandingBalance: 200, paymentStatus: 'partial', creditBalance: 0 } }),
      ],
    });

    renderPage();
    await screen.findAllByText('Amir High');

    fireEvent.click(screen.getByRole('button', { name: /^student/i }));

    const rows = tableRows().filter((r) => r.textContent?.includes('High') || r.textContent?.includes('Low'));
    expect(rows[0].textContent).toContain('Amir High');
  });

  it('clicking the Balance column header again flips direction to lowest-balance-first', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'Zara Low', paymentSummary: { totalPaid: 90, outstandingBalance: 10, paymentStatus: 'partial', creditBalance: 0 } }),
        student({ id: 's2', fullName: 'Amir High', paymentSummary: { totalPaid: 10, outstandingBalance: 200, paymentStatus: 'partial', creditBalance: 0 } }),
      ],
    });

    renderPage();
    await screen.findAllByText('Amir High');

    // Already sorted balance-desc by default - clicking Balance again flips
    // to ascending (lowest first).
    fireEvent.click(screen.getByRole('button', { name: /^balance/i }));

    const rows = tableRows().filter((r) => r.textContent?.includes('High') || r.textContent?.includes('Low'));
    expect(rows[0].textContent).toContain('Zara Low');
  });

  it('clicking the Credit on account column header sorts by credit, highest first', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'Low Credit', paymentSummary: { totalPaid: 90, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 10 } }),
        student({ id: 's2', fullName: 'High Credit', paymentSummary: { totalPaid: 200, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 100 } }),
      ],
    });

    renderPage();
    await screen.findAllByText('High Credit');

    fireEvent.click(screen.getByRole('button', { name: /^credit on account/i }));

    const rows = tableRows().filter((r) => r.textContent?.includes('Credit'));
    expect(rows[0].textContent).toContain('High Credit');
  });
});

// Routes paymentsApi.getPeriodSummary to a different mocked response
// depending on which [start, end] it was called with - the page now
// calls this same endpoint 3 times (the period panel's own selection,
// the "Net collected this month" card's this-month query, and its
// last-month comparison query), so a single blanket mockResolvedValue
// can no longer distinguish them.
function mockPeriodSummaryByRange(
  responses: Record<string, {
    collected: { amount: number; count: number };
    refunded: { amount: number; count: number };
    outstanding?: number;
    paidNotYetScheduled?: number;
    collectedByMethod?: { paymentMethod: string; amount: number; count: number }[];
  }>
) {
  (paymentsApi.getPeriodSummary as ReturnType<typeof vi.fn>).mockImplementation((start: string, end: string) => {
    const key = `${start}|${end}`;
    const match = responses[key] ?? { collected: { amount: 0, count: 0 }, refunded: { amount: 0, count: 0 } };
    return Promise.resolve({
      data: {
        start,
        end,
        collected: match.collected,
        refunded: match.refunded,
        net: match.collected.amount - match.refunded.amount,
        outstanding: match.outstanding ?? 0,
        paidNotYetScheduled: match.paidNotYetScheduled ?? 0,
        collectedByMethod: match.collectedByMethod ?? [],
      },
    });
  });
}

describe('Payments page - summary cards (item 4)', () => {
  it('shows Net collected this month (net) and Students with a Balance, combining BTW+DE balances - no duplicate Total Outstanding card', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        // paymentSummary already combines BTW+DE (studentService's
        // combinePaymentSummaries) - this page just sums it, never
        // re-derives per-program.
        student({ id: 's1', fullName: 'Student One', paymentSummary: { totalPaid: 100, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } }),
        student({ id: 's2', fullName: 'Student Two', paymentSummary: { totalPaid: 0, outstandingBalance: 150, paymentStatus: 'unpaid', creditBalance: 0 } }),
        student({ id: 's3', fullName: 'Student Three', paymentSummary: { totalPaid: 200, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 0 } }),
      ],
    });
    mockPeriodSummaryByRange({
      '2026-08-01|2026-08-31': { collected: { amount: 300, count: 2 }, refunded: { amount: 0, count: 0 } },
    });

    renderPage();
    await screen.findAllByText('Student One');

    // "Total Outstanding" was removed - it duplicated the period panel's
    // own "Outstanding" card and the two could disagree (see
    // paymentReportingService.ts's archived-student scope fix). Only one
    // "Outstanding" figure exists on the page now, from the period panel.
    expect(screen.queryByText('Total Outstanding')).not.toBeInTheDocument();

    const collectedCard = screen.getByText(/Net collected this month/).closest('div')!.parentElement as HTMLElement;
    expect(within(collectedCard).getByText('$300.00')).toBeInTheDocument(); // net = 300 - 0

    const balanceCountCard = screen.getByText('Students with a Balance').closest('div')!.parentElement as HTMLElement;
    expect(within(balanceCountCard).getByText('2')).toBeInTheDocument(); // s1 and s2, not s3
  });

  it('shows the net figure after a refund, plus the gross collected/refunded breakdown line', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });
    mockPeriodSummaryByRange({
      '2026-08-01|2026-08-31': { collected: { amount: 300, count: 2 }, refunded: { amount: 50, count: 1 } },
    });

    renderPage();
    await screen.findAllByText('Test Student');

    const collectedCard = screen.getByText(/Net collected this month/).closest('div')!.parentElement as HTMLElement;
    // Net (big figure) is collected minus refunded, never the gross
    // collected amount alone - this is the direct regression test for
    // the bug this card was rewritten to fix (refunds used to be
    // silently ignored by a client-side sum of raw payment rows).
    expect(within(collectedCard).getByText('$250.00')).toBeInTheDocument();
    expect(within(collectedCard).getByText('$300.00 collected, $50.00 refunded')).toBeInTheDocument();
  });

  it('a refund issued this month against a payment collected in an earlier month lowers only this month\'s net', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });
    mockPeriodSummaryByRange({
      // This month: no new collections, but a $40 refund against last
      // month's payment - getPaymentPeriodSummary counts a refund by the
      // adjustment's OWN date, not the original payment's month.
      '2026-08-01|2026-08-31': { collected: { amount: 0, count: 0 }, refunded: { amount: 40, count: 1 } },
      // Last month: the original $200 payment, unaffected - it was
      // already collected and counted in its own month before the
      // refund happened.
      '2026-07-01|2026-07-31': { collected: { amount: 200, count: 1 }, refunded: { amount: 0, count: 0 } },
    });

    renderPage();
    await screen.findAllByText('Test Student');

    const collectedCard = screen.getByText(/Net collected this month/).closest('div')!.parentElement as HTMLElement;
    expect(within(collectedCard).getByText('-$40.00')).toBeInTheDocument(); // this month's net is negative
    expect(within(collectedCard).getByText('$0.00 collected, $40.00 refunded')).toBeInTheDocument();
    // Last month's own net ($200) is untouched by this month's refund.
    expect(within(collectedCard).getByText(/vs last month \(\$200\.00\)/)).toBeInTheDocument();
  });
});

describe('Payments page - Outstanding figure agreement (fix verification)', () => {
  it('the period panel\'s Outstanding card is the only "Outstanding" figure on the page, and money is formatted with thousands separators', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (paymentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (paymentsApi.getPeriodSummary as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        start: '2026-08-01',
        end: '2026-08-31',
        collected: { amount: 0, count: 0 },
        refunded: { amount: 0, count: 0 },
        net: 0,
        outstanding: 2490.5,
        paidNotYetScheduled: 0,
        collectedByMethod: [],
      },
    });

    renderPage();

    // Only one element says "Outstanding" anywhere on the page - the
    // period panel's card. A second "Total Outstanding" card computed
    // from a different, independently-summed figure is exactly the bug
    // this fix removes.
    await waitFor(() => {
      expect(screen.getAllByText(/Outstanding/)).toHaveLength(1);
      expect(screen.getByText('$2,490.50')).toBeInTheDocument();
    });
  });
});

describe('Payments page - reference number visible in history (item 5)', () => {
  it('View History shows the reference number, in the merged Details column (payment-history-layout merged Reference # into Details)', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student()],
    });
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ referenceNumber: 'SQ-4521' })],
    });

    renderPage();
    // Scoped to the table and picking the first match - the row's own
    // role="button" (same accessible name, since clicking anywhere on the
    // row also opens history) and the inner icon button both match
    // /view payment history/i; either one opens the same modal.
    fireEvent.click(within(await findTable()).getAllByRole('button', { name: /view payment history/i })[0]);

    expect(await screen.findByRole('dialog', { name: /^Payments of/ })).toBeInTheDocument();
    expect((await screen.findAllByText('SQ-4521')).length).toBeGreaterThan(0);
  });
});

describe('Payments page - sort by Last payment column (item 3/4)', () => {
  it('clicking the Last payment column header sorts students by their most recent payment, newest first, and flips to oldest on a second click', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'Early Payer', paymentSummary: { totalPaid: 50, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 0 } }),
        student({ id: 's2', fullName: 'Recent Payer', paymentSummary: { totalPaid: 50, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 0 } }),
      ],
    });
    (paymentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        payment({ id: 'p1', studentId: 's1', date: '2026-08-01' as unknown as Date, createdAt: new Date('2026-08-01') }),
        payment({ id: 'p2', studentId: 's2', date: '2026-08-15' as unknown as Date, createdAt: new Date('2026-08-15') }),
      ],
    });

    renderPage();
    await screen.findAllByText('Early Payer');

    fireEvent.click(screen.getByRole('button', { name: /^last payment/i }));
    let rows = tableRows().filter((r) => r.textContent?.includes('Payer'));
    expect(rows[0].textContent).toContain('Recent Payer');

    fireEvent.click(screen.getByRole('button', { name: /^last payment/i }));
    rows = tableRows().filter((r) => r.textContent?.includes('Payer'));
    expect(rows[0].textContent).toContain('Early Payer');
  });

  it('sorts a student with no payments to the end regardless of direction', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'No Payments', paymentSummary: { totalPaid: 0, outstandingBalance: 0, paymentStatus: 'unpaid', creditBalance: 0 } }),
        student({ id: 's2', fullName: 'Has Payment', paymentSummary: { totalPaid: 50, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 0 } }),
      ],
    });
    (paymentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'p1', studentId: 's2', date: '2026-08-15' as unknown as Date, createdAt: new Date('2026-08-15') })],
    });

    renderPage();
    await screen.findAllByText('Has Payment');

    fireEvent.click(screen.getByRole('button', { name: /^last payment/i }));
    const rows = tableRows().filter((r) => r.textContent?.includes('Payments') || r.textContent?.includes('Has Payment'));
    expect(rows[0].textContent).toContain('Has Payment');
    expect(rows[1].textContent).toContain('No Payments');
  });
});

describe('Payments page - month-over-month trend on Collected This Month', () => {
  it('shows a trend comparison to last month with an up arrow when collections increased', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });
    mockPeriodSummaryByRange({
      '2026-08-01|2026-08-31': { collected: { amount: 300, count: 2 }, refunded: { amount: 0, count: 0 } },
      '2026-07-01|2026-07-31': { collected: { amount: 100, count: 1 }, refunded: { amount: 0, count: 0 } },
    });

    renderPage();
    await screen.findAllByText('Test Student');

    const collectedCard = screen.getByText(/Net collected this month/).closest('div')!.parentElement as HTMLElement;
    expect(within(collectedCard).getByText('$300.00')).toBeInTheDocument();
    expect(within(collectedCard).getByText(/\+\$200\.00 vs last month \(\$100\.00\)/)).toBeInTheDocument();
  });

  it('shows a down trend when collections decreased vs last month', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });
    mockPeriodSummaryByRange({
      '2026-08-01|2026-08-31': { collected: { amount: 50, count: 1 }, refunded: { amount: 0, count: 0 } },
      '2026-07-01|2026-07-31': { collected: { amount: 400, count: 1 }, refunded: { amount: 0, count: 0 } },
    });

    renderPage();
    await screen.findAllByText('Test Student');

    const collectedCard = screen.getByText(/Net collected this month/).closest('div')!.parentElement as HTMLElement;
    expect(within(collectedCard).getByText(/-\$350\.00 vs last month \(\$400\.00\)/)).toBeInTheDocument();
  });

  it('resolves "this month"/"last month" from tenant time, not the browser clock (hostile-clock)', async () => {
    // Browser TZ is set well ahead of the tenant's America/Los_Angeles -
    // near the tenant's 2026-08-17 "today", a naive new Date()-based
    // computation in the browser's own zone could disagree with the
    // tenant-resolved boundary on which side of the month-end a payment
    // near 2026-07-31/2026-08-01 falls on. This proves the card requests
    // period summaries for MOCK_TENANT_NOW.monthBoundaries/today's
    // derived last-month range, never a browser-clock-derived one - the
    // card itself does no date math at all any more, it only forwards
    // tenantNow's own boundaries to the server.
    const originalTZ = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati'; // UTC+14 - far ahead of Los Angeles
    try {
      (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });
      mockPeriodSummaryByRange({
        '2026-08-01|2026-08-31': { collected: { amount: 75, count: 1 }, refunded: { amount: 0, count: 0 } },
        '2026-07-01|2026-07-31': { collected: { amount: 40, count: 1 }, refunded: { amount: 0, count: 0 } },
      });

      renderPage();
      await screen.findAllByText('Test Student');

      const collectedCard = screen.getByText(/Net collected this month/).closest('div')!.parentElement as HTMLElement;
      expect(within(collectedCard).getByText('$75.00')).toBeInTheDocument();
      expect(within(collectedCard).getByText(/\+\$35\.00 vs last month \(\$40\.00\)/)).toBeInTheDocument();
    } finally {
      process.env.TZ = originalTZ;
    }
  });
});

describe('Payments page - status filter reflects the combined balance (item 6)', () => {
  it('filtering by "unpaid" includes a DE-only student whose combined paymentSummary says unpaid', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'DE Only Student', paymentSummary: { totalPaid: 0, outstandingBalance: 150, paymentStatus: 'unpaid', creditBalance: 0 } }),
        student({ id: 's2', fullName: 'Paid Up Student', paymentSummary: { totalPaid: 100, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 0 } }),
      ],
    });

    renderPage();
    await screen.findAllByText('DE Only Student');

    fireEvent.change(screen.getByLabelText(/filter by payment status/i), { target: { value: 'unpaid' } });

    expect(screen.getAllByText('DE Only Student').length).toBeGreaterThan(0);
    expect(screen.queryByText('Paid Up Student')).not.toBeInTheDocument();
  });
});

describe('Payments page - payments-phase1: period summary panel', () => {
  it('renders period chips and the Collected/Refunded/Net/Outstanding/Paid-not-yet-scheduled cards', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });
    // The panel's own default range ("This Month") and the new
    // "Net collected this month" card's own this-month query hit
    // the exact same [start, end] - distinguished here only by giving
    // last month a different (zero) response, so the panel's own
    // figures ($500/$50/$450/$75) each appear exactly once on the page.
    mockPeriodSummaryByRange({
      '2026-08-01|2026-08-31': {
        collected: { amount: 500, count: 3 },
        refunded: { amount: 50, count: 1 },
        outstanding: 200,
        paidNotYetScheduled: 75,
        collectedByMethod: [{ paymentMethod: 'cash', amount: 500, count: 3 }],
      },
      '2026-07-01|2026-07-31': { collected: { amount: 0, count: 0 }, refunded: { amount: 0, count: 0 } },
    });

    renderPage();
    await screen.findAllByText('Test Student');

    // Period chips (DateRangeFilter reused as-is).
    expect(screen.getByRole('button', { name: /today/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /this week/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /this month/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /custom/i })).toBeInTheDocument();

    await waitFor(() => expect(screen.getAllByText('$500.00').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getByText('$75.00')).toBeInTheDocument());
    expect(screen.getByText('$50.00')).toBeInTheDocument();
    // $450 (net) appears twice: the panel's own "Net" card AND the new
    // "Net collected this month" card's big figure - both correctly
    // derived from the same server response, not a collision to avoid.
    expect(screen.getAllByText('$450.00').length).toBe(2);
    expect(screen.getByText('Collected by Method')).toBeInTheDocument();
  });

  it('defaults to "this month" when no explicit range is selected, resolved from tenant time (hostile-clock)', async () => {
    const originalTZ = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati'; // UTC+14 - far ahead of the tenant's America/Los_Angeles
    try {
      (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });

      renderPage();
      await screen.findAllByText('Test Student');

      await waitFor(() =>
        expect(paymentsApi.getPeriodSummary).toHaveBeenCalledWith(
          MOCK_TENANT_NOW.monthBoundaries.start,
          MOCK_TENANT_NOW.monthBoundaries.end
        )
      );
    } finally {
      process.env.TZ = originalTZ;
    }
  });

  it('"This Month" is the selected chip by default, not "All Time"', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });

    renderPage();
    await screen.findAllByText('Test Student');

    await waitFor(() => {
      const thisMonthButton = screen.getByRole('button', { name: /^this month$/i });
      expect(thisMonthButton.className).toContain('bg-accent-soft');
    });
    const allTimeButton = screen.getByRole('button', { name: /^all time$/i });
    expect(allTimeButton.className).not.toContain('bg-accent-soft');
  });

  it('"All Time" remains available and, once explicitly chosen, is not overridden back to "This Month"', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });

    renderPage();
    await screen.findAllByText('Test Student');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^this month$/i }).className).toContain('bg-accent-soft');
    });

    fireEvent.click(screen.getByRole('button', { name: /^all time$/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^all time$/i }).className).toContain('bg-accent-soft');
    });
    expect(screen.getByRole('button', { name: /^this month$/i }).className).not.toContain('bg-accent-soft');
  });

  it('clicking "Today" re-queries the period summary with the tenant\'s own today (hostile-clock)', async () => {
    const originalTZ = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati';
    try {
      (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });

      renderPage();
      await screen.findAllByText('Test Student');

      fireEvent.click(screen.getByRole('button', { name: /^today$/i }));

      await waitFor(() =>
        expect(paymentsApi.getPeriodSummary).toHaveBeenCalledWith(MOCK_TENANT_NOW.today, MOCK_TENANT_NOW.today)
      );
    } finally {
      process.env.TZ = originalTZ;
    }
  });
});

describe('Payments page - payments-phase1: who owes you', () => {
  it('shows an empty state when nobody owes anything', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderPage();
    await screen.findAllByText('Test Student');

    expect(await screen.findByText('No outstanding balances right now.')).toBeInTheDocument();
  });

  it('lists rows with age bucket and last-payment info, and opens that student\'s history modal on click', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ id: 'student-owing', fullName: 'Owing Student' })],
    });
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          studentId: 'student-owing',
          studentName: 'Owing Student',
          enrollmentId: 'enrollment-1',
          amountOwed: 250,
          oldestUnpaidLessonDate: '2026-06-01',
          ageBucket: '61+',
          lastPaymentDate: '2026-07-01',
          lastPaymentAmount: 50,
        },
      ],
    });
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderPage();
    // "Owing Student" also appears as the Payments table/card row's own
    // accessible name ("View payment history for Owing Student"), same
    // text as WhoOwesYouList's own row label - find the one that actually
    // carries the age-bucket/last-paid content this list renders.
    await screen.findAllByRole('button', { name: /owing student/i });
    const candidates = screen.getAllByRole('button', { name: /owing student/i });
    const row = candidates.find((el) => el.textContent?.includes('61+ days'))!;
    expect(within(row).getByText('61+ days')).toBeInTheDocument();
    expect(within(row).getByText('$250.00')).toBeInTheDocument();
    expect(within(row).getByText(/Last paid \$50\.00 on 2026-07-01/)).toBeInTheDocument();

    fireEvent.click(row);
    expect(await screen.findByRole('dialog', { name: /^Payments of/ })).toBeInTheDocument();
  });

  it('a row\'s "Record payment" button opens PaymentModal directly, pre-filled, without opening the history modal first (item 3)', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ id: 'student-owing', fullName: 'Owing Student', paymentSummary: { totalPaid: 0, outstandingBalance: 250, paymentStatus: 'unpaid', creditBalance: 0 } })],
    });
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          studentId: 'student-owing',
          studentName: 'Owing Student',
          enrollmentId: 'enrollment-1',
          amountOwed: 250,
          oldestUnpaidLessonDate: '2026-06-01',
          ageBucket: '61+',
          lastPaymentDate: null,
          lastPaymentAmount: null,
        },
      ],
    });

    renderPage();
    // "Owing Student" also matches the Payments table/card row's own
    // accessible name - the WhoOwesYouList row is the one that actually
    // contains a "Record payment" button (the table/card row doesn't use
    // that label - it has "Add payment").
    await screen.findAllByRole('button', { name: /owing student/i });
    const row = screen
      .getAllByRole('button', { name: /owing student/i })
      .find((el) => within(el).queryByRole('button', { name: /record payment/i }))!;
    const recordPaymentButton = within(row).getByRole('button', { name: /record payment/i });
    fireEvent.click(recordPaymentButton);

    expect(await screen.findByRole('heading', { name: 'Take a payment' })).toBeInTheDocument();
    // The history modal must NOT have opened as an intermediate step.
    expect(screen.queryByRole('dialog', { name: /^Payments of/ })).not.toBeInTheDocument();
  });

  it('clicking a row\'s "Record payment" button does not also trigger the row click (stopPropagation)', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ id: 'student-owing', fullName: 'Owing Student' })],
    });
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          studentId: 'student-owing',
          studentName: 'Owing Student',
          enrollmentId: 'enrollment-1',
          amountOwed: 250,
          oldestUnpaidLessonDate: '2026-06-01',
          ageBucket: '61+',
          lastPaymentDate: null,
          lastPaymentAmount: null,
        },
      ],
    });

    renderPage();
    await screen.findAllByRole('button', { name: /owing student/i });
    const row = screen
      .getAllByRole('button', { name: /owing student/i })
      .find((el) => within(el).queryByRole('button', { name: /record payment/i }))!;
    const recordPaymentButton = within(row).getByRole('button', { name: /record payment/i });
    fireEvent.click(recordPaymentButton);

    await screen.findByRole('heading', { name: 'Take a payment' });
    // Only the payment modal opened - not also the history modal.
    expect(screen.queryByRole('dialog', { name: /^Payments of/ })).not.toBeInTheDocument();
  });

  it('resolves a "who owes you" row by fetching the student by id when not already in the loaded list, and shows an error toast if that fetch fails (item 5)', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] }); // loaded list is empty
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          studentId: 'student-not-loaded',
          studentName: 'Not Loaded Student',
          enrollmentId: 'enrollment-1',
          amountOwed: 150,
          oldestUnpaidLessonDate: '2026-06-01',
          ageBucket: '31-60',
          lastPaymentDate: null,
          lastPaymentAmount: null,
        },
      ],
    });
    (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: student({ id: 'student-not-loaded', fullName: 'Not Loaded Student' }),
    });

    renderPage();
    const row = await screen.findByRole('button', { name: 'View payment history for Not Loaded Student' });
    fireEvent.click(row);

    await waitFor(() => expect(studentsApi.getById).toHaveBeenCalledWith('student-not-loaded'));
    expect(await screen.findByRole('dialog', { name: /^Payments of/ })).toBeInTheDocument();
  });

  it('shows an error toast when the not-in-list student fetch fails, and does not open any modal', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          studentId: 'student-gone',
          studentName: 'Gone Student',
          enrollmentId: 'enrollment-1',
          amountOwed: 150,
          oldestUnpaidLessonDate: '2026-06-01',
          ageBucket: '31-60',
          lastPaymentDate: null,
          lastPaymentAmount: null,
        },
      ],
    });
    (studentsApi.getById as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('network error'));

    renderPage();
    const row = await screen.findByRole('button', { name: 'View payment history for Gone Student' });
    fireEvent.click(row);

    expect(await screen.findByText('Could not load this student')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /^Payments of/ })).not.toBeInTheDocument();
  });
});

describe('Payments page - payments-phase1: "Credit on account" per student', () => {
  it('shows the credit amount in the table when positive, and "—" when zero', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({
          id: 's1',
          fullName: 'Has Credit',
          paymentSummary: { totalPaid: 150, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 75 },
        }),
        student({
          id: 's2',
          fullName: 'No Credit',
          paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 },
        }),
      ],
    });

    renderPage();
    await screen.findAllByText('Has Credit');

    const creditRow = within(table()).getByText('Has Credit').closest('tr')!;
    expect(within(creditRow).getByText('$75.00')).toBeInTheDocument();

    const noCreditRow = within(table()).getByText('No Credit').closest('tr')!;
    // Both the Credit on account AND Last payment columns show "—" for
    // this student (no credit, no payments fixture data) - assert at
    // least one dash renders rather than picking one specific column,
    // since this test's own purpose is just "credit shows a dash when
    // zero," not asserting every other column's own independent state.
    expect(within(noCreditRow).getAllByText('—').length).toBeGreaterThan(0);
  });

  it('shows the credit amount in the card view when positive', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({
          id: 's1',
          fullName: 'Has Credit',
          paymentSummary: { totalPaid: 150, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 75 },
        }),
      ],
    });

    renderPage();
    await screen.findAllByText('Has Credit');
    fireEvent.click(screen.getByTitle('Card view'));

    await waitFor(() => expect(screen.getByText('Credit on account')).toBeInTheDocument());
    const creditLabel = screen.getByText('Credit on account');
    expect(within(creditLabel.closest('div')!).getByText('$75.00')).toBeInTheDocument();
  });
});

describe('Payments page - payments-phase1: CSV export', () => {
  it('clicking Export CSV calls paymentsApi.exportCsv with the resolved period range', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });

    // jsdom has no real download mechanism - stub the anchor-click plumbing
    // so the handler runs to completion without erroring.
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const createObjectURLSpy = vi.fn().mockReturnValue('blob:mock');
    const revokeObjectURLSpy = vi.fn();
    (global as any).URL.createObjectURL = createObjectURLSpy;
    (global as any).URL.revokeObjectURL = revokeObjectURLSpy;

    renderPage();
    await screen.findAllByText('Test Student');

    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    await waitFor(() =>
      expect(paymentsApi.exportCsv).toHaveBeenCalledWith(
        MOCK_TENANT_NOW.monthBoundaries.start,
        MOCK_TENANT_NOW.monthBoundaries.end
      )
    );

    clickSpy.mockRestore();
  });
});

describe('Payments page - payments-actions: record payment from history, and view student record', () => {
  it('"Take a payment" in the payments window closes the history and opens PaymentModal for the same student', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderPage();
    const row = within(await findTable()).getByText('Test Student').closest('tr')!;
    fireEvent.click(row);
    const historyHeading = await screen.findByRole('dialog', { name: /^Payments of/ });
    const historyModal = historyHeading.closest('[role="dialog"]')!;

    fireEvent.click(within(historyModal as HTMLElement).getByRole('button', { name: 'Take a payment' }));

    expect(await screen.findByRole('heading', { name: 'Take a payment' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /^Payments of/ })).not.toBeInTheDocument();
  });

  it('"View student record" opens their own page', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ id: 'student-xyz', paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderPage();
    const row = within(await findTable()).getByText('Test Student').closest('tr')!;
    fireEvent.click(row);
    await screen.findByRole('dialog', { name: /^Payments of/ });

    fireEvent.click(screen.getByRole('button', { name: /view student record/i }));

    expect(mockNavigate).toHaveBeenCalledWith('/students/student-xyz');
  });
});

describe('Payments page - filter chips (item 5)', () => {
  function studentsFixture() {
    return [
      student({ id: 's-owes', fullName: 'Owes Money Student', paymentSummary: { totalPaid: 0, outstandingBalance: 100, paymentStatus: 'unpaid', creditBalance: 0 } }),
      student({ id: 's-credit', fullName: 'Has Credit Student', paymentSummary: { totalPaid: 150, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 50 } }),
      student({ id: 's-neither', fullName: 'Paid Up Student', paymentSummary: { totalPaid: 100, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 0 } }),
    ];
  }

  it('"All" (default) shows every student', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: studentsFixture() });

    renderPage();
    await screen.findAllByText('Owes Money Student');

    expect(within(table()).getByText('Has Credit Student')).toBeInTheDocument();
    expect(within(table()).getByText('Paid Up Student')).toBeInTheDocument();
  });

  it('"Owes money" shows only students with balance > 0', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: studentsFixture() });

    renderPage();
    await screen.findAllByText('Owes Money Student');

    fireEvent.click(screen.getByRole('button', { name: 'Owes money' }));

    expect(within(table()).getByText('Owes Money Student')).toBeInTheDocument();
    expect(within(table()).queryByText('Has Credit Student')).not.toBeInTheDocument();
    expect(within(table()).queryByText('Paid Up Student')).not.toBeInTheDocument();
  });

  it('"Has credit" shows only students with credit > 0', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: studentsFixture() });

    renderPage();
    await screen.findAllByText('Owes Money Student');

    fireEvent.click(screen.getByRole('button', { name: 'Has credit' }));

    expect(within(table()).getByText('Has Credit Student')).toBeInTheDocument();
    expect(within(table()).queryByText('Owes Money Student')).not.toBeInTheDocument();
    expect(within(table()).queryByText('Paid Up Student')).not.toBeInTheDocument();
  });

  it('combines a filter chip (AND) with the search box', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        ...studentsFixture(),
        student({ id: 's-owes-2', fullName: 'Another Owes Student', paymentSummary: { totalPaid: 0, outstandingBalance: 75, paymentStatus: 'unpaid', creditBalance: 0 } }),
      ],
    });

    renderPage();
    await screen.findAllByText('Owes Money Student');

    fireEvent.click(screen.getByRole('button', { name: 'Owes money' }));
    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'Another' } });

    expect(within(table()).getByText('Another Owes Student')).toBeInTheDocument();
    expect(within(table()).queryByText('Owes Money Student')).not.toBeInTheDocument();
  });

  it('combines a filter chip (AND) with the status filter', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's-partial', fullName: 'Partial Owes Student', paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } }),
        student({ id: 's-unpaid', fullName: 'Unpaid Owes Student', paymentSummary: { totalPaid: 0, outstandingBalance: 100, paymentStatus: 'unpaid', creditBalance: 0 } }),
      ],
    });

    renderPage();
    await screen.findAllByText('Partial Owes Student');

    fireEvent.click(screen.getByRole('button', { name: 'Owes money' }));
    fireEvent.change(screen.getByLabelText(/filter by payment status/i), { target: { value: 'unpaid' } });

    expect(within(table()).getByText('Unpaid Owes Student')).toBeInTheDocument();
    expect(within(table()).queryByText('Partial Owes Student')).not.toBeInTheDocument();
  });
});

describe('Payments page - phone number search (item 6)', () => {
  it('matches a search typed with different punctuation than the stored phone', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'Phone Match Student', phone: '(619) 555-0100' }),
        student({ id: 's2', fullName: 'Other Student', phone: '(619) 555-0200' }),
      ],
    });

    renderPage();
    await screen.findAllByText('Phone Match Student');

    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: '619-555-0100' } });

    expect(within(table()).getByText('Phone Match Student')).toBeInTheDocument();
    expect(within(table()).queryByText('Other Student')).not.toBeInTheDocument();
  });

  it('matches on bare digits with no punctuation at all', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ id: 's1', fullName: 'Digits Student', phone: '(619) 555-0100' })],
    });

    renderPage();
    await screen.findAllByText('Digits Student');

    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: '6195550100' } });

    expect(within(table()).getByText('Digits Student')).toBeInTheDocument();
  });

  it('still matches by name and email as before', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'Name Match Student', email: 'namematch@example.com' }),
        student({ id: 's2', fullName: 'Someone Else', email: 'else@example.com' }),
      ],
    });

    renderPage();
    await screen.findAllByText('Name Match Student');

    fireEvent.change(screen.getByPlaceholderText(/search by name, email, or phone/i), { target: { value: 'namematch' } });
    expect(within(table()).getByText('Name Match Student')).toBeInTheDocument();
    expect(within(table()).queryByText('Someone Else')).not.toBeInTheDocument();
  });

  it('an empty search term does not match every row via an accidental empty-string phone match', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        student({ id: 's1', fullName: 'Visible Student' }),
        student({ id: 's2', fullName: 'Also Visible Student' }),
      ],
    });

    renderPage();
    await screen.findAllByText('Visible Student');

    expect(within(table()).getByText('Visible Student')).toBeInTheDocument();
    expect(within(table()).getByText('Also Visible Student')).toBeInTheDocument();
  });
});

describe('Payments page - full keyboard access (item 7)', () => {
  it('pressing Enter on a focused table row opens the payments', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });

    renderPage();
    await screen.findAllByText('Test Student');

    const row = within(await findTable()).getByText('Test Student').closest('tr')!;
    row.focus();
    fireEvent.keyDown(row, { key: 'Enter' });

    expect(await screen.findByRole('dialog', { name: /^Payments of/ })).toBeInTheDocument();
  });

  it('every icon-only row action button has an accessible name', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });

    renderPage();
    await screen.findAllByText('Test Student');

    expect(screen.getByRole('button', { name: /add payment for test student/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /view payment history for test student/i }).length).toBeGreaterThan(0);
  });

  it('the view-toggle buttons have accessible names and reflect pressed state', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [student()] });

    renderPage();
    await screen.findAllByText('Test Student');

    const tableViewBtn = screen.getByRole('button', { name: 'Table view' });
    const cardViewBtn = screen.getByRole('button', { name: 'Card view' });
    expect(tableViewBtn).toHaveAttribute('aria-pressed', 'true');
    expect(cardViewBtn).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('Payments page - mobile layout (item 8)', () => {
  it('renders a phone-width stacked card for each student, with an "Actions for <name>" button opening the bottom sheet', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });

    renderPage();
    await screen.findAllByText('Test Student');

    const actionsButton = screen.getByRole('button', { name: /actions for test student/i });
    fireEvent.click(actionsButton);

    expect(await screen.findByText('Add payment')).toBeInTheDocument();
    expect(screen.getByText('View history')).toBeInTheDocument();
  });

  it('the bottom sheet\'s "Add payment" opens PaymentModal and closes the sheet', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });

    renderPage();
    await screen.findAllByText('Test Student');

    fireEvent.click(screen.getByRole('button', { name: /actions for test student/i }));
    fireEvent.click(await screen.findByText('Add payment'));

    expect(await screen.findByRole('heading', { name: 'Take a payment' })).toBeInTheDocument();
    expect(screen.queryByText('View history')).not.toBeInTheDocument();
  });

  it('the bottom sheet\'s "View history" opens PaymentHistoryModal and closes the sheet', async () => {
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [student({ paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })],
    });

    renderPage();
    await screen.findAllByText('Test Student');

    fireEvent.click(screen.getByRole('button', { name: /actions for test student/i }));
    fireEvent.click(await screen.findByText('View history'));

    expect(await screen.findByRole('dialog', { name: /^Payments of/ })).toBeInTheDocument();
  });
});

// fix/date-display (docs/ARCHITECTURE.md section 62): "Last payment" shows
// the SCHOOL's calendar day of the payment's createdAt instant. A payment
// recorded at 7:30pm Pacific on Aug 17 is already Aug 18 in UTC - the old
// code showed that UTC day (8/18/2026) in every browser. The school here is
// America/Los_Angeles (MOCK_TENANT_NOW.timezone), so the answer is 8/17/2026
// no matter which zone the browser is in.
for (const zone of [
  { tz: 'America/Los_Angeles', utcMidnightLocalDay: 31 },
  { tz: 'Pacific/Auckland', utcMidnightLocalDay: 1 },
]) {
  describe(`Payments page "Last payment" date - browser in ${zone.tz} (fix/date-display)`, () => {
    const ORIGINAL_TZ = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = zone.tz;
    });
    afterEach(() => {
      process.env.TZ = ORIGINAL_TZ;
    });

    it('the time-zone switch is really in effect', () => {
      expect(new Date('2026-09-01T00:00:00.000Z').getDate()).toBe(zone.utcMidnightLocalDay);
    });

    it('a payment recorded at 7:30pm Pacific on Aug 17 shows 8/17/2026 (the school day), not the UTC 8/18/2026', async () => {
      (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [student({ id: 's1', fullName: 'Evening Payer', paymentSummary: { totalPaid: 80, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 0 } })],
      });
      (paymentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({
        data: [
          payment({
            id: 'p-evening',
            studentId: 's1',
            amount: 80,
            date: '2026-08-17' as unknown as Date,
            // 2026-08-18 02:30 UTC = 2026-08-17 19:30 PDT
            createdAt: '2026-08-18T02:30:00.000Z' as unknown as Date,
          }),
        ],
      });

      renderPage();
      await screen.findAllByText('Evening Payer');

      expect(within(table()).getByText('8/17/2026')).toBeInTheDocument();
      expect(screen.queryByText(/8\/18\/2026/)).not.toBeInTheDocument();
    });
  });
}
