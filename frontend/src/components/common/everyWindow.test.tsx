// Every short window, in one table (docs/ARCHITECTURE.md §133): how it opens, closes and saves.
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { Ask } from '@/components/common/Ask';
import { KeyboardShortcutsHelp } from '@/components/common/KeyboardShortcutsHelp';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { StudentFeeHistory } from '@/components/fees/StudentFeeHistory';
import { LessonSummary } from '@/components/home/LessonSummary';
import { MarkLessonDialog, type MarkRequest } from '@/components/home/MarkLessonDialog';
import { PaidToMeDialog } from '@/components/instructors/PaidToMeDialog';
import { InstructorLessonDetail } from '@/components/instructors/InstructorLessonDetail';
import { LessonNoteWindow } from '@/components/instructors/today/LessonNoteWindow';
import { CorrectionDialog } from '@/components/payments/CorrectionDialog';
import { PaymentArrangementDialog } from '@/components/payments/PaymentArrangementDialog';
import { PaymentRowActionsSheet } from '@/components/payments/PaymentRowActionsSheet';
import { RefundCreditDialog } from '@/components/payments/RefundCreditDialog';
import { RefundDialog } from '@/components/payments/RefundDialog';
import { VoidDialog } from '@/components/payments/VoidDialog';
import { DeleteStudentDialog } from '@/components/students/DeleteStudentDialog';
import { DropStudentDialog } from '@/components/students/DropStudentDialog';
import { WriteOffDialog } from '@/components/students/WriteOffDialog';
import * as history from '@/hooks/useBackCloses';
import { InstructorsPage } from '@/pages/Instructors';
import { InstructorMyTodayPage } from '@/pages/instructor/MyToday';
import { VehiclesPage } from '@/pages/Vehicles';
import { feeFlag, installSchool, removeSchool, row, school, TODAY, writes } from '@/test/studentsPage';
import type { Payment, Student } from '@/types';
import type { HomeLesson } from '@/utils/homeDay';

const who = { id: 'u', role: 'owner', instructorId: 'i-dana', fullName: 'Dana Kim' };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: who }) }));
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const LEAVE = 'Leave without saving?';
const sam = { id: 's-sam', fullName: 'Sam Student' };
const paid = { id: 'p-1', amount: 150, date: '2026-12-01T00:00:00.000Z', paymentMethod: 'zelle', referenceNumber: null, status: 'confirmed' } as unknown as Payment;
const lesson = { id: 'l-1', studentId: sam.id, student: sam.fullName, instructor: 'Dana Kim', date: TODAY, startTime: '09:00', endTime: '11:00' };
const clock = { today: TODAY, minutes: 720 } as unknown as React.ComponentProps<typeof MarkLessonDialog>['clock'];
const nowhere = { current: null };
const nothing = () => {};

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });
const settle = (ms = 0) => act(async () => { await new Promise((ready) => setTimeout(ready, ms)); });
/** What was drawn after a press has settled. These presses don't count as taps (`detail` 0), so none is taken for a second one. */
const look = () => settle(5);

interface Case {
  /** What is drawn while it is open. Absent: `page` has the button that opens it. */
  drawn?: (close: () => void) => React.ReactElement;
  page?: { of: React.ReactElement; opener: () => HTMLElement | Promise<HTMLElement> };
  name: string | RegExp;
  /** Said on it, word for word as before. */
  says: string[];
  cancel?: string;
  /** What is typed or chosen, and how one sees that it is still there. */
  edit?: () => void;
  kept?: () => void;
  /** Until this is there, it can't be saved. */
  ready?: () => unknown;
  save?: string | RegExp;
  request?: [call: string, body: unknown];
  /** It only shows something: a press beside it closes it. */
  justShows?: boolean;
  /** Red: can't be undone. */
  red?: boolean;
  fallback?: boolean;
  before?: () => void;
}

