import { act, cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, choose, clickedAt, HOME, INSTRUCTORS, openForm, pick, press, searches, setOpen, settle } from '@/test/booking';
import { extraRunning, finished, installSchool, lessonNumbers, lesson, minor, numbersForSeveral, removeSchool, row, school, sent, setWidth, writes } from '@/test/studentsPage';
import type { Student } from '@/types';

/** Extra lessons of a student who finished behind the wheel (docs/ARCHITECTURE.md §135), over the fake school. */
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const PHONE = 375;
const LAPTOP = 1366;
const LEO = 's-leo-whitfield';
let wide = false;
const leo = (over: object = {}) => row('Leo Whitfield', { ...minor, ...HOME, ...finished(), ...over }) as unknown as Student;
const open = (student = leo(), props = {}) => {
  school.rows = [student as never];
  return openForm({ preselectedStudent: student, ...props });
};
const note = () => screen.queryByTestId('booking-extra');
const pickOn = async (day: RegExp, time: RegExp) => {
  if (!wide) await press(day);
  await pick(wide ? new RegExp(`${day.source}.*${time.source}`) : time);
};
const toCheck = async () => { if (!wide) { await press('Continue'); await settle(); } };
const click = async (name: string | RegExp) => { await act(async () => screen.getByRole('button', { name }).click()); await settle(); await settle(); };
const TUE = /December 29/;
const THU = /December 31/;

beforeEach(() => {
  installSchool();
  school.instructors = INSTRUCTORS;
  school.lessons[LEO] = ['2026-10-13', '2026-10-03', '2026-09-23'].map((d) => lesson(d, 'completed'));
  setOpen([at('2026-12-29', '10:00'), at('2026-12-31', '11:00'), at('2027-01-05', '09:00')]);
});
afterEach(() => {
  cleanup();
  removeSchool();
  document.documentElement.style.overflow = '';
});

describe.each([PHONE, LAPTOP])('at %ipx', (width) => {
  beforeEach(() => { wide = width === LAPTOP; setWidth(width); });

  it('the same booking, and a blue note once a time is picked: one is "an extra lesson", two are "extra lessons"', async () => {
    await open();
    expect(screen.getByText('Pick one time or more.')).toBeInTheDocument();
    expect(note()).toBeNull();
    await pickOn(TUE, /10:00 AM/);
    expect(note()).toHaveTextContent(/^Leo finished behind the wheel\. This is an extra lesson\.$/);
    expect(note()!.className).toContain('bg-accent-soft');
    expect(note()!.className).not.toContain('warning');
    await pickOn(THU, /11:00 AM/);
    expect(note()).toHaveTextContent(/^Leo finished behind the wheel\. These are extra lessons\.$/);
    await toCheck();
    expect(note()).toHaveTextContent('These are extra lessons.');
    expect(document.body).not.toHaveTextContent(/of 6|lessons left|to go|All hours/);
  });

  it('the credit that is left goes first, and both are sent as one booking', async () => {
    school.answers['GET /enrollments/btw-1/payment-status'] = ({ query }: { query: Record<string, string> }) =>
      query.count ? numbersForSeveral(150, 2, { credit: 200, owedAfter: 100 }) : lessonNumbers(150, { credit: 200, owedAfter: 0, dueForLesson: 0 });
    school.answers['POST /lessons/several'] = ({ body }: { body: { lessons: object[] } }) => ({
      lessons: body.lessons.map((l, i) => ({ id: `n-${i}`, ...l })), leftOut: [], payment: { id: 'p', amount: 100, paymentMethod: 'cash' }, balance: { owed: 0, credit: 0 }, keptAsCredit: 0,
    });
    await open();
    await pickOn(TUE, /10:00 AM/);
    await pickOn(THU, /11:00 AM/);
    await toCheck();
    await settle();
    await choose('Cash');
    await settle(350);
    await click('Record $100 and book 2 lessons');
    expect(sent('POST /lessons/several')).toEqual([expect.objectContaining({ studentId: LEO, cost: 150, payment: expect.objectContaining({ amount: 100, paymentMethod: 'cash' }) })]);
    expect(screen.getByRole('heading', { name: '2 lessons booked' })).toBeInTheDocument();
    expect(document.body).toHaveTextContent('BalancePaid');
  });

  it('one lesson without payment: no lesson number goes with it, and the balance is asked of their extra program', async () => {
    await open();
    await pickOn(TUE, /10:00 AM/);
    await toCheck();
    await settle();
    school.after['POST /lessons'] = (body) => {
      school.rows = [leo(extraRunning()) as never];
      return { id: 'n-1', ...body };
    };
    school.answers['GET /enrollments/btw-x/payment-status'] = lessonNumbers(0, { owedAfter: 150 });
    await click('Book without payment');
    expect(sent('POST /lessons')).toEqual([expect.objectContaining({ studentId: LEO, lessonNumber: null })]);
    await settle(50);
    expect(document.body).toHaveTextContent('Balance$150 owed');
  });

  it.each([
    ['dropped', 'Leo was dropped. Reopen the program first: on their page, under Programs.'],
    ['never had behind the wheel', 'Leo has no behind the wheel. Add behind the wheel first: on their page, under Programs.'],
  ])('%s: what to do first, before a time can be picked', async (_what, reason) => {
    await open(leo({ lifecycleStatus: 'dropped', progress: undefined, activeEnrollment: null, lessonBooking: { extra: false, enrollmentId: null, reason } }));
    expect(screen.getByRole('alert')).toHaveTextContent(reason);
    expect(searches()).toEqual([]);
    expect(document.querySelector('[data-time]')).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Book the lesson|Continue)$/ })?.hasAttribute('disabled') ?? true).toBe(true);
    expect(writes()).toEqual([]);
  });

  it('a time that was clicked in the calendar, for who can\'t be booked: the same sentence, and nothing to press', async () => {
    const reason = 'Leo was dropped. Reopen the program first: on their page, under Programs.';
    await open(leo({ lessonBooking: { extra: false, enrollmentId: null, reason } }), clickedAt('i-dana', 'Dana Kim', '2026-12-29', '10:00', '12:00'));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(reason);
    expect(screen.queryByRole('radiogroup', { name: 'Amount' })).toBeNull();
    const send = screen.getAllByRole('button').filter((b) => /^(Record|Book)/.test(b.textContent ?? ''));
    expect(send.every((b) => b.hasAttribute('disabled'))).toBe(true);
  });

  it('the list was older than the program: asked again when the form opens', async () => {
    const before = leo({ lifecycleStatus: 'active', progress: { ...(leo().progress as object), track: 'hours', hoursRequired: 6, hoursCompleted: 6, hoursToBook: 0, lessonsCompleted: 3, percentComplete: 100 }, lessonBooking: { extra: false, enrollmentId: 'btw-1', reason: null } });
    school.rows = [leo() as never];
    await openForm({ preselectedStudent: before });
    await settle();
    await pickOn(TUE, /10:00 AM/);
    expect(note()).toHaveTextContent('Leo finished behind the wheel. This is an extra lesson.');
  });
});

it('moving an extra lesson says nothing of the kind: it is the lesson it was', async () => {
  wide = true;
  setWidth(LAPTOP);
  await open(leo(extraRunning()), { existingLesson: lesson('2026-12-29', 'scheduled', { enrollmentId: 'btw-x', isExtra: true }) });
  await pickOn(THU, /11:00 AM/);
  expect(note()).toBeNull();
  expect(within(screen.getByRole('dialog', { name: /Move a lesson/ })).getByRole('button', { name: 'Move the lesson' })).toBeEnabled();
});
