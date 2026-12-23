import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { PaymentsPage } from './Payments';
import { PaymentPeriodSummaryPanel } from '@/components/payments';
import type { DateRangeValue } from '@/components/common';
import { apiClient } from '@/api/client';

/**
 * fix/payments-all-time (docs/ARCHITECTURE.md §98). The HTTP client is what
 * is mocked here, not paymentsApi, so these tests check the parameters that
 * really leave the browser.
 */

const MONTH = { start: '2026-08-01', end: '2026-08-31' };
const LAST_MONTH = { start: '2026-07-01', end: '2026-07-31' };

const tenant = vi.hoisted(() => ({
  now: null as null | Record<string, unknown>,
}));
const TENANT_NOW = {
  timezone: 'America/Los_Angeles',
  today: '2026-08-17',
  tomorrow: '2026-08-18',
  currentTime: '12:00',
  weekStart: '2026-08-16',
  weekEnd: '2026-08-22',
  monthBoundaries: MONTH,
};
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ tenantNow: tenant.now, settings: { enableBlockchainPayments: false } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }));

type Params = { start?: string; end?: string; all?: unknown };
type Call = { url: string; params: Params };

let calls: Call[];
let summaryAnswer: (params: Params) => Promise<unknown>;
let exportAnswer: () => Promise<unknown>;

const summaryOf = (params: Params, collected: number) => ({
  data: {
    success: true,
    data: {
      start: params.start ?? null,
      end: params.end ?? null,
      collected: { amount: collected, count: collected ? 1 : 0 },
      refunded: { amount: 0, count: 0 },
      net: collected,
      outstanding: 0,
      paidNotYetScheduled: 0,
      collectedByMethod: [],
    },
  },
});
const isAll = (p: Params) => String(p.all) === 'true';
const summaryCalls = () => calls.filter((c) => c.url === '/payments/period-summary').map((c) => c.params);
const exportCalls = () => calls.filter((c) => c.url === '/payments/export').map((c) => c.params);

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (ui: React.ReactElement, client = newClient()) =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </MemoryRouter>
  );
const chip = (name: RegExp) => screen.getByRole('button', { name });
const exportButton = () => screen.getByRole('button', { name: /export csv/i });
async function openPage(client?: QueryClient) {
  const view = wrap(<PaymentsPage />, client);
  await waitFor(() => expect(chip(/^this month$/i).className).toContain('bg-accent-soft'));
  return view;
}