const mark = (request: Partial<MarkRequest>) => (close: () => void) => (
  <MarkLessonDialog lesson={lesson} clock={clock} fallbackRef={nowhere} onClose={close} onMarked={close} {...request} />
);
const lessonToday = { ...lesson, tenantId: 't', studentName: 'Sam Student', instructorId: 'i-dana', vehicleId: null, status: 'scheduled', lessonType: 'behind_wheel', duration: 120, cost: 150 };
const myToday = (name: 'Finish lesson' | "Didn't show up" | 'Cancel lesson') => ({
  before: () => {
    who.role = 'instructor';
    school.answers['GET /lessons/instructor/i-dana'] = [{ ...lessonToday, startTime: '08:00', endTime: '23:30' }];
  },
  page: { of: <InstructorMyTodayPage />, opener: () => screen.findByRole('button', { name }) },
});
const credits = [{ studentId: sam.id, studentName: sam.fullName, credit: '80.00', enrollments: [{ enrollmentId: 'btw-1', programType: 'driver_training', credit: '80.00', payments: [{ paymentId: 'p-1', date: '2026-12-01', amount: '150.00', paymentMethod: 'cash', alreadyRefunded: '0', remaining: '150.00' }] }] }];
const closeOut = {
  studentId: sam.id, studentName: sam.fullName, available: true, unavailableReason: null, enrollmentsToWithdraw: [{ id: 'btw-1', programType: 'driver_training' }], pastLessonsKept: 2,
  futureLessons: [{ id: 'l-9', date: '2026-12-25', startTime: '09:00:00', instructorName: 'Dana Kim', withinLateWindow: true }],
  lateWindowHours: 24, lateFeeAmount: 50, totalOwed: 100, totalCredit: 0, balanceUnknown: false, owedByEnrollment: [], canNotifyStudent: true,
};

