import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { apiClient } from '@/api/client';
import { paymentsServer, screenIs, TENANT_NOW } from '@/test/paymentsServer';
import { ByInstructorPage } from './ByInstructor';
import { PaymentPage } from './Payment';
import { PaymentsPage } from './Payments';

// The Payments page, one payment and By instructor (docs/ARCHITECTURE.md §136).
const state = vi.hoisted(() => ({ role: 'owner', now: null as unknown }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: state.role } }) }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ tenantNow: state.now, settings: {} }) }));

let server: ReturnType<typeof paymentsServer>;
beforeEach(() => {
  state.role = 'owner';
  state.now = TENANT_NOW;
  server = paymentsServer();
  screenIs(true);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const Where = () => {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname + search}</p>;
};
const where = () => screen.getByTestId('where').textContent;
// Each time a place of its own: what was typed in another test isn't kept (§111).
let places = 0;
const open = (path = '/payments') =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[{ pathname: path.split('?')[0], search: path.includes('?') ? `?${path.split('?')[1]}` : '', key: `place-${(places += 1)}` }]}>
        <Where />
        <main>
          <Routes>
            <Route path="/payments" element={<PaymentsPage />} />
            <Route path="/payments/by-instructor" element={<ByInstructorPage />} />
            <Route path="/payments/:id" element={<PaymentPage />} />
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </main>
      </MemoryRouter>
    </QueryClientProvider>
  );
const list = (name: string) => screen.findByRole('region', { name });
const words = (element: HTMLElement) => element.textContent!.replace(/\s+/g, ' ');
const menu = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  const rows = within(await screen.findByRole('dialog')).getAllByRole('button').map((row) => row.textContent).filter(Boolean);
  return rows;
};
const pick = (name: string) => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
const shut = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

describe('the three cards', () => {
  const cards = () => screen.findByRole('list', { name: 'Payments in numbers' });

  it("show the period summary's own net, and what is paid ahead", async () => {
    open();
    await waitFor(async () => expect(words(await cards())).toContain('$1,770'));
    await waitFor(async () => expect(words(await cards())).toContain('9 students'));
    const text = words(await cards());
    expect(text).toContain('$200');
    expect(text).toContain('2 payments');
    expect(text).toContain('$3,935');
    expect(text).toContain('$125 refunded or voided');
    expect(server.asked('/payments/period-summary')).toContainEqual({ start: '2026-12-31', end: '2026-12-31' });
    expect(server.asked('/payments/period-summary')).toContainEqual({ start: '2026-12-01', end: '2026-12-31' });
  });

  it('say that they did not load, and never $0; Try again loads them', async () => {
    server.fail('/payments/period-summary');
    open();
    expect(await screen.findByText(/Some of the numbers/)).toBeInTheDocument();
    expect(words(await cards())).not.toMatch(/\$/);
    server.works('/payments/period-summary');
    fireEvent.click(within(screen.getByText(/Some of the numbers/).closest('div')!.parentElement!).getByRole('button', { name: /try again/i }));
    await waitFor(async () => expect(words(await cards())).toContain('$3,935'));
  });

  it('one that fails leaves the others; while loading there is no amount', async () => {
    state.now = null;
    open();
    expect(words(await cards())).not.toMatch(/\$/);
    expect(server.asked('/payments/period-summary')).toEqual([]);
  });
});

