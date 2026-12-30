// The windows of part 2a that the table of everyWindow.test.tsx doesn't fit (docs/ARCHITECTURE.md §133).
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstructorModal } from '@/components/instructors/InstructorModal';
import { LessonDetailsPanel } from '@/components/lessons/LessonDetailsPanel';
import { PaymentHistoryModal } from '@/components/payments/PaymentHistoryModal';
import * as history from '@/hooks/useBackCloses';
import { ResendInviteModal, ResetPasswordModal } from '@/pages/TeamSettings';
import { installSchool, removeSchool, school, setWidth, TODAY, writes } from '@/test/studentsPage';
import type { Instructor, Lesson, Student } from '@/types';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const settle = (ms = 5) => act(async () => { await new Promise((ready) => setTimeout(ready, ms)); });
let at = '';
let back = () => {};
const Host: React.FC<{ drawn: (close: () => void) => React.ReactElement }> = ({ drawn }) => {
  const [open, setOpen] = useState(false);
  history.useFollowHistory();
  const navigate = useNavigate();
  at = useLocation().pathname;
  back = () => navigate(-1);
  return (
    <main>
      <button type="button" onClick={() => setOpen(true)}>Open the window</button>
      {open && drawn(() => setOpen(false))}
    </main>
  );
};
async function open(drawn: (close: () => void) => React.ReactElement) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={['/before', '/here']} initialIndex={1}><Host drawn={drawn} /></MemoryRouter>
    </QueryClientProvider>
  );
  const opener = screen.getByRole('button', { name: 'Open the window' });
  opener.focus();
  fireEvent.click(opener);
  await settle();
  return opener;
}
const press = async (name: string | RegExp, inside: HTMLElement = document.body) => {
  fireEvent.click(within(inside).getAllByRole('button', { name })[0]);
  await settle();
};
const pressBack = async () => {
  await act(async () => back());
  await settle();
};
const names = () => screen.queryAllByRole('dialog').map((d) => d.getAttribute('aria-label'));

beforeEach(installSchool);
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

const payment = (n: number, over: object = {}) => ({
  id: `p-${n}`, amount: '150.00', netPaid: 150, displayStatus: 'paid', date: `2026-12-${String((n % 28) + 1).padStart(2, '0')}T00:00:00.000Z`, paymentMethod: 'zelle', paymentType: 'lesson_payment',
  referenceNumber: null, status: 'confirmed', balanceAfter: 50, createdByName: 'Kim Office', ...over,
});
const sam = { id: 's-sam', fullName: 'Sam Student', phone: '(555) 010-0001', paymentSummary: { totalPaid: 150, outstandingBalance: 50, creditBalance: 0 } } as unknown as Student;
const theHistory = (close: () => void) => <PaymentHistoryModal isOpen student={sam} onClose={close} onRecordPayment={() => {}} />;
const HISTORY = 'Payments of Sam Student';

describe.each([['a phone', 390], ['a laptop', 1366]])('payment history on %s', (_, width) => {
  beforeEach(() => {
    setWidth(width);
    school.answers['GET /payments/student/s-sam'] = [payment(1)];
  });

  it.each(['Refund', 'Void', 'Correct'])('%s opens over it, from the payment\'s "…"; every Back closes one', async (what) => {
    const opener = await open(theHistory);
    const dots = screen.getAllByRole('button', { name: 'Payment actions' })[0];
    dots.focus();
    fireEvent.click(dots);
    await settle();
    expect(names()).toEqual([HISTORY, 'Payment actions']);
    await press(what, screen.getByRole('dialog', { name: 'Payment actions' }));
    const title = what === 'Correct' ? 'Correct payment' : what;
    expect(names()).toEqual([HISTORY, title]);

    // Something typed: the question, one more Back, and the answer.
    fireEvent.change(document.querySelector('[role="dialog"] textarea, [role="dialog"] input[id$="note"]')!, { target: { value: 'Typed' } });
    await settle();
    await pressBack();
    expect(names()).toEqual([HISTORY, title, 'Leave without saving?']);
    await pressBack();
    expect(names()).toEqual([HISTORY, title]);
    await pressBack();
    await press('Leave');
    expect(names()).toEqual([HISTORY]);
    expect(dots).toHaveFocus();
    await pressBack();
    expect(names()).toEqual([]);
    expect(opener).toHaveFocus();
    expect(at).toBe('/here');
    await pressBack();
    expect(at).toBe('/before');
    expect(writes()).toEqual([]);
  });

  it('Escape closes the menu of a payment, and then the window', async () => {
    await open(theHistory);
    await press('Payment actions');
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Payment actions' }), { key: 'Escape' });
    await settle();
    expect(names()).toEqual([HISTORY]);
    fireEvent.keyDown(screen.getByRole('dialog', { name: HISTORY }), { key: 'Escape' });
    await settle();
    expect(names()).toEqual([]);
  });

  it.each([0, 1, 60])('%i payments: each is there, and the buttons stay below', async (count) => {
    school.answers['GET /payments/student/s-sam'] = Array.from({ length: count }, (_, i) => payment(i));
    await open(theHistory);
    expect(screen.getByText(`${count} ${count === 1 ? 'payment' : 'payments'} on file`)).toBeInTheDocument();
    // In the table and in the cards; the screen's width shows one of them.
    expect(screen.queryAllByRole('button', { name: 'Payment actions' })).toHaveLength(count * 2);
    if (!count) expect(screen.getByText('No payments recorded yet')).toBeInTheDocument();
    for (const name of ['Close', 'Record payment']) expect(screen.getAllByRole('button', { name }).some((b) => b.closest('[data-buttons]'))).toBe(true);
  });
});