const WINDOWS: Record<string, Case> = {
  Ask: {
    drawn: (close) => <Ask question="Remove it?" no="Keep" yes="Remove" onNo={close} onYes={close} fallbackRef={nowhere}>It is gone then.</Ask>,
    name: 'Remove it?', says: ['It is gone then.'], cancel: 'Keep', red: true,
  },
  'Drop student': {
    before: () => { school.answers['GET /students/s-sam/close-out'] = closeOut; },
    drawn: (close) => <DropStudentDialog student={sam} onClose={close} />,
    name: 'Drop Sam Student', cancel: 'Cancel', save: 'Drop student', red: true,
    says: ['This will:', 'Withdraw Behind-the-wheel enrollment', 'Cancel 1 upcoming lesson (instructors are notified, calendar events cancelled)', 'Keep 2 past lessons on record, unchanged', 'Flag late-cancellation fee for the instructor ($50.00, within 24h)', 'No fee is flagged unless you tick it.', 'Settle it any time from the Balance box.'],
    ready: () => screen.findByLabelText(/Why is this student leaving/),
    edit: () => { fireEvent.change(screen.getByLabelText(/Why is this student leaving/), { target: { value: 'moved_away' } }); fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'To Oregon' } }); },
    kept: () => { expect(screen.getByLabelText(/Why is this student leaving/)).toHaveValue('moved_away'); expect(screen.getByLabelText('Note (optional)')).toHaveValue('To Oregon'); },
    request: ['POST /students/s-sam/close-out', { reasonCode: 'moved_away', note: 'To Oregon', expectedOutstanding: 100, expectedCredit: 0, expectedFutureLessonIds: ['l-9'], lateFeeLessonIds: [], notifyStudent: false }],
  },
  'Delete student': {
    drawn: (close) => <DeleteStudentDialog student={sam as Student} onClose={close} onOpenStudentRecord={nothing} />,
    name: 'Delete student', says: ["Permanently delete this student? This can't be undone."], cancel: 'Cancel', save: 'Delete permanently', red: true,
    request: ['DELETE /students/s-sam', undefined],
  },
  'Write off': {
    drawn: (close) => <WriteOffDialog student={{ ...sam, owed: 100 }} onClose={close} />,
    name: "Write off Sam Student's balance", cancel: 'Cancel', save: 'Write off $100.00',
    says: ["This writes off the full $100.00 still owed. It is recorded with its reason and can be reversed later from the student's record."],
    edit: () => { fireEvent.change(screen.getByLabelText('Write-off reason (required)'), { target: { value: 'goodwill' } }); fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Agreed by phone' } }); },
    kept: () => expect(screen.getByLabelText('Note (optional)')).toHaveValue('Agreed by phone'),
    request: ['POST /students/s-sam/write-off', { reasonCode: 'goodwill', note: 'Agreed by phone', expectedOutstanding: 100 }],
  },
  'Write off, asked by staff': {
    drawn: (close) => <WriteOffDialog student={{ ...sam, owed: 100 }} onClose={close} mode="request" />,
    name: 'Request a write-off for Sam Student', cancel: 'Cancel', save: 'Ask to write off $100.00', says: [],
    edit: () => fireEvent.change(screen.getByLabelText('Write-off reason (required)'), { target: { value: 'goodwill' } }),
    kept: () => expect(screen.getByLabelText('Write-off reason (required)')).toHaveValue('goodwill'),
    request: ['POST /approvals', { requestType: 'write_off', subjectId: 's-sam', amount: null, reasonCode: 'goodwill', note: null, details: {} }],
  },
  'Mark lesson': {
    drawn: mark({ action: 'complete' }),
    name: 'Mark as completed?', says: ['The lesson took place.', 'Sam Student', 'Dana Kim'], cancel: 'Not now', save: 'Mark completed',
    request: ['POST /lessons/l-1/complete', { allowCorrection: false }],
  },
  'Mark lesson, asking what happened': {
    drawn: mark({}), name: 'What happened?', says: ['Sam Student'],
  },
  'Finish lesson': {
    ...myToday('Finish lesson'), name: 'Finish lesson', says: ['Sam Student', 'You can edit it for 7 days.'], save: 'Finish lesson',
    edit: () => type('after-lesson-note', 'Good mirrors'), kept: () => expect(field('after-lesson-note')).toHaveValue('Good mirrors'),
    request: ['POST /lessons/l-1/complete', { allowCorrection: false, instructorNote: 'Good mirrors' }],
  },
  "Didn't show up": {
    ...myToday("Didn't show up"), name: "Didn't show up?", says: ['Sam Student', 'The student did not arrive for their scheduled lesson.'], cancel: 'Go back', save: 'Mark as no-show',
    request: ['POST /lessons/l-1/no-show', { allowCorrection: false }],
  },
  "The instructor's note": {
    drawn: (close) => <LessonNoteWindow lesson={{ ...lessonToday, instructorNote: 'Old note' } as unknown as React.ComponentProps<typeof LessonNoteWindow>['lesson']} when="today" onClose={close} />,
    name: 'Edit note', says: ['Sam Student', "The office and the student's next instructor see this."], save: 'Save note',
    edit: () => type('edit-after-lesson-note', 'New note'), kept: () => expect(field('edit-after-lesson-note')).toHaveValue('New note'),
    request: ['PATCH /lessons/l-1/instructor-note', { instructorNote: 'New note' }],
  },
  "Lesson details, the instructor's": {
    drawn: (close) => <InstructorLessonDetail lesson={{ ...lessonToday, notes: 'Bring glasses' } as unknown as React.ComponentProps<typeof InstructorLessonDetail>['lesson']} studentName="Sam Student" onClose={close} />,
    name: 'Lesson details', says: ['Sam Student', 'Bring glasses', 'Scheduled'], justShows: true,
  },
  'Cancel lesson': {
    ...myToday('Cancel lesson'), name: 'Cancel lesson', cancel: 'Keep lesson', save: 'Cancel lesson', red: true,
    says: ['Why is this lesson cancelled?', "The school's late-cancellation fee applies if it's inside the fee window.", 'The student is not charged a fee.'],
    edit: () => fireEvent.click(screen.getAllByRole('radio')[0]), kept: () => expect(screen.getAllByRole('radio')[0]).toBeChecked(),
    request: ['POST /lessons/l-1/cancel', { allowCorrection: false, cancelReason: 'student_requested' }],
  },
  'Lesson summary': {
    drawn: (close) => <LessonSummary item={{ lesson: lessonToday, student: 'Sam Student', instructor: 'Dana Kim', state: 'coming' } as unknown as HomeLesson} fallbackRef={nowhere} onClose={close} />,
    name: 'Lesson', says: ['Sam Student', 'Dana Kim', '9:00 AM to 11:00 AM'], justShows: true,
  },
  'Mark fees paid': {
    before: () => { school.answers['GET /students/s-sam/fee-flags'] = [feeFlag(50, { payee: 'instructor' })]; school.rows = [row('Sam Student', { id: 's-sam', hasOutstandingFee: true, outstandingFeeAmount: '50.00' })]; },
    drawn: (close) => <MarkFeesPaidDialog studentId="s-sam" studentName="Sam Student" onClose={close} />,
    name: 'Mark fees paid', cancel: 'Not yet', save: 'Mark paid',
    says: ['Mark $50.00 in outstanding fees as paid for Sam Student?'], ready: () => screen.findByText(/Mark \$50\.00/),
    edit: () => fireEvent.click(screen.getByRole('radio', { name: 'Cash' })), kept: () => expect(screen.getByRole('radio', { name: 'Cash' })).toBeChecked(),
    request: ['POST /students/s-sam/fee-flags/mark-paid', { method: 'cash', paidOn: TODAY }],
  },
  'Paid to me': {
    before: () => { who.role = 'instructor'; },
    drawn: (close) => <PaidToMeDialog flag={{ id: 'f-1', studentId: 's-sam', studentName: 'Sam Student', amount: 50, reason: 'no_show', lessonDate: '2026-12-14', status: 'outstanding' } as FeeFlagForInstructor} today={TODAY} onClose={close} />,
    name: 'Paid to me', says: ['How was it paid?', "You can't undo this yourself - ask the office if it was a mistake."], cancel: 'Not yet', save: 'Mark paid to me',
    edit: () => fireEvent.click(screen.getByRole('radio', { name: 'Zelle' })), kept: () => expect(screen.getByRole('radio', { name: 'Zelle' })).toBeChecked(),
    request: ['POST /fee-flags/f-1/paid-to-me', { method: 'zelle', paidOn: TODAY }],
  },
  Refund: {
    drawn: (close) => <RefundDialog isOpen onClose={close} payment={paid} remainingAmount={150} studentName="Sam Student" />,
    name: 'Refund', cancel: 'Cancel', save: /^Refund \$/, says: ['this is recorded as a separate entry showing how the school returned the money to Sam Student.', 'Up to $150.00 remaining'],
    edit: () => { type('refund-amount', '40'); type('refund-note', 'Shorter lesson'); }, kept: () => { expect(field('refund-amount')).toHaveValue(40); expect(field('refund-note')).toHaveValue('Shorter lesson'); },
    request: ['POST /payments/p-1/adjustments', { adjustmentType: 'refund', amount: 40, reasonCode: 'overpaid', note: 'Shorter lesson', refundMethod: 'zelle' }],
  },
  'Refund, asked by staff': {
    drawn: (close) => <RefundDialog isOpen onClose={close} payment={paid} remainingAmount={150} studentName="Sam Student" mode="request" />,
    name: 'Request a refund', cancel: 'Cancel', save: 'Ask to refund $150.00', says: [],
    request: ['POST /approvals', { requestType: 'payment_refund', subjectId: 'p-1', amount: 150, reasonCode: 'overpaid', note: null, details: { refundMethod: 'zelle' } }],
  },
  'Refund credit': {
    before: () => { school.answers['GET /payments/credits-to-refund'] = credits; },
    drawn: (close) => <RefundCreditDialog student={sam} onClose={close} />,
    name: 'Refund credit - Sam Student', cancel: 'Cancel', save: 'Refund $80.00', ready: () => screen.findByRole('button', { name: 'Refund $80.00' }),
    says: ['Record here only money you have actually given back.', 'Behind-the-wheel - credit $80.00', 'Refund amount (up to $150.00)', 'Refunding $80.00 of $80.00 credit'],
    edit: () => type('refund-credit-note', 'By card'), kept: () => expect(field('refund-credit-note')).toHaveValue('By card'),
    request: ['POST /students/s-sam/refund-credit', { reasonCode: 'student_withdrew', note: 'By card', refunds: [{ paymentId: 'p-1', amount: 80, refundMethod: 'cash' }] }],
  },
  Void: {
    drawn: (close) => <VoidDialog isOpen onClose={close} payment={paid} remainingAmount={150} onOpenRefund={nothing} />,
    name: 'Void', cancel: 'Cancel', save: 'Void $150.00', red: true,
    says: ['Voiding cancels the full remaining amount ($150.00) on this payment', 'Money is going back to the family? Use Refund instead.'],
    edit: () => type('void-note', 'Typed twice'), kept: () => expect(field('void-note')).toHaveValue('Typed twice'),
    request: ['POST /payments/p-1/adjustments', { adjustmentType: 'void', reasonCode: 'entered_in_error', note: 'Typed twice' }],
  },
  Correction: {
    drawn: (close) => <CorrectionDialog isOpen onClose={close} payment={paid} />,
    name: 'Correct payment', cancel: 'Cancel', save: 'Correct payment', says: ['The original $150.00 payment is kept and marked void ("entered in error").', 'Change at least one detail to correct the payment.'],
    edit: () => { type('correct-amount', '120'); type('correct-note', 'Wrong amount'); }, kept: () => { expect(field('correct-amount')).toHaveValue(120); expect(field('correct-note')).toHaveValue('Wrong amount'); },
    request: ['POST /payments/p-1/correct', { amount: 120, date: '2026-12-01', paymentMethod: 'zelle', referenceNumber: null, note: 'Wrong amount' }],
  },
  'Payment arrangement': {
    drawn: (close) => <PaymentArrangementDialog isOpen onClose={close} enrollmentId="btw-1" current={null} />,
    name: 'Payment Arrangement', cancel: 'Cancel', save: 'Save', says: ['This is informational only and doesn\'t change any booking rules.'],
    edit: () => { fireEvent.click(screen.getByRole('checkbox')); type('arrangement-note', '$50 a month'); }, kept: () => expect(field('arrangement-note')).toHaveValue('$50 a month'),
    request: ['POST /enrollments/btw-1/payment-arrangement', { note: '$50 a month' }],
  },
  "The payment row's actions": {
    drawn: (close) => <PaymentRowActionsSheet student={sam as Student} onClose={close} onAddPayment={nothing} onViewHistory={nothing} />,
    name: 'Sam Student', says: ['Add payment', 'View history'], justShows: true,
  },
  'Keyboard shortcuts': {
    drawn: (close) => <KeyboardShortcutsHelp isOpen onClose={close} />,
    name: /^Keyboard shortcuts$/i, says: [], justShows: true,
  },
  'Undo "Paid to instructor"': {
    before: () => { school.fees['s-sam'] = [feeFlag(50, { status: 'paid_to_instructor', paidOn: '2026-12-15' })]; },
    page: { of: <StudentFeeHistory studentId="s-sam" canUndo />, opener: () => screen.findByRole('button', { name: 'Undo' }) },
    name: 'Undo "Paid to instructor"?', says: ['The fee goes back to outstanding.'], cancel: 'Cancel', save: 'Undo',
    request: ['POST /fee-flags/fee-1/undo-paid-to-instructor', {}],
  },
  'Delete a vehicle': {
    before: () => { school.answers['GET /vehicles'] = [{ id: 'v-1', make: 'Toyota', model: 'Corolla', year: 2022, licensePlate: 'TEST123', status: 'active', ownershipType: 'school_owned' }]; },
    page: { of: <VehiclesPage />, opener: () => screen.findByRole('button', { name: /^Delete/ }) },
    name: 'Are you sure you want to delete this vehicle?', says: [], cancel: 'Cancel', save: 'Delete', red: true,
    request: ['DELETE /vehicles/v-1', undefined],
  },
  'Delete an instructor': {
    before: () => { school.instructors = [{ id: 'i-dana', fullName: 'Dana Kim', status: 'active', email: 'dana@example.com', employmentType: 'w2_employee' }]; },
    page: { of: <InstructorsPage />, opener: () => screen.findByRole('button', { name: /^Delete/ }) },
    name: 'Are you sure you want to delete this instructor?', says: [], cancel: 'Cancel', save: 'Delete', red: true,
    request: ['DELETE /instructors/i-dana', undefined],
  },
};
const NAMES = Object.keys(WINDOWS);
const only = (test: (one: Case) => unknown) => NAMES.filter((name) => test(WINDOWS[name]));

