// The windows of parts 2a and 2b that the table of everyWindow.test.tsx doesn't fit (docs/ARCHITECTURE.md §133).
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstructorModal } from '@/components/instructors/InstructorModal';
import { LessonDetailsPanel } from '@/components/lessons/LessonDetailsPanel';
import { CohortRoster } from '@/components/classroom/CohortRoster';
import { PaymentHistoryModal } from '@/components/payments/PaymentHistoryModal';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { StudentModal } from '@/components/students/StudentModal';
import * as history from '@/hooks/useBackCloses';
import { ResendInviteModal, ResetPasswordModal } from '@/pages/TeamSettings';
import type { DeCohort } from '@/api/classroom';
import { feeFlag, installSchool, removeSchool, row, school, setWidth, TODAY, writes } from '@/test/studentsPage';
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
    expect(screen.queryAllByRole('button', { name: 'Payment actions' })).toHaveLength(count);
    if (!count) expect(screen.getByText('No payments recorded yet')).toBeInTheDocument();
    for (const name of ['Close', 'Take a payment']) expect(screen.getAllByRole('button', { name }).some((b) => b.closest('[data-buttons]'))).toBe(true);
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

// ---- Part 2b: money and student records --------------------------------------------

const name = (of: string) => document.querySelector<HTMLInputElement>(`[role="dialog"] [name="${of}"]`)!;
const put = async (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } });
  await settle();
};
const below = (button: string | RegExp) => screen.getAllByRole('button', { name: button }).filter((b) => b.closest('[data-buttons]'));