describe('Payments tab', () => {
  it("is first, by the school's own day, with the day's total; a refund and a void are lines with minus and the word", async () => {
    open();
    const today = await list('Today');
    expect(screen.getByRole('tab', { name: 'Payments' })).toHaveAttribute('aria-selected', 'true');
    expect(within(today).getByRole('heading')).toHaveTextContent('Today $25');
    const [paid, refund] = within(today).getAllByRole('link');
    expect(words(paid)).toMatch(/2:10 PM.*Ava Kim.*Cash.*BDP-AAAA000001.*Sam Owner.*\$150/);
    expect(words(refund)).toMatch(/Ben Ray.*Refund, cash.*−\$125/);
    const yesterday = await list('Yesterday');
    expect(within(yesterday).getByRole('heading')).toHaveTextContent('Yesterday −$70');
    expect(words(within(yesterday).getByRole('link'))).toMatch(/Cleo Diaz.*Voided, wrong student.*−\$70/);
    const sunday = await list('Sunday, Dec 27');
    expect(within(sunday).getByRole('heading')).toHaveTextContent('$0');
    expect(words(within(sunday).getByRole('link'))).toMatch(/Pending, check.*\$85/);
  });

  it('a line leads to the page of its payment', async () => {
    open();
    fireEvent.click((await screen.findAllByRole('link', { name: /Ava Kim/ }))[0]);
    expect(where()).toBe('/payments/p-1');
  });

  it('asks for this month, and for all=true, never with dates, when All time is chosen', async () => {
    open();
    await list('Today');
    expect(server.asked('/payments/lines')).toEqual([{ start: '2026-12-01', end: '2026-12-31', page: 1 }]);
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'all' } });
    await waitFor(() => expect(server.asked('/payments/lines')[1]).toMatchObject({ all: true }));
    expect(server.asked('/payments/lines')[1]).not.toHaveProperty('start');
    expect(await screen.findByText(/^All time: \$9,300.00 collected, \$300.00 refunded or voided, \$9,000.00 kept\.$/)).toBeInTheDocument();
  });

  it('compares this month with the one before', async () => {
    open();
    expect(await screen.findByText(/Last month \$3,000.00, so \$935.00 more now/)).toBeInTheDocument();
  });

  it('searches by name or receipt and by method, from the first page again', async () => {
    open();
    await list('Today');
    fireEvent.change(screen.getByPlaceholderText('Name or receipt'), { target: { value: ' BDP-AAAA ' } });
    await waitFor(() => expect(server.asked('/payments/lines').pop()).toMatchObject({ search: 'BDP-AAAA', page: 1 }));
    fireEvent.change(screen.getByLabelText('Method'), { target: { value: 'zelle' } });
    await waitFor(() => expect(server.asked('/payments/lines').pop()).toMatchObject({ search: 'BDP-AAAA', method: 'zelle', page: 1 }));
  });

  it('chosen dates: nothing is asked and Export is off until both are there, in the right order', async () => {
    open();
    await list('Today');
    const before = server.calls.length;
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'custom' } });
    // It starts from the month's own days.
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled());
    expect(screen.queryAllByRole('link', { name: /Ava Kim/ })).toEqual([]);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-05' } });
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
    expect(server.calls.slice(before).filter((c) => c.params.end === '2026-12-05')).toEqual([]);
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-15' } });
    await waitFor(() => expect(server.asked('/payments/lines').pop()).toMatchObject({ start: '2026-12-10', end: '2026-12-15' }));
  });

  it('a list that fails says so, with Try again, and is never empty', async () => {
    server.fail('/payments/lines');
    open();
    expect(await screen.findByText(/^The payments/)).toBeInTheDocument();
    expect(screen.queryByText(/No payments/)).toBeNull();
    server.works('/payments/lines');
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await list('Today')).toBeInTheDocument();
  });

  it('turns the page', async () => {
    server.answers['/payments/lines'] = (p) => ({ success: true, data: [], pagination: { page: p.page, limit: 50, total: 120, totalPages: 3 }, ...(p.page ? { data: [{ ...JSON.parse(JSON.stringify(FIRST)) }] } : {}) });
    open();
    expect(await screen.findByText('1 to 50 of 120')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(server.asked('/payments/lines').pop()).toMatchObject({ page: 2 }));
    expect(await screen.findByText('51 to 100 of 120')).toBeInTheDocument();
  });

  it('How they paid: by method, before refunds', async () => {
    open();
    await list('Today');
    fireEvent.click(screen.getByRole('button', { name: 'How they paid' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(words(dialog)).toMatch(/This month.*Cash.*\$500.00, 2 payments.*Zelle.*\$125.00, 1 payment/));
    expect(words(dialog)).toContain('Collected $4,060.00. $125.00 was refunded or voided');
  });

  it.each([['this_month', 'payments-2026-12-01-to-2026-12-31.csv', { start: '2026-12-01', end: '2026-12-31' }], ['all', 'payments-all-time.csv', { all: true }]])(
    'Export of %s is the same file as before', async (period, file, params) => {
      const names: string[] = [];
      URL.createObjectURL = vi.fn(() => 'blob:made-up');
      URL.revokeObjectURL = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        names.push(this.download);
      });
      open();
      await list('Today');
      fireEvent.change(screen.getByLabelText('Period'), { target: { value: period } });
      fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      await waitFor(() => expect(names).toEqual([file]));
      expect(server.asked('/payments/export')).toEqual([params]);
    });

  it('says so when the export fails', async () => {
    server.fail('/payments/export');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    open();
    await list('Today');
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByText('Could not export payments')).toBeInTheDocument();
  });

  it('By instructor is for owner and admin', async () => {
    state.role = 'staff';
    open();
    await list('Today');
    expect(screen.queryByRole('button', { name: 'By instructor' })).toBeNull();
    cleanup();
    state.role = 'admin';
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'By instructor' }));
    expect(where()).toBe('/payments/by-instructor');
  });
});
const FIRST = { id: 'l1', kind: 'payment', paymentId: 'p-1', day: '2026-12-31', time: '14:10', studentId: 's-1', studentName: 'Ava Kim', amount: '150.00', shownAmount: '150.00', status: 'confirmed', method: 'cash', reasonCode: null, feeKind: null, receiptNumber: 'BDP-AAAA000001', byName: null, dayTotal: '150.00' };