beforeEach(() => {
  tenant.now = TENANT_NOW;
  calls = [];
  // All Time, this month, last month and anything else are all different
  // amounts, so a figure on screen says which request it came from.
  summaryAnswer = async (p) =>
    summaryOf(p, isAll(p) ? 98765 : p.start === MONTH.start ? 111 : p.start === LAST_MONTH.start ? 22 : 333);
  exportAnswer = async () => ({ data: 'Row Type,Date' });
  vi.spyOn(apiClient, 'get').mockImplementation(((url: string, config?: { params?: Params }) => {
    calls.push({ url, params: config?.params ?? {} });
    if (url === '/payments/period-summary') return summaryAnswer(config?.params ?? {});
    if (url === '/payments/export') return exportAnswer();
    return Promise.resolve({ data: { success: true, data: [] } });
  }) as typeof apiClient.get);
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

/** Catches the file the export hands to the browser. */
function catchDownloads(): string[] {
  const names: string[] = [];
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  return names;
}

describe('Payments page - All Time', () => {
  it('opens on This Month and does not ask for All Time, even with the students already loaded', async () => {
    const client = newClient();
    client.setQueryData(['students'], { data: [] });
    await openPage(client);
    await waitFor(() => expect(summaryCalls().length).toBeGreaterThan(0));

    expect(summaryCalls()).toContainEqual(MONTH);
    expect(summaryCalls().some(isAll)).toBe(false);
  });

  it('asks for all=true, never this month\'s dates, and shows those totals', async () => {
    await openPage();
    await waitFor(() => expect(summaryCalls()).toContainEqual(MONTH));
    calls = [];
    fireEvent.click(chip(/^all time$/i));

    await waitFor(() => expect(summaryCalls()).toHaveLength(1));
    const [params] = summaryCalls();
    expect(isAll(params)).toBe(true);
    expect(params.start).toBeUndefined();
    expect(params.end).toBeUndefined();
    expect((await screen.findAllByText('$98,765.00')).length).toBe(2); // Collected and Net
  });

  it('keeps All Time and dated answers apart: going back to This Month shows this month', async () => {
    await openPage();
    fireEvent.click(chip(/^all time$/i));
    await screen.findAllByText('$98,765.00');
    fireEvent.click(chip(/^this month$/i));

    await waitFor(() => expect(screen.queryByText('$98,765.00')).not.toBeInTheDocument());
    expect(screen.getAllByText('$111.00').length).toBe(3); // Collected, Net, and the calendar-month card
  });

  it('"Net collected this month" stays this month while All Time is selected', async () => {
    await openPage();
    fireEvent.click(chip(/^all time$/i));
    await screen.findAllByText('$98,765.00');

    const card = screen.getByText('Net collected this month').parentElement!;
    expect(card.textContent).toContain('$111.00');
  });

  it('exports with all=true as payments-all-time.csv', async () => {
    const names = catchDownloads();
    await openPage();
    fireEvent.click(chip(/^all time$/i));
    fireEvent.click(exportButton());

    await waitFor(() => expect(names).toEqual(['payments-all-time.csv']));
    expect(exportCalls()).toHaveLength(1);
    expect(isAll(exportCalls()[0])).toBe(true);
    expect(exportCalls()[0].start).toBeUndefined();
    expect(exportCalls()[0].end).toBeUndefined();
  });

  it('a dated export still sends its dates and names the file after them', async () => {
    const names = catchDownloads();
    await openPage();
    fireEvent.click(exportButton());

    await waitFor(() => expect(names).toEqual(['payments-2026-08-01-to-2026-08-31.csv']));
    expect(exportCalls()).toEqual([MONTH]);
  });

  it('shows an error toast when the export fails', async () => {
    const names = catchDownloads();
    exportAnswer = () => Promise.reject(new Error('Network Error'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPage();
    fireEvent.click(exportButton());

    expect(await screen.findByText(/could not export payments/i)).toBeInTheDocument();
    expect(names).toEqual([]);
  });
});

describe('Payments page - Custom', () => {
  async function openCustom() {
    await openPage();
    await waitFor(() => expect(summaryCalls()).toContainEqual(MONTH));
    calls = [];
    fireEvent.click(chip(/^custom$/i));
  }
  const setDate = (title: 'Start date' | 'End date', value: string) =>
    fireEvent.change(screen.getByTitle(title), { target: { value } });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

  it.each([
    ['no dates', null, null],
    ['only a start, after this month ends', '2026-09-10', null],
    ['only an end', null, '2026-08-05'],
  ])('%s: sends nothing, says what is missing, and turns Export off', async (_label, start, end) => {
    await openCustom();
    if (start) setDate('Start date', start);
    if (end) setDate('End date', end);
    fireEvent.click(exportButton());
    await settle();

    expect(summaryCalls()).toEqual([]);
    expect(exportCalls()).toEqual([]);
    expect(screen.getByText('Choose a start and end date')).toBeInTheDocument();
    expect(screen.queryByText(/^Collected( \(|$)/)).not.toBeInTheDocument();
    expect(exportButton()).toBeDisabled();
  });

  it('an end before the start: sends nothing for it, says so plainly, and turns Export off', async () => {
    await openCustom();
    setDate('Start date', '2026-08-20');
    setDate('End date', '2026-08-10');
    await settle();

    expect(summaryCalls()).toEqual([]);
    expect(screen.getByText('The end date is before the start date')).toBeInTheDocument();
    expect(exportButton()).toBeDisabled();
  });

  it('both dates: sends exactly those, and Export is on', async () => {
    await openCustom();
    setDate('Start date', '2026-03-01');
    setDate('End date', '2026-04-15');

    await waitFor(() => expect(summaryCalls()).toEqual([{ start: '2026-03-01', end: '2026-04-15' }]));
    expect((await screen.findAllByText('$333.00')).length).toBe(2);
    expect(exportButton()).toBeEnabled();
  });
});

describe('PaymentPeriodSummaryPanel - loading, failed and zero are three different things', () => {
  const thisMonth: DateRangeValue = { ...MONTH, preset: 'this_month' };
  const panel = () => wrap(<PaymentPeriodSummaryPanel range={thisMonth} onRangeChange={() => {}} />);

  it('while loading: dashes, no amounts', async () => {
    summaryAnswer = () => new Promise(() => {});
    const { container } = panel();
    await waitFor(() => expect(summaryCalls()).toHaveLength(1));

    expect(screen.getAllByText('—')).toHaveLength(5);
    expect(container.textContent).not.toContain('$');
  });

  it('before the school\'s dates are known: dashes, no amounts, no request', async () => {
    tenant.now = null;
    const { container } = wrap(<PaymentsPage />);
    await screen.findByText('Outstanding');

    expect(summaryCalls()).toEqual([]);
    expect(screen.getByText('Outstanding').parentElement!.textContent).toContain('—');
    expect(container.querySelector('button[title^="Export"]')).toBeDisabled();
  });

  it('when it fails: a message and Retry, never $0.00; Retry loads the real figures', async () => {
    summaryAnswer = () => Promise.reject(new Error('Network Error'));
    const { container } = panel();

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i);
    expect(container.textContent).not.toContain('$');

    summaryAnswer = async (p) => summaryOf(p, 111);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect((await screen.findAllByText('$111.00')).length).toBe(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a real zero shows $0.00', async () => {
    summaryAnswer = async (p) => summaryOf(p, 0);
    panel();
    expect((await screen.findAllByText('$0.00')).length).toBe(5);
  });
});
