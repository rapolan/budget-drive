import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { PaidToMeDialog } from '@/components/instructors/PaidToMeDialog';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { useLessonStatusActions } from '@/hooks/useLessonStatusActions';
import type { ApprovalRequest } from '@/api/approvals';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import type { Student as StudentRow } from '@/types';
import { btw, change, enrollment, fee, feeFlag, installSchool, minor, openAt, removeSchool, row, school, sent, writes } from '@/test/studentsPage';
import { ApprovalCard } from './Approvals';
import { StudentPage } from './Student';

/**
 * Clearing a fee works and says what happens (docs/ARCHITECTURE.md §72): what shows
 * a fee is right at once, a payment says that it doesn't clear one, and a gray
 * "Mark paid" says why.
 */
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const ID = 's-diego-fuentes';
const FLAGS = `GET /students/${ID}/fee-flags`;
const MARK = `POST /students/${ID}/fee-flags/mark-paid`;
const PAY = 'POST /payments';

type Flag = { id: string; amount: number; payee: 'school' | 'instructor'; reason: string; status: string; owedToName?: string };
let flags: Flag[] = [];
const flag = (over: Partial<Flag> = {}): Flag => ({ id: 'fee-1', amount: 50, payee: 'school', reason: 'No-show', status: 'outstanding', ...over });

/** The student's own row, as the server works it out from the fees. */
const work = () => {
  const open = flags.filter((f) => f.status === 'outstanding');
  const total = open.reduce((sum, f) => sum + f.amount, 0);
  change('Diego Fuentes', open.length ? fee(total, {}, open.map((f) => f.reason)) : { hasOutstandingFee: false, outstandingFeeAmount: '0', outstandingFeeReasons: [], reason: null, nextStep: null });
  school.fees[ID] = flags.map((f) => feeFlag(f.amount, { ...f, amount: f.amount.toFixed(2), createdAt: '2026-12-14T18:00:00.000Z' }));
};
const settle = (status: string, id?: string) => {
  flags = flags.map((f) => (!id || f.id === id ? { ...f, status } : f));
  work();
};
const withFees = (...now: Flag[]) => {
  flags = now;
  school.rows = [row('Diego Fuentes', { ...minor, ...btw(1, 3) })];
  school.enrollments[ID] = [enrollment()];
  work();
  school.answers[FLAGS] = () => school.fees[ID].filter((f) => (f as Flag).status === 'outstanding');
  for (const { id } of now) {
    school.after[`POST /fee-flags/${id}/waive`] = () => settle('waived', id);
  }
  school.after[MARK] = (body: { fees: { id: string }[] }) => body.fees.forEach(({ id }) => settle('paid', id));
  school.after[PAY] = (body: { amount: number }) => ({ id: 'p-1', amount: body.amount.toFixed(2), paymentMethod: 'cash' });
};

beforeEach(installSchool);
afterEach(() => {
  cleanup();
  removeSchool();
});

const press = async (target: HTMLElement) => {
  await act(async () => void fireEvent.click(target));
};
const twice = async (target: HTMLElement) => {
  act(() => {
    fireEvent.click(target);
    fireEvent.click(target);
  });
  await act(async () => new Promise((r) => setTimeout(r, 30)));
};
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

const openRecord = async () => {
  openAt({ '/students/:id': StudentPage }, `/students/${ID}`);
  await press(await screen.findByRole('button', { name: 'More actions for Diego Fuentes' }));
  await press(screen.getByRole('button', { name: school.role === 'staff' ? 'Full record' : 'Waive' }));
  const record = await screen.findByRole('dialog', { name: 'Full record of Diego Fuentes' });
  if (school.role === 'staff') await press(within(record).getByRole('button', { name: 'Progress' }));
  await within(record).findByText(/^Outstanding fee/);
  return within(record);
};
type Record = Awaited<ReturnType<typeof openRecord>>;
/** The fee's own box, not the bar above the tabs. */
const box = (record: Record) => within(record.getByText(/^Outstanding fees?$/).parentElement!);
/** In the window: how it was paid, and "Mark paid". */
const markIt = async (how: string) => {
  await press(await screen.findByLabelText(how));
  await press(screen.getByRole('button', { name: 'Mark paid' }));
};
const startWaive = async (record: Record) => {
  await press(box(record).getAllByRole('button', { name: 'Waive' })[0]);
  fireEvent.change(record.getByPlaceholderText(/first offense/), { target: { value: 'Goodwill' } });
  return record.getByRole('button', { name: 'Confirm Waive' });
};