describe('taking a payment', () => {
  const pay = (close: () => void) => <PaymentModal isOpen student={sam} onClose={close} />;
  const RECORDED = 'Payment recorded';
  const chosen = () => within(screen.getByRole('group', { name: 'Payment method' })).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);

  it('starts at the amount, with no method chosen, and is not saved without one', async () => {
    await open(pay);
    expect(name('amount')).toHaveFocus();
    expect(name('amount')).toHaveValue(null);
    expect(chosen()).toEqual([]);
    await put(name('amount'), '40');
    await press('Record Payment');
    expect(screen.getByText('Please choose a payment method')).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it('saved: the amount and the method, then the same again from the beginning, or done', async () => {
    school.answers['POST /payments'] = { id: 'p-9', amount: '40.00', paymentMethod: 'zelle' };
    const printed = vi.spyOn(window, 'open').mockReturnValue(null);
    const opener = await open(pay);
    await put(name('amount'), '40');
    await press('Zelle');
    await press('Record Payment');
    expect(names()).toEqual([RECORDED]);
    expect(screen.getByText('$40.00').closest('.window-card')).toHaveTextContent('Zelle');
    expect(['Print receipt', 'Record another', 'Done'].map((b) => below(b).length)).toEqual([1, 1, 1]);
    await press('Print receipt');
    expect(printed).toHaveBeenCalledWith('/payments/p-9/receipt', '_blank', 'noopener');

    await press('Record another');
    expect(names()).toEqual(['Take a payment from Sam Student']);
    expect(name('amount')).toHaveFocus();
    expect(name('amount')).toHaveValue(null);
    expect(chosen()).toEqual([]);

    // Saved again: Back closes it without a question, and takes nothing back.
    await put(name('amount'), '15');
    await press('Cash');
    await press('Record Payment');
    await pressBack();
    expect(names()).toEqual([]);
    expect(opener).toHaveFocus();
    expect(at).toBe('/here');
    expect(writes()).toEqual(['POST /payments', 'POST /payments']);
  });
});

describe('the form of a student', () => {
  const RECORD = 'Full record of Sam Student';
  const record = (tab?: 'progress' | 'enrollments' | 'history') => (close: () => void) => (
    <StudentModal student={school.rows[0] as unknown as Student} initialTab={tab} onClose={close} onBookLesson={() => {}} canCloseOut canSeeMoney />
  );
  beforeEach(() => {
    school.rows = [row('Sam Student', { id: 's-sam', hasOutstandingFee: true, outstandingFeeAmount: 50 })];
    school.answers['GET /students/s-sam/fee-flags'] = [feeFlag(50, { payee: 'school', createdAt: '2026-12-14T00:00:00.000Z' })];
    school.answers['GET /students/s-sam/close-out'] = { studentId: 's-sam', studentName: 'Sam Student', available: true, enrollmentsToWithdraw: [], pastLessonsKept: 0, futureLessons: [], lateWindowHours: 24, lateFeeAmount: 50, lateFeePayee: 'instructor', totalOwed: 0, totalCredit: 0, balanceUnknown: false, owedByEnrollment: [], canNotifyStudent: false };
  });

  it.each([[/Drop student/, 'Drop Sam Student'], ['Mark Paid', 'Mark fees paid']])('%s opens over it; every Back closes one', async (what, title) => {
    const opener = await open(record());
    await press(what);
    expect(names()).toEqual([RECORD, title]);
    await pressBack();
    expect(names()).toEqual([RECORD]);
    await pressBack();
    expect(names()).toEqual([]);
    expect(opener).toHaveFocus();
    expect(at).toBe('/here');
    expect(writes()).toEqual([]);
  });

  it('taking a payment from its Balance box: the payment closes first, and asks about what was typed', async () => {
    await open(record('enrollments'));
    await press(/record payment|take a payment/i);
    expect(names()).toEqual([RECORD, 'Take a payment from Sam Student']);
    await put(name('amount'), '40');
    await pressBack();
    expect(names()).toEqual([RECORD, 'Take a payment from Sam Student', 'Leave without saving?']);
    await press('Leave');
    expect(names()).toEqual([RECORD]);
    await pressBack();
    expect(names()).toEqual([]);
  });

  it('Save Changes is only there where it saves; Enter in a small form of another tab sends nothing', async () => {
    await open(record());
    expect(below('Save Changes')).toHaveLength(1);
    for (const tab of ['Progress', 'Enrollments', 'History']) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(screen.queryByRole('button', { name: 'Save Changes' })).toBeNull();
      expect(document.querySelector('[role="dialog"] form')).toBeNull();
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    await settle();
    expect(below('Save Changes')).toHaveLength(1);
  });

  it('what was typed on Details, and a reason typed on another tab, are both asked about and both kept', async () => {
    await open(record());
    await put(name('student_city_input'), 'Othertown');
    fireEvent.click(screen.getByRole('tab', { name: 'Progress' }));
    await press('Waive', screen.getByText('Outstanding fee').parentElement!);
    await put(screen.getByPlaceholderText(/first offense/), 'Goodwill');
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    await settle();
    expect(names()).toEqual([RECORD, 'Leave without saving?']);
    await pressBack();
    expect(screen.getByPlaceholderText(/first offense/)).toHaveValue('Goodwill');
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    await settle();
    expect(name('student_city_input')).toHaveValue('Othertown');
    expect(writes()).toEqual([]);
  });

  it('Create Student waits for a name and a way to reach them', async () => {
    await open((close) => <StudentModal student={null} onClose={close} />);
    expect(below('Create Student')[0]).toBeDisabled();
    await put(name('student_firstname_input'), 'Ann');
    await put(name('student_lastname_input'), 'Newman');
    expect(below('Create Student')[0]).toBeDisabled();
    await put(name('student_phone_input'), '5550100021');
    expect(below('Create Student')[0]).toBeEnabled();
  });
});

describe('the classroom', () => {
  const winter = { id: 'c-1', name: 'Winter class', capacity: 20, enrolledCount: 5, status: 'scheduled', sessions: [] } as unknown as DeCohort;
  const roster = () => <CohortRoster cohort={winter} onCohortUpdated={() => {}} />;
  const ADD = 'Add student to Winter class';
  const JOIN = 'POST /classroom/cohorts/c-1/join';
  beforeEach(() => {
    school.answers['GET /classroom/cohorts/c-1/roster'] = { sessions: [], students: [] };
    school.answers['GET /classroom/cohorts/c-1/roster-candidates'] = [{ studentId: 's-sam', studentName: 'Sam Student', age: 19, isMinor: false, enrollmentId: 'de-1', status: 'joinable', otherCohortName: null }];
  });
  const openAdd = async () => {
    await open(roster);
    await press('Add student');
    await screen.findByRole('button', { name: 'Add to class' });
  };

  it('starts in the search; a double press adds once, and nothing closes it meanwhile', async () => {
    await openAdd();
    expect(screen.getByPlaceholderText(/^Search students/)).toHaveFocus();
    let release = () => {};
    school.holdWhen = (c) => (c === JOIN ? new Promise((ready) => (release = ready)) : undefined);
    const add = screen.getByRole('button', { name: 'Add to class' });
    act(() => {
      fireEvent.click(add);
      fireEvent.click(add);
    });
    await settle();
    await pressBack();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'New student' })).toBeDisabled();
    expect(names()).toEqual([ADD]);
    await act(async () => release());
    await settle();
    expect(school.calls.filter((c) => c.call === JOIN).map((c) => c.body)).toEqual([{ enrollmentId: 'de-1' }]);
    // It stays open for the next one.
    expect(names()).toEqual([ADD]);
  });

  it('refused: it says why in the window', async () => {
    school.fail[JOIN] = 409;
    await openAdd();
    await press('Add to class');
    expect(within(screen.getByRole('dialog', { name: ADD })).getByRole('alert')).toHaveTextContent('Refused 409');
  });

  it('New student comes in its place, for this class; one Back closes it', async () => {
    school.answers['GET /classroom/cohorts'] = [winter];
    await openAdd();
    await press('New student');
    expect(names()).toEqual(['Add a student']);
    expect(await screen.findByRole('button', { name: 'Create & enroll in Winter class' })).toBeDisabled();
    await pressBack();
    expect(names()).toEqual([]);
    expect(at).toBe('/here');
    await pressBack();
    expect(at).toBe('/before');
  });
});