describe('Students tab', () => {
  it('says what each one owes or paid ahead, with the counts', async () => {
    open('/payments?tab=students');
    const rows = within(await screen.findByRole('list', { name: 'Students' })).getAllByRole('listitem').map(words);
    expect(rows[0]).toMatch(/Ava Kim.*Last paid \$150 today.*Paid \$150 of \$600.*Partly paid.*Owes \$450/);
    expect(rows[1]).toMatch(/Ben Ray.*Last paid \$750 on Dec 21.*\$150 ahead/);
    expect(rows[2]).toMatch(/Cleo Diaz.*Dropped\. Nothing paid yet.*Written off/);
    expect(['All 61', 'Owes 15', 'Paid ahead 9'].map((name) => screen.getByRole('button', { name }).getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    fireEvent.click(screen.getByRole('button', { name: 'Paid ahead 9' }));
    await waitFor(() => expect(server.asked('/payments/students').pop()).toMatchObject({ show: 'ahead', sort: 'owes_most', page: 1 }));
    fireEvent.change(screen.getByPlaceholderText('Student or parent'), { target: { value: 'kim' } });
    await waitFor(() => expect(server.asked('/payments/students').pop()).toMatchObject({ show: 'ahead', search: 'kim' }));
  });

  it('the "…" has what the old row had', async () => {
    open('/payments?tab=students');
    expect(await menu('Ava Kim')).toEqual(['Take a payment', 'Payment history', 'Open student']);
    pick('Open student');
    expect(where()).toBe('/students/s-1');
  });

  it("a student who can't be loaded: a message, and no window", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.fail('/students/s-1');
    open('/payments?tab=students');
    await menu('Ava Kim');
    pick('Payment history');
    expect(await screen.findByText('Could not load this student')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Owed tab', () => {
  it('has the four lists, each with its sum', async () => {
    open('/payments?tab=owed');
    expect(words(within(await list('Had a lesson')).getByRole('heading'))).toBe('Had a lesson 2 students, $250');
    expect(words(await list('Had a lesson'))).toMatch(/Lesson on Dec 26, nothing paid yet.*Dropped \(.*\), last paid \$50 on Dec 20.*61 days or more/);
    expect(words(within(await list('Not started yet')).getByRole('heading'))).toBe('Not started yet 1 student, $295');
    expect(words(await list('You owe them'))).toMatch(/1 student, \$200.*Hal Orr.*Dropped, has credit.*Refund/);
    expect(screen.getByText(/3 students owe \$545 for lessons and courses/)).toBeInTheDocument();
  });

  it("an instructor's fee is never added to the school's money", async () => {
    open('/payments?tab=owed');
    const fees = await list('Unpaid fees');
    expect(words(within(fees).getByRole('heading'))).toBe('Unpaid fees 2, $25 for the school, $50 for instructors');
    expect(words(fees)).not.toContain('$75');
    const [instructors, schools] = within(fees).getAllByRole('listitem').map(words);
    expect(instructors).toMatch(/Dan Poe.*Dec 21.*for Marcus Lee.*\$50/);
    expect(schools).toMatch(/Fay Moss.*Dec 18.*for the school.*\$25/);
  });

  it('an owner drops, writes off, refunds and waives', async () => {
    open('/payments?tab=owed');
    expect(await menu('Ava Kim')).toEqual(['Take a payment', 'Payment history', 'Open student', 'Drop student']);
    shut();
    expect(await menu('Eve Long')).toEqual(['Take a payment', 'Payment history', 'Open student', 'Write off']);
    shut();
    expect(await menu('Hal Orr')).toEqual(['Refund credit', 'Payment history', 'Open student']);
    shut();
    expect(await menu('Dan Poe')).toEqual(['Payment history', 'Open student', 'Waive']);
  });

  it('waiving needs a reason and sends it', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { success: true, data: {} } });
    open('/payments?tab=owed');
    await menu('Dan Poe');
    pick('Waive');
    const dialog = await screen.findByRole('dialog');
    expect(words(dialog)).toMatch(/\$50, owed to Marcus Lee/);
    expect(within(dialog).getByRole('button', { name: 'Waive' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason for waiving'), { target: { value: 'first time' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Waive' }));
    await waitFor(() => expect(post.mock.calls.map(([url, body]) => [url, body])).toEqual([['/fee-flags/f-1/waive', { reason: 'first time' }]]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it("staff: no drop, write off or refund; they ask to waive a fee of the school's, and not an instructor's", async () => {
    state.role = 'staff';
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { success: true, data: {} } });
    open('/payments?tab=owed');
    expect(await menu('Ava Kim')).toEqual(['Take a payment', 'Payment history', 'Open student']);
    shut();
    expect(await menu('Dan Poe')).toEqual(['Payment history', 'Open student']);
    shut();
    expect(within(await list('You owe them')).queryByRole('button', { name: /^Refund/ })).toBeNull();
    expect(await menu('Fay Moss')).toEqual(['Payment history', 'Open student', 'Ask to waive']);
    pick('Ask to waive');
    fireEvent.change(await screen.findByLabelText('Reason for waiving'), { target: { value: 'was ill' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask to waive' }));
    expect(await screen.findByText(/An owner or admin decides/)).toBeInTheDocument();
    expect(post.mock.calls).toHaveLength(1);
    expect(JSON.stringify(post.mock.calls[0])).toMatch(/fee_waiver.*was ill/);
  });

  it('one list that fails says so; the others stay, and there is no total', async () => {
    server.fail('/payments/not-started');
    open('/payments?tab=owed');
    expect(await list('Had a lesson')).toBeInTheDocument();
    expect(await screen.findByText(/^Not started yet/)).toHaveTextContent(/load/);
    expect(screen.queryByText(/for lessons and courses/)).toBeNull();
  });

  it('the address keeps the tab', async () => {
    open();
    tab('Owed');
    expect(where()).toBe('/payments?tab=owed');
    tab('Payments');
    expect(where()).toBe('/payments');
  });
});

describe('one payment', () => {
  it('says what is on record and what happened to it', async () => {
    open('/payments/p-1');
    expect(await screen.findByText('$125 refunded, $325 kept')).toBeInTheDocument();
    for (const [name, value] of [['Student', 'Ava Kim'], ['Date', 'Dec 12'], ['Method', 'Card'], ['Receipt', 'BDP-AAAA000001'], ['For', 'Driving lessons']]) {
      expect(screen.getByText(name, { selector: 'dt' }).nextElementSibling).toHaveTextContent(new RegExp(value, 'i'));
    }
    const history = within(screen.getByRole('region', { name: 'History' })).getAllByRole('listitem').map(words);
    expect(history[0]).toMatch(/^Recorded, \$450 by card ?Dec 12, 10:20 AM, by Riley Desk$/i);
    expect(history[1]).toMatch(/^Refunded, \$125 by cash ?Dec 28, 4:20 PM, by Sam Owner: lesson not needed$/);
  });

  it('leaves out what nobody wrote down', async () => {
    const { PAYMENT } = await import('@/test/paymentsServer');
    server.answers['/payments/p-1/details'] = () => ({ success: true, data: { ...PAYMENT, recordedByName: null, adjustments: [], netPaid: '450.00', displayStatus: 'confirmed' } });
    open('/payments/p-1');
    const row = words(within(await screen.findByRole('region', { name: 'History' })).getByRole('listitem'));
    expect(row).toMatch(/10:20 AM$/);
    expect(screen.queryByText('Note')).toBeNull();
    expect(screen.queryByText('Reference')).toBeNull();
  });

  it('a correction: both payments lead to each other', async () => {
    const { PAYMENT } = await import('@/test/paymentsServer');
    server.answers['/payments/p-1/details'] = () => ({ success: true, data: { ...PAYMENT, netPaid: '0', displayStatus: 'voided', correctedBy: { id: 'p-9', amount: '430.00', date: '2026-12-12' },
      adjustments: [{ ...PAYMENT.adjustments[0], adjustmentType: 'void', amount: '450.00', reasonCode: 'entered_in_error', note: 'Corrected: typing mistake', refundMethod: null }] } });
    open('/payments/p-1');
    expect(await screen.findByText('Voided and corrected')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'a new one of $430' })).toHaveAttribute('href', '/payments/p-9');
    expect(words(screen.getByRole('region', { name: 'History' }))).toContain('by Sam Owner: typing mistake');
    expect(screen.queryByRole('button', { name: /refund/i })).toBeNull();
  });

  it.each([
    ['owner', 'Refund or void', ['Refund', 'Void']],
    ['staff', 'Ask to refund or void', ['Ask to refund', 'Ask to void']],
  ])('%s: %s, and no correction once something was refunded', async (role, button, rows) => {
    state.role = role;
    open('/payments/p-1');
    fireEvent.click(await screen.findByRole('button', { name: button }));
    const dialog = await screen.findByRole('dialog');
    for (const name of rows) expect(within(dialog).getByText(name)).toBeInTheDocument();
    expect(within(dialog).queryByText(/correct$/i)).toBeNull();
  });

  it('one that is not there, and one that fails, are two things', async () => {
    server.fail('/payments/p-1/details', 404);
    open('/payments/p-1');
    expect(await screen.findByText('There is no payment here.')).toBeInTheDocument();
    cleanup();
    server.fail('/payments/p-1/details', 500);
    open('/payments/p-1');
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

describe('By instructor', () => {
  it('shows a month, and turns to the one before, never to the next after this one', async () => {
    open('/payments/by-instructor');
    expect(await screen.findByText('December 2026')).toBeInTheDocument();
    const rows = (await screen.findAllByRole('row')).map(words);
    expect(rows[1]).toMatch(/Marcus Lee.*24.*46\.5.*\$2,210/);
    expect(rows[3]).toMatch(/Together.*25.*48\.5.*\$2,355\.50/);
    expect(screen.getByText('Lesson value is the price of lessons taught. It is not the money received, and not what instructors are paid.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(await screen.findByText('November 2026')).toBeInTheDocument();
    await waitFor(() => expect(server.asked('/payments/by-instructor').pop()).toEqual({ start: '2026-11-01', end: '2026-11-30' }));
  });

  it('all time and chosen dates, as the page before it had', async () => {
    open('/payments/by-instructor?month=2030-01');
    expect(await screen.findByText('December 2026')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Which lessons'), { target: { value: 'all' } });
    await waitFor(() => expect(server.asked('/payments/by-instructor').pop()).toEqual({ all: true }));
    fireEvent.change(screen.getByLabelText('Which lessons'), { target: { value: 'custom' } });
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: '2026-10-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-31' } });
    await waitFor(() => expect(server.asked('/payments/by-instructor').pop()).toEqual({ start: '2026-10-01', end: '2026-10-31' }));
  });
});

describe('on a phone', () => {
  it('a round button takes a payment, and Export stays', async () => {
    screenIs(false);
    open();
    await list('Today');
    expect(screen.getByRole('button', { name: 'Take a payment' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeEnabled();
    expect(words(screen.getAllByRole('link', { name: /Ben Ray/ })[0])).toContain('Refund, cash, 11:00 AM');
  });
});