const takePayment = async (role: string | undefined = 'owner', student: Partial<StudentRow> = {}) => {
  school.role = role as typeof school.role;
  render(
    <QueryClientProvider client={client()}>
      <MemoryRouter>
        <PaymentModal isOpen onClose={vi.fn()} student={{ ...(school.rows[0] as unknown as StudentRow), paymentSummary: { outstandingBalance: 200 }, ...student } as StudentRow} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await screen.findByPlaceholderText('0.00');
};
const settled = () => act(async () => new Promise((r) => setTimeout(r, 30)));
const amount = () => screen.getByPlaceholderText<HTMLInputElement>('0.00');

describe('A: after Waive and Record payment the open record and the page behind it are right at once', () => {
  for (const role of ['owner', 'admin'] as const) {
    it.each(['school', 'instructor'] as const)(`${role} waives a fee owed to the %s`, async (payee) => {
      school.role = role;
      withFees(flag({ payee }));
      const record = await openRecord();
      expect(record.getByText('Fee due')).toBeInTheDocument();
      await press(await startWaive(record));
      await waitFor(() => expect(record.queryByText('Fee due')).toBeNull());
      expect(record.queryByText(/outstanding fee/i)).toBeNull();
      expect(await record.findByText('Fee history')).toBeInTheDocument();
      // The page under it, while the record is still open.
      await waitFor(() => expect(screen.queryByText(/fee not paid/)).toBeNull());
      expect(sent('POST /fee-flags/fee-1/waive')).toEqual([{ reason: 'Goodwill' }]);
    });
  }

  it('a payment of a fee owed to the school', async () => {
    withFees(flag());
    const record = await openRecord();
    await press(record.getByRole('button', { name: 'Record payment' }));
    await markIt('Check');
    await waitFor(() => expect(record.queryByText('Fee due')).toBeNull());
    await waitFor(() => expect(screen.queryByText(/fee not paid/)).toBeNull());
    expect(sent(MARK)).toEqual([{ fees: [{ id: 'fee-1', method: 'check', paidOn: expect.stringMatching(/^2026-/) }] }]);
  });

  it('"Record payment" beside one of two: that one only, with nothing to choose', async () => {
    withFees(flag(), flag({ id: 'fee-2', amount: 40 }));
    const record = await openRecord();
    await press(record.getAllByRole('button', { name: 'Record payment' })[1]);
    expect(await screen.findByText('$40 no-show, Dec 14')).toBeInTheDocument();
    expect(screen.queryByText('Which fee was paid?')).toBeNull();
    await markIt('Zelle');
    await waitFor(() => expect(flags.map((f) => f.status)).toEqual(['outstanding', 'paid']));
    await waitFor(() => expect(record.getByText('Fee due').closest('[title]')).toHaveAttribute('title', 'Outstanding fee: $50.00'));
  });

  it('"Mark Paid" in the record', async () => {
    withFees(flag());
    const record = await openRecord();
    await press(record.getByRole('button', { name: 'Mark Paid' }));
    await markIt('Cash');
    await waitFor(() => expect(record.queryByText('Fee due')).toBeNull());
  });

  it('two fees, one waived: "Fee due" stays, with what is left', async () => {
    withFees(flag(), flag({ id: 'fee-2', amount: 40, payee: 'instructor', reason: 'Late cancellation' }));
    const record = await openRecord();
    expect(record.getByText('Fee due').closest('[title]')).toHaveAttribute('title', 'Outstanding fee: $90.00');
    await press(await startWaive(record));
    await waitFor(() => expect(record.getByText('Fee due').closest('[title]')).toHaveAttribute('title', 'Outstanding fee: $40.00'));
    expect(record.getByText(/1 outstanding fee/)).toHaveTextContent('($40.00)');
  });

  it('a waive that fails says so, and keeps the reason and the fee', async () => {
    withFees(flag());
    school.fail['POST /fee-flags/fee-1/waive'] = 500;
    const record = await openRecord();
    await press(await startWaive(record));
    expect(await record.findByRole('alert')).toHaveTextContent('Refused 500');
    expect(record.getByPlaceholderText(/first offense/)).toHaveValue('Goodwill');
    expect(record.getByText('Fee due')).toBeInTheDocument();
  });

  it('a payment of a fee that fails says so', async () => {
    withFees(flag());
    school.fail[MARK] = 500;
    const record = await openRecord();
    await press(record.getByRole('button', { name: 'Record payment' }));
    await markIt('Cash');
    expect(await screen.findByRole('alert')).toHaveTextContent('Refused 500');
    expect(record.getByText('Fee due')).toBeInTheDocument();
  });

  it('a double press waives once and records once', async () => {
    withFees(flag(), flag({ id: 'fee-2' }));
    const record = await openRecord();
    await twice(await startWaive(record));
    await twice(record.getAllByRole('button', { name: 'Record payment' })[0]);
    await press(await screen.findByLabelText('Cash'));
    await twice(screen.getByRole('button', { name: 'Mark paid' }));
    expect(writes()).toEqual(['POST /fee-flags/fee-1/waive', MARK]);
  });

  it('staff ask: nothing is cleared until it is approved', async () => {
    school.role = 'staff';
    withFees(flag());
    const record = await openRecord();
    await press(record.getByRole('button', { name: 'Request waiver' }));
    fireEvent.change(record.getByPlaceholderText(/first offense/), { target: { value: 'Goodwill' } });
    await press(record.getByRole('button', { name: 'Ask to waive' }));
    expect(await record.findByText('Waiver requested')).toBeInTheDocument();
    expect(writes()).toEqual(['POST /approvals']);
    expect(record.getByText('Fee due')).toBeInTheDocument();
  });
});

describe('A: every place that clears a fee tells everything that shows one', () => {
  // The student page and record, the list and Home, Payments, the balance, the
  // booking form, the fee's window, requests, and the instructor's own pages.
  const SHOWN = [
    ['students'], ['students', ID, 'overview'], ['students', ID, 'detail'], ['fee-flags', 'student', ID], ['fee-flags', 'student', ID, 'history'],
    ['payments'], ['payments', 'who-owes-you'], ['payments', 'student', ID], ['payment-status', 'btw-1'], ['payment-quick-amounts', ID],
    ['close-out-preview', ID], ['approvals', 'summary'], ['instructor-fee-flags', 'i-dana'], ['fees-to-collect', 'i-dana', '2026-12-24'], ['instructor-students', 'i-dana', 'active'],
  ];
  const shown = async (what: React.ReactNode) => {
    const queries = client();
    for (const key of SHOWN) queries.setQueryData(key, { data: [] });
    render(<QueryClientProvider client={queries}><MemoryRouter>{what}</MemoryRouter></QueryClientProvider>);
    await settled();
    return () => SHOWN.filter((key) => {
      const query = queries.getQueryCache().find({ queryKey: key, exact: true })!;
      // On the screen: loaded again already.
      return !query.state.isInvalidated && query.state.dataUpdateCount < 2;
    });
  };
  const request = { id: 'r-1', requestType: 'fee_waiver', status: 'pending', amount: 50, studentName: 'Diego Fuentes', requestedByName: 'Sam Staff', requestedOn: '2026-12-20', details: {} } as unknown as ApprovalRequest;
  const Correct = () => {
    const { markLesson } = useLessonStatusActions();
    return <button type="button" onClick={() => void markLesson('complete', 'l-1', true, true)}>Correct</button>;
  };
  const mine = { id: 'fee-1', studentId: ID, studentName: 'Diego Fuentes', amount: 50, kind: 'no_show', lessonDate: '2026-12-14', status: 'outstanding' } as FeeFlagForInstructor;

  it.each<[string, React.ReactNode, string[]]>([
    ['Mark paid', <MarkFeesPaidDialog key="m" studentId={ID} studentName="Diego Fuentes" onClose={vi.fn()} />, ['Cash', 'Mark paid']],
    ['an approved request', <ApprovalCard key="a" request={request} canDecide />, ['Approve']],
    ['a corrected lesson', <Correct key="c" />, ['Correct']],
    ['"Paid to me"', <PaidToMeDialog key="p" flag={mine} today="2026-12-24" onClose={vi.fn()} />, ['Cash', 'Mark paid to me']],
  ])('%s', async (_name, what, presses) => {
    withFees(flag());
    const stale = await shown(what);
    for (const name of presses) await press(name === 'Cash' ? screen.getByLabelText(name) : screen.getByRole('button', { name }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    await waitFor(() => expect(stale()).toEqual([]));
  });
});

describe('B: Record Payment says that it does not clear a fee', () => {
  const NOTICE = /also has/;

  it.each<[string, Flag[], string, string]>([
    ['owed to the school', [flag()], "Diego also has an unpaid $50 no-show fee. This payment doesn't clear it.", 'See fee'],
    ['owed to the instructor', [flag({ payee: 'instructor' })], "Diego also has an unpaid $50 no-show fee owed to Maria Lopez. This payment doesn't clear it.", 'See fee'],
    ['a late cancellation with cents', [flag({ amount: 37.5, reason: 'Late cancellation' })], "Diego also has an unpaid $37.50 late-cancellation fee. This payment doesn't clear it.", 'See fee'],
    ['two, to the school', [flag(), flag({ id: 'fee-2', amount: 40 })], "Diego also has 2 unpaid fees, $90 in total. This payment doesn't clear them.", 'See fees'],
    ['two, to the instructor', [flag({ payee: 'instructor' }), flag({ id: 'fee-2', payee: 'instructor' })], "Diego also has 2 unpaid fees owed to Maria Lopez, $100 in total. This payment doesn't clear them.", 'See fees'],
    ['two, one to each', [flag({ payee: 'instructor' }), flag({ id: 'fee-2', amount: 40 })], "Diego also has 2 unpaid fees, $90 in total, $50 of it owed to Maria Lopez. This payment doesn't clear them.", 'See fees'],
    ['two, to two instructors', [flag({ payee: 'instructor' }), flag({ id: 'fee-2', amount: 40, payee: 'instructor', owedToName: 'Tom Webb' })], "Diego also has 2 unpaid fees, $90 in total, $50 of it owed to Maria Lopez and $40 of it owed to Tom Webb. This payment doesn't clear them.", 'See fees'],
  ])('%s', async (_name, now, words, button) => {
    withFees(...now);
    await takePayment();
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
  });

  it('nothing without an unpaid fee', async () => {
    withFees(flag({ status: 'waived' }));
    await takePayment();
    await settled();
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it.each(['owner', 'admin', 'staff'])('%s sees it, and can open the fee', async (role) => {
    withFees(flag());
    await takePayment(role);
    await press(await screen.findByRole('button', { name: 'See fee' }));
    expect(await screen.findByRole('dialog', { name: 'Mark fees paid' })).toBeInTheDocument();
  });
  it('a viewer may see a fee, but not mark it', async () => {
    withFees(flag());
    await takePayment('viewer');
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'See fee' })).toBeNull();
  });
  it.each(['instructor', undefined])('%s: no notice, and nothing is asked for', async (role) => {
    withFees(flag());
    await takePayment(role ?? 'nobody');
    await settled();
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(school.calls.map((c) => c.call)).not.toContain(FLAGS);
  });

  it('"See fee" opens over it: what was typed stays, and "Not yet" comes back to it', async () => {
    withFees(flag({ payee: 'instructor' }));
    await takePayment();
    fireEvent.change(amount(), { target: { value: '75' } });
    await press(screen.getByRole('button', { name: 'Zelle' }));
    await press(await screen.findByRole('button', { name: 'See fee' }));
    await press(within(await screen.findByRole('dialog', { name: 'Mark fees paid' })).getByRole('button', { name: 'Not yet' }));
    expect(amount()).toHaveValue(75);
    expect(screen.getByRole('button', { name: 'Zelle' })).toHaveAttribute('aria-pressed', 'true');
    expect(writes()).toEqual([]);
  });

  it('marked paid from there: the notice goes, what was typed stays, and the balance is the new one', async () => {
    withFees(flag());
    await takePayment();
    change('Diego Fuentes', { paymentSummary: { outstandingBalance: 150 } });
    fireEvent.change(amount(), { target: { value: '75' } });
    expect(screen.getByText('$125.00')).toBeInTheDocument();
    await press(await screen.findByRole('button', { name: 'See fee' }));
    const window = within(await screen.findByRole('dialog', { name: 'Mark fees paid' }));
    await press(await window.findByLabelText('Cash'));
    await twice(window.getByRole('button', { name: 'Mark paid' }));
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
    expect(writes()).toEqual([MARK]);
    expect(amount()).toHaveValue(75);
    expect(await screen.findByText('$75.00')).toBeInTheDocument();
  });

  it('a save of the fee that fails says so, and the notice stays', async () => {
    withFees(flag());
    school.fail[MARK] = 500;
    await takePayment();
    await press(await screen.findByRole('button', { name: 'See fee' }));
    const window = within(await screen.findByRole('dialog', { name: 'Mark fees paid' }));
    await press(await window.findByLabelText('Cash'));
    await press(window.getByRole('button', { name: 'Mark paid' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Refused 500');
    await press(screen.getByRole('button', { name: 'Not yet' }));
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });

  it('the payment itself clears nothing', async () => {
    withFees(flag());
    await takePayment();
    await screen.findByText(NOTICE);
    fireEvent.change(amount(), { target: { value: '50' } });
    await press(screen.getByRole('button', { name: 'Cash' }));
    await press(screen.getByRole('button', { name: 'Record Payment' }));
    await screen.findByRole('button', { name: 'Done' });
    expect(writes()).toEqual([PAY]);
    expect(flags[0].status).toBe('outstanding');
  });
});

describe('C: a gray "Mark paid" says why', () => {
  const show = () => render(<QueryClientProvider client={client()}><MemoryRouter><MarkFeesPaidDialog studentId={ID} studentName="Diego Fuentes" onClose={vi.fn()} /></MemoryRouter></QueryClientProvider>);
  const button = () => screen.getByRole('button', { name: 'Mark paid' });

  it('owed to the instructor: "Choose how it was paid.", for a screen reader too, until it is chosen', async () => {
    withFees(flag({ payee: 'instructor' }));
    show();
    await screen.findByText('How was it paid?');
    for (const choice of screen.getAllByRole('radio')) expect(choice).not.toBeChecked();
    expect(button()).toBeDisabled();
    expect(button()).toHaveAccessibleDescription('Choose how it was paid.');
    await press(screen.getByLabelText('Zelle'));
    expect(button()).toBeEnabled();
    expect(button()).not.toHaveAccessibleDescription();
    expect(screen.queryByText('Choose how it was paid.')).toBeNull();
  });

  it('chosen, but without a date', async () => {
    withFees(flag({ payee: 'instructor' }));
    show();
    await press(await screen.findByLabelText('Cash'));
    fireEvent.change(screen.getByLabelText('Date paid'), { target: { value: '' } });
    expect(button()).toBeDisabled();
    expect(button()).toHaveAccessibleDescription('Choose the date it was paid.');
  });

  it('owed to the school: asked as well, with nothing chosen beforehand', async () => {
    withFees(flag());
    show();
    await screen.findByText('How was it paid?');
    for (const choice of screen.getAllByRole('radio')) expect(choice).not.toBeChecked();
    expect(button()).toBeDisabled();
    expect(button()).toHaveAccessibleDescription('Choose how it was paid.');
  });

  it('two fees: which one, then how, then the date', async () => {
    withFees(flag(), flag({ id: 'fee-2' }));
    show();
    const [first] = await screen.findAllByRole('checkbox');
    expect(button()).toHaveAccessibleDescription('Choose which fee was paid.');
    expect(screen.queryByRole('radio')).toBeNull();
    await press(first);
    expect(button()).toHaveAccessibleDescription('Choose how it was paid.');
    await press(screen.getByLabelText('Cash'));
    expect(button()).toBeEnabled();
    await press(first);
    expect(button()).toHaveAccessibleDescription('Choose which fee was paid.');
  });

  it('fees that did not load are not "no outstanding fees"', async () => {
    withFees(flag());
    school.fail[FLAGS] = 500;
    show();
    expect(await screen.findByText("Couldn't load the fees.")).toBeInTheDocument();
    expect(screen.queryByText(/has no outstanding fees/)).toBeNull();
    school.fail = {};
    await press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('How was it paid?')).toBeInTheDocument();
  });
});
