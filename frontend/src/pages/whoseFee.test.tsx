// The office reads whose fee it is (docs/ARCHITECTURE.md §72): "owed to Maria Lopez", over a fake server.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { btw, enrollment, fee, feeFlag, installSchool, minor, openAt, removeSchool, row, school } from '@/test/studentsPage';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { ApprovalCard } from './Approvals';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';
import type { ApprovalRequest } from '@/api/approvals';
import { paymentLeavesFees, staysUnpaid, waiveLabel } from '@/utils/lessonFees';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const ID = 's-ava-mitchell';
type Fee = { amount: number; owner: string | null; reason?: string; status?: string };
const maria: Fee = { amount: 50, owner: 'Maria Lopez' };
const tom: Fee = { amount: 40, owner: 'Tom Webb', reason: 'Late cancellation' };
const schools: Fee = { amount: 30, owner: null };

/** Ava with these fees, everywhere the server sends them. */
const withFees = (...fees: Fee[]) => {
  const open = fees.filter((f) => !f.status);
  const total = open.reduce((sum, f) => sum + f.amount, 0);
  school.rows = [row('Ava Mitchell', { ...minor, ...btw(1, 3), ...(open.length ? { ...fee(total, {}, open.map((f) => f.reason ?? 'No-show')), outstandingFeeOwedTo: open.map((f) => f.owner) } : {}) })];
  school.enrollments[ID] = [enrollment()];
  school.fees[ID] = fees.map((f, n) => feeFlag(f.amount, {
    id: `fee-${n}`, reason: f.reason ?? 'No-show', status: f.status ?? 'outstanding', payee: f.owner ? 'instructor' : 'school', owedToName: f.owner, createdAt: '2026-12-14T18:00:00.000Z',
    paidOn: f.status === 'paid_to_instructor' ? '2026-12-20' : null,
  }));
  school.answers[`GET /students/${ID}/fee-flags`] = school.fees[ID].filter((f) => (f as { status: string }).status === 'outstanding');
};
const press = (target: HTMLElement) => act(async () => void fireEvent.click(target));
const page = async () => {
  openAt({ '/students/:id': StudentPage }, `/students/${ID}`);
  await screen.findByRole('heading', { level: 1, name: 'Ava Mitchell' });
  await waitFor(() => expect(document.querySelector('[aria-busy="true"], .animate-pulse')).toBeNull());
};
const alone = (what: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{what}</MemoryRouter></QueryClientProvider>
);
const part = (name: string) => screen.getByRole('region', { name });

beforeEach(installSchool);
afterEach(() => {
  cleanup();
  removeSchool();
});

describe("the student's page", () => {
  it.each(['owner', 'admin', 'staff'] as const)('%s reads the name under Balance and in Payments', async (role) => {
    school.role = role;
    withFees(maria);
    await page();
    const line = within(part('Balance')).getByText('$50 no-show fee, owed to Maria Lopez');
    expect(line).toHaveClass('font-semibold', 'text-status-warning-text');
    expect(within(part('Balance')).getByRole('button', { name: 'See fee' })).toBeInTheDocument();
    expect(part('Payments')).toHaveTextContent('No-show fee, owed to Maria Lopez');
  });

  it('two fees of two instructors: each with its name', async () => {
    withFees(maria, tom);
    await page();
    expect(within(part('Balance')).getByText('$50 no-show fee, owed to Maria Lopez')).toBeInTheDocument();
    expect(within(part('Balance')).getByText('$40 late-cancellation fee, owed to Tom Webb')).toBeInTheDocument();
  });

  it("one to an instructor, one to the school: whose each is; the school's alone reads as before", async () => {
    withFees(maria, schools);
    await page();
    expect(within(part('Balance')).getByText('$50 no-show fee, owed to Maria Lopez')).toBeInTheDocument();
    expect(within(part('Balance')).getByText('$30 no-show fee, owed to the school')).toBeInTheDocument();
    cleanup();
    withFees(schools);
    await page();
    expect(within(part('Balance')).getByText('$30 no-show fee not paid')).toBeInTheDocument();
  });

  it('the history: paid to whom, and the question before Undo', async () => {
    withFees({ ...maria, status: 'paid_to_instructor' });
    await page();
    expect(within(part('History')).getByText('Paid to Maria Lopez')).toBeInTheDocument();
    await press(within(part('History')).getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('dialog', { name: 'Undo "Paid to Maria Lopez"?' })).toBeInTheDocument();
  });

  it('a viewer sees no fee here, as before', async () => {
    school.role = 'viewer';
    withFees(maria);
    await page();
    expect(document.body).not.toHaveTextContent('Maria Lopez');
  });
});