let at = '';
let back = () => {};
const Router: React.FC = () => {
  history.useFollowHistory?.();
  const navigate = useNavigate();
  at = useLocation().pathname;
  back = () => navigate(-1);
  return null;
};
const Host: React.FC<{ drawn: NonNullable<Case['drawn']> }> = ({ drawn }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open the window</button>
      {open && drawn(() => setOpen(false))}
    </>
  );
};

const windowOf = (name: string) => screen.queryByRole('dialog', { name: WINDOWS[name].name });
async function show(name: string) {
  const { drawn, page, before } = WINDOWS[name];
  before?.();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={['/before', '/here']} initialIndex={1}>
        <Router />
        <main>{drawn ? <Host drawn={drawn} /> : page!.of}</main>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const opener = page ? await page.opener() : button('Open the window');
  opener.focus();
  return opener;
}
async function open(name: string) {
  const opener = await show(name);
  fireEvent.click(opener);
  await waitFor(() => expect(windowOf(name)).toBeInTheDocument());
  await WINDOWS[name].ready?.();
  await look();
  return { opener, dialog: windowOf(name)! };
}
/** Its own X, at the top. */
const x = () => {
  const all = within(top()).getAllByRole('button').filter((b) => /^close/i.test(b.getAttribute('aria-label') ?? ''));
  expect(all).toHaveLength(1);
  return all[0];
};
const top = () => screen.getAllByRole('dialog').slice(-1)[0];
const pressBack = () => act(async () => back());
const beside = () => fireEvent.click(document.querySelector('[data-modal]')!.firstElementChild!);
const WAYS: Record<string, () => unknown> = {
  X: () => fireEvent.click(x()),
  Escape: () => fireEvent.keyDown(top(), { key: 'Escape' }),
  Back: pressBack,
};
const save = (name: string) => within(windowOf(name)!).getAllByRole('button', { name: WINDOWS[name].save }).slice(-1)[0];