describe('a password or link that is made at once', () => {
  it.each([
    ['Reset password', 'POST /users/u-2/reset-password', { temporaryPassword: 'made-up-words' }, 'Password reset', 'made-up-words', "Couldn't reset password", <ResetPasswordModal key="w" userId="u-2" userLabel="Kim Office" onClose={() => {}} />],
    ['Resend invite', 'POST /users/u-2/resend-invite', { inviteLink: 'https://example.com/invite/x' }, 'Invite resent', 'https://example.com/invite/x', "Couldn't resend invite", <ResendInviteModal key="w" userId="u-2" userLabel="Kim Office" onClose={() => {}} />],
  ] as const)('%s: asked once, not closed meanwhile, then shown until Done', async (title, call, answer, done, value, failed, element) => {
    const { type: Window } = element;
    const drawn = (close: () => void) => <Window userId="u-2" userLabel="Kim Office" onClose={close} />;
    school.answers[call] = answer;
    let release = () => {};
    school.holdWhen = (c) => (c === call ? new Promise((ready) => (release = ready)) : undefined);
    const opener = await open(drawn);
    expect(names()).toEqual([title]);
    await pressBack();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(names()).toEqual([title]);
    await act(async () => release());
    await settle();
    expect(names()).toEqual([done]);
    expect(screen.getByDisplayValue(value)).toHaveAttribute('readonly');
    // Beside it: it is shown once, so nothing closes it by accident.
    fireEvent.click(screen.getByTestId('menu-veil'));
    expect(names()).toEqual([done]);
    await press('Done');
    expect(names()).toEqual([]);
    expect(opener).toHaveFocus();
    expect(writes()).toEqual([call]);

    cleanup();
    school.holdWhen = () => undefined;
    school.fail[call] = 500;
    await open(drawn);
    expect(names()).toEqual([failed]);
    expect(screen.getByRole('alert')).toHaveTextContent('Refused 500');
  });
});

describe('lesson details', () => {
  const lesson = { id: 'l-1', studentId: 's-sam', studentName: 'Sam Student', instructorId: 'i-dana', vehicleId: null, enrollmentId: 'btw-1', date: TODAY, startTime: '09:00:00', endTime: '11:00:00', duration: 120, cost: '150.00', lessonType: 'behind_wheel', pickupAddress: '', notes: '' } as unknown as Lesson;
  it.each([
    ['Reschedule', 'scheduled', 'onReschedule'], ['Complete', 'scheduled', 'onComplete'], ['No-show', 'scheduled', 'onNoShow'], ['Cancel lesson', 'scheduled', 'onCancel'],
    ['Correct', 'completed', 'onCorrect'], ['Book Again', 'cancelled', 'onBookAgain'],
  ])('%s: at once, and after asking when a note was typed', async (name, status, handler) => {
    const does = { onReschedule: vi.fn(), onComplete: vi.fn(), onNoShow: vi.fn(), onCancel: vi.fn(), onCorrect: vi.fn(), onBookAgain: vi.fn() } as Record<string, ReturnType<typeof vi.fn>>;
    await open((close) => <LessonDetailsPanel lesson={{ ...lesson, status } as Lesson} canReschedule onClose={close} {...(does as object as Pick<React.ComponentProps<typeof LessonDetailsPanel>, 'onReschedule' | 'onComplete' | 'onNoShow' | 'onCancel' | 'onBookAgain'>)} />);
    await press(name);
    expect(does[handler]).toHaveBeenCalledTimes(1);
    fireEvent.change(document.querySelector('[name="notes"]')!, { target: { value: 'Side gate' } });
    await settle();
    await press(name);
    expect(does[handler]).toHaveBeenCalledTimes(1);
    await press('Leave');
    expect(does[handler]).toHaveBeenCalledTimes(2);
  });
});

it('a ZIP code typed for an instructor is asked about too', async () => {
  const dana = { id: 'i-dana', fullName: 'Dana Kim', email: 'dana@example.com', phone: '(555) 010-0003', employmentType: 'w2_employee', hourlyRate: null, hireDate: '2025-01-15T00:00:00.000Z', status: 'active' } as unknown as Instructor;
  await open((close) => <InstructorModal instructor={dana} onClose={close} />);
  await waitFor(() => expect(document.querySelector('[maxlength="5"]')).not.toBeNull());
  fireEvent.change(document.querySelector('[maxlength="5"]')!, { target: { value: '92102' } });
  await settle();
  await pressBack();
  expect(names()).toEqual(['Edit instructor', 'Leave without saving?']);
  await waitFor(() => expect(writes()).toEqual([]));
});