describe('the "..." menu of the list and of the page', () => {
  it.each<[string, Fee[], string]>([
    ['one', [maria], 'No-show fee, owed to Maria Lopez'],
    ['two instructors', [maria, tom], '2 fees, owed to Maria Lopez and Tom Webb'],
    ['two of the same', [maria, maria], '2 fees, owed to Maria Lopez'],
    ['an instructor and the school', [maria, schools], '2 fees, owed to the school and Maria Lopez'],
    ["the school's", [schools], 'No-show fee'],
  ])('%s', async (_name, fees, words) => {
    withFees(...fees);
    openAt({ '/students': StudentsPage }, '/students');
    await press(await screen.findByRole('button', { name: 'More actions for Ava Mitchell' }));
    expect(screen.getByText(words)).toBeInTheDocument();
  });
});

describe('Mark fees paid', () => {
  const HOW = 'How and when were they paid?';
  it.each<[string, Fee[], string]>([
    ['one', [maria], `$50.00 is owed to Maria Lopez. ${HOW}`],
    ['two instructors', [maria, tom], `$50.00 is owed to Maria Lopez and $40.00 is owed to Tom Webb. ${HOW}`],
    ['two of the same', [maria, maria], `$100.00 is owed to Maria Lopez. ${HOW}`],
    ['and one of the school', [maria, schools], `$50.00 is owed to Maria Lopez. ${HOW}`],
  ])('%s', async (_name, fees, words) => {
    withFees(...fees);
    alone(<MarkFeesPaidDialog studentId={ID} studentName="Ava Mitchell" onClose={vi.fn()} />);
    expect(await screen.findByText(words)).toBeInTheDocument();
  });
});

describe('Approvals', () => {
  const request = (owedToName: string | null) => ({ id: 'r-1', requestType: 'fee_waiver', status: 'pending', amount: 50, studentName: 'Ava Mitchell', requestedByName: 'Sam Staff', requestedOn: '2026-12-20', details: {}, owedToName }) as unknown as ApprovalRequest;
  it.each([
    ['Maria Lopez', 'Waive fee - $50.00, owed to Maria Lopez'],
    [null, 'Waive fee - $50.00'],
  ])('a request to waive a fee of %s', (owner, words) => {
    alone(<ApprovalCard request={request(owner)} canDecide />);
    expect(screen.getByText(words)).toBeInTheDocument();
  });
});

describe('in a sentence: Record Payment, and correcting a lesson from Home, Lessons and Payments', () => {
  const flag = ({ amount, owner, reason = 'No-show' }: Fee) => ({ amount, reason, status: 'outstanding' as const, payee: owner ? 'instructor' as const : 'school' as const, owedToName: owner });
  it.each<[string, string]>([
    [paymentLeavesFees('Ava', [flag(maria)]), "Ava also has an unpaid $50 no-show fee owed to Maria Lopez. This payment doesn't clear it."],
    [paymentLeavesFees('Ava', [flag(maria), flag(tom)]), "Ava also has 2 unpaid fees, $90 in total, $50 of it owed to Maria Lopez and $40 of it owed to Tom Webb. This payment doesn't clear them."],
    [waiveLabel([flag(maria)]), 'Also waive the unpaid $50 no-show fee owed to Maria Lopez'],
    [staysUnpaid([flag(maria)]), 'The $50 no-show fee owed to Maria Lopez stays unpaid. An owner or admin can waive it.'],
    [waiveLabel([flag(schools)]), 'Also waive the unpaid $30 no-show fee'],
  ])('%s', (words, wanted) => expect(words).toBe(wanted));
});