beforeEach(() => {
  installSchool();
  who.role = 'owner';
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

// Passes on the code before §133 too: only the frame has changed. It looks at nothing of the
// frame, and answers yes in the browser's own question where that was still the window.
describe('what is sent is what was sent before', () => {
  it.each(only((one) => one.request))('%s', async (name) => {
    const { request, edit, ready, save: main } = WINDOWS[name];
    const opener = await show(name);
    fireEvent.click(opener);
    await ready?.();
    await settle(5);
    edit?.();
    const [last] = screen.queryAllByRole('button', { name: main }).slice(-1);
    if (writes().length === 0) fireEvent.click(last);
    await waitFor(() => expect(school.calls.filter((c) => !c.call.startsWith('GET')).map((c) => [c.call, c.body])).toEqual([request]));
  });
});

describe.each(NAMES)('%s', (name) => {
  const one = WINDOWS[name];

  it('is a window with a title, an X and the words it always had', async () => {
    const { dialog } = await open(name);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(dialog.closest('[data-modal]')).not.toBeNull();
    expect(dialog).toHaveClass('window-glass');
    expect(within(dialog).getAllByRole('heading')[0]).toBeInTheDocument();
    expect(x()).toBeEnabled();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    for (const words of one.says) expect(dialog.textContent).toContain(words);
    // The buttons are in the part that never scrolls.
    if (one.save) {
      expect(save(name).closest('[data-buttons]')).not.toBeNull();
      expect(save(name).closest('[data-scrolls]')).toBeNull();
      expect(save(name).className.includes('bg-red-600')).toBe(Boolean(one.red));
    }
  });

  it.each([...Object.keys(WAYS), ...(one.cancel ? ['Cancel'] : [])])('%s closes it, and nothing else', async (way) => {
    const { opener } = await open(name);
    await (way === 'Cancel' ? fireEvent.click(button(one.cancel!)) : WAYS[way]());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(at).toBe('/here');
    expect(writes()).toEqual([]);
    expect(opener).toHaveFocus();
    // Nothing of it was left in the history.
    await pressBack();
    expect(at).toBe('/before');
  });

  it(`a press beside it ${one.justShows ? 'closes it too' : 'does nothing'}`, async () => {
    const { opener } = await open(name);
    beside();
    await settle();
    if (one.justShows) {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(opener).toHaveFocus();
    } else expect(windowOf(name)).toBeInTheDocument();
  });

  if (one.edit && one.kept) {
    it.each(Object.keys(WAYS))('%s asks before what was typed or chosen is lost', async (way) => {
      const { opener } = await open(name);
      one.edit!();
      await look();
      await WAYS[way]();
      expect(await screen.findByRole('dialog', { name: LEAVE })).toBeInTheDocument();
      one.kept!();
      await look();
      // Back once more: the question goes, and what is under it stays.
      await pressBack();
      await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
      one.kept!();
      await look();
      await WAYS[way]();
      await look();
      fireEvent.click(button('Leave'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await settle();
      expect(opener).toHaveFocus();
      expect(writes()).toEqual([]);
      await pressBack();
      expect(at).toBe('/before');
    });
  }

  if (one.save) {
    it('a fast double press saves once, and nothing closes it meanwhile', async () => {
      const { opener } = await open(name);
      one.edit?.();
      let release = () => {};
      school.holdWhen = (call) => (call === one.request![0] ? new Promise((ready) => (release = ready)) : undefined);
      const button = save(name);
      act(() => {
        fireEvent.click(button);
        fireEvent.click(button);
      });
      await waitFor(() => expect(writes()).toEqual([one.request![0]]));
      await look();
      for (const way of ['Escape', 'Back'] as const) {
        await WAYS[way]();
        await settle();
      }
      expect(x()).toBeDisabled();
      beside();
      fireEvent.click(save(name));
      expect(screen.getAllByRole('dialog')).toEqual([windowOf(name)]);
      one.kept?.();
      expect(at).toBe('/here');
      await act(async () => release());
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(writes()).toEqual([one.request![0]]);
      await settle();
      if (document.contains(opener)) expect(opener).toHaveFocus();
    });

    it('a failed save says why and keeps what was typed, and can be tried again', async () => {
      await open(name);
      one.edit?.();
      school.fail[one.request![0]] = 500;
      fireEvent.click(save(name));
      expect(await within(windowOf(name)!).findByRole('alert')).toHaveTextContent('Refused 500');
      one.kept?.();
      school.fail = {};
      await look();
      fireEvent.click(save(name));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(writes()).toEqual([one.request![0], one.request![0]]);
    });
  }
});
