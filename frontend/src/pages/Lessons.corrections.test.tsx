import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { feeOf, installSchool, lessonOn, quiet, removeSchool, renderLessons, school, sent, THURSDAY } from '@/test/lessonsPage';
import type { FeeFlagStatus } from '@/api/feeFlags';
import type { HomeRole } from '@/test/homePage';
import type { Lesson } from '@/types';
import { LessonsPage } from './Lessons';

// Correcting a lesson and what happens to its fee (docs/ARCHITECTURE.md §107).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);

beforeEach(() => installSchool());
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

const press = (name: string | RegExp, where: HTMLElement = document.body) => fireEvent.click(within(where).getByRole('button', { name }));
const HISTORY = 'GET /students/s-Ava Mitchell/fee-flags/history';

type Fee = [status: FeeFlagStatus, amount?: string, reason?: string];
/** Ava's lesson with these fees, its details open, and "Correct" pressed. */
const correct = async (view: string, status: Lesson['status'], fees: Fee[], role: HomeRole = 'owner') => {
  sessionStorage.setItem('lessons-view-mode', view);
  school.role = role;
  const lesson = lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '10:00', { status });
  school.lessons = [lesson];
  school.fees = fees.map(([s, amount, reason]) => feeOf(lesson, s, amount, reason));
  renderLessons(<LessonsPage />);
  await quiet();
  press(/^Ava Mitchell/);
  await quiet();
  press('Correct');
  return { lesson, dialog: await screen.findByRole('dialog', { name: 'Correct this lesson' }) };
};
/** The same, one step on: the question "Mark as completed?" and so on. */
const correctTo = async (choice: 'Completed' | 'No-show' | 'Cancel lesson', ...rest: Parameters<typeof correct>) => {
  const { lesson, dialog } = await correct(...rest);
  press(choice, dialog);
  await quiet();
  return { lesson, dialog };
};
const box = (dialog: HTMLElement) => within(dialog).queryByRole('checkbox');
const bodies = (lesson: Lesson, path = 'complete') => sent(`POST /lessons/${lesson.id}/${path}`).map((c) => c.body);

describe.each(['day', 'week', 'list'])('from %s', (view) => {
  it('an owner waives the unpaid fee with the correction', async () => {
    const { lesson, dialog } = await correctTo('Completed', view, 'no_show', [['outstanding']]);
    expect(within(dialog).getByRole('checkbox', { name: 'Also waive the unpaid $50 no-show fee' })).toBeChecked();
    press('Mark completed', dialog);
    await waitFor(() => expect(bodies(lesson)).toEqual([{ allowCorrection: true, waiveFee: true }]));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mark as completed?' })).not.toBeInTheDocument());
  });
});

describe('correcting a no-show', () => {
  it.each(['owner', 'admin'] as const)('%s: unticked, the fee stays', async (role) => {
    const { lesson, dialog } = await correctTo('Completed', 'day', 'no_show', [['outstanding']], role);
    fireEvent.click(box(dialog)!);
    press('Mark completed', dialog);
    await waitFor(() => expect(bodies(lesson)).toEqual([{ allowCorrection: true, waiveFee: false }]));
  });

  it('to cancelled: the same choice', async () => {
    const { lesson, dialog } = await correctTo('Cancel lesson', 'day', 'no_show', [['outstanding']], 'admin');
    expect(box(dialog)).toBeChecked();
    press('Cancel lesson', dialog);
    await waitFor(() => expect(bodies(lesson, 'cancel')).toEqual([{ allowCorrection: true, waiveFee: true }]));
  });

  it('to cancelled, before its time: no late-cancellation fee is announced', async () => {
    school.tenantNow.currentTime = '07:00';
    const { dialog } = await correctTo('Cancel lesson', 'day', 'no_show', []);
    expect(within(dialog).getByRole('button', { name: 'Cancel lesson' })).toBeEnabled();
    expect(dialog).not.toHaveTextContent(/fee/);
  });

  it.each([
    [[['outstanding'], ['outstanding']], 'Also waive the 2 unpaid fees ($100)'],
    [[['outstanding', '37.50']], 'Also waive the unpaid $37.50 no-show fee'],
    [[['outstanding', '1250.00', 'Late cancellation']], 'Also waive the unpaid $1,250 late-cancellation fee'],
    [[['outstanding'], ['waived']], 'Also waive the unpaid $50 no-show fee'],
  ] as [Fee[], string][])('the real amount: %j', async (fees, label) => {
    const { dialog } = await correctTo('Completed', 'day', 'no_show', fees);
    expect(within(dialog).getByRole('checkbox', { name: label })).toBeChecked();
  });

  it.each([
    [[['outstanding']], 'The $50 no-show fee stays unpaid. An owner or admin can waive it.'],
    [[['outstanding'], ['outstanding']], 'The 2 unpaid fees ($100) stay unpaid. An owner or admin can waive them.'],
  ] as [Fee[], string][])('staff read what stays, and can choose nothing: %j', async (fees, words) => {
    const { lesson, dialog } = await correctTo('Completed', 'day', 'no_show', fees, 'staff');
    expect(within(dialog).getByText(words)).toBeInTheDocument();
    expect(box(dialog)).toBeNull();
    press('Mark completed', dialog);
    await waitFor(() => expect(bodies(lesson)).toEqual([{ allowCorrection: true }]));
  });

  describe.each(['owner', 'admin', 'staff'] as const)('%s', (role) => {
    it.each(['paid', 'paid_to_instructor', 'cleared'] as const)('a fee that is %s stays as it is', async (status) => {
      const { lesson, dialog } = await correctTo('Completed', 'day', 'no_show', [[status]], role);
      expect(within(dialog).getByText('The $50 no-show fee was already paid and stays as it is.')).toBeInTheDocument();
      expect(box(dialog)).toBeNull();
      press('Mark completed', dialog);
      await waitFor(() => expect(bodies(lesson)).toEqual([{ allowCorrection: true }]));
    });

    it.each([[[]], [[['waived']]]] as [Fee[]][])('no fee to speak of: %j', async (fees) => {
      const { lesson, dialog } = await correctTo('Completed', 'day', 'no_show', fees, role);
      expect(within(dialog).getByRole('button', { name: 'Mark completed' })).toBeEnabled();
      expect(dialog).not.toHaveTextContent(/fee/);
      press('Mark completed', dialog);
      await waitFor(() => expect(bodies(lesson)).toEqual([{ allowCorrection: true }]));
    });
  });

  it('one paid and one unpaid: says both', async () => {
    const { dialog } = await correctTo('Completed', 'day', 'no_show', [['paid', '40.00'], ['outstanding']]);
    expect(within(dialog).getByRole('checkbox', { name: 'Also waive the unpaid $50 no-show fee' })).toBeChecked();
    expect(within(dialog).getByText('The $40 no-show fee was already paid and stays as it is.')).toBeInTheDocument();
  });

  it("another lesson's fee is not this one's", async () => {
    const { dialog } = await correct('day', 'no_show', []);
    school.fees = [{ ...feeOf(school.lessons[0], 'outstanding'), lessonId: 'another' }];
    press('Completed', dialog);
    await quiet();
    expect(dialog).not.toHaveTextContent(/fee/);
  });

  it('waits for the fee before it can be confirmed', async () => {
    let answer = () => {};
    school.hold[HISTORY] = new Promise((resolve) => (answer = resolve));
    const { dialog } = await correctTo('Completed', 'day', 'no_show', [['outstanding']]);
    const confirm = within(dialog).getByRole('button', { name: 'Mark completed' });
    expect(confirm).toBeDisabled();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Checking for a fee');
    await act(async () => answer());
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(box(dialog)).toBeChecked();
  });

  it("a check that failed is said, and nothing goes through until it has worked", async () => {
    school.fail[HISTORY] = 500;
    const { lesson, dialog } = await correctTo('Completed', 'day', 'no_show', [['outstanding']]);
    expect(await within(dialog).findByText("Couldn't check for a fee")).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Mark completed' })).toBeDisabled();
    press('Mark completed', dialog);
    expect(bodies(lesson)).toEqual([]);
    school.fail = {};
    press('Try again', dialog);
    await waitFor(() => expect(box(dialog)).toBeChecked());
    expect(within(dialog).queryByText("Couldn't check for a fee")).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Mark completed' })).toBeEnabled();
  });

  it('a double click sends one request', async () => {
    const { lesson, dialog } = await correctTo('Completed', 'day', 'no_show', [['outstanding']]);
    let answer = () => {};
    school.hold[`POST /lessons/${lesson.id}/complete`] = new Promise((resolve) => (answer = resolve));
    const confirm = within(dialog).getByRole('button', { name: 'Mark completed' });
    act(() => {
      confirm.click();
      confirm.click();
    });
    await act(async () => answer());
    await quiet();
    expect(bodies(lesson)).toEqual([{ allowCorrection: true, waiveFee: true }]);
  });

  it('a time that is taken: the reason stays in the dialog, with the choice as it was', async () => {
    const { lesson, dialog } = await correctTo('Completed', 'day', 'no_show', [['outstanding']]);
    const words = 'Marcus Webb already has another lesson from 12:30 PM to 2:30 PM that day.';
    school.fail[`POST /lessons/${lesson.id}/complete`] = 409;
    school.errors[`POST /lessons/${lesson.id}/complete`] = words;
    fireEvent.click(box(dialog)!);
    press('Mark completed', dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(words);
    await quiet();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(words);
    expect(box(dialog)).not.toBeChecked();
    expect(school.fees[0].status).toBe('outstanding');
    expect(within(dialog).getByRole('button', { name: 'Mark completed' })).toBeEnabled();
  });

  it('asks again each time: a fee paid in between is not offered for waiving', async () => {
    const { dialog } = await correctTo('Completed', 'day', 'no_show', [['outstanding']]);
    press('Back', dialog);
    press('Close', dialog);
    school.fees = school.fees.map((f) => ({ ...f, status: 'paid' }));
    press('Correct');
    const again = await screen.findByRole('dialog', { name: 'Correct this lesson' });
    press('Completed', again);
    await quiet();
    expect(box(again)).toBeNull();
    expect(again).toHaveTextContent('was already paid and stays as it is');
  });

  it('the box is easy to hit', async () => {
    const { dialog } = await correctTo('Completed', 'day', 'no_show', [['outstanding']]);
    expect(box(dialog)!.closest('label')).toHaveClass('min-h-[44px]');
  });
});

describe('correcting to no-show', () => {
  it.each([
    [[], 'This adds a $50.00 no-show fee for the student.'],
    [[['waived']], 'This adds a $50.00 no-show fee for the student.'],
  ] as [Fee[], string][])('says a fee is added when it is: %j', async (fees, words) => {
    const { lesson, dialog } = await correctTo('No-show', 'day', 'completed', fees);
    expect(within(dialog).getByText(words)).toBeInTheDocument();
    press('Mark no-show', dialog);
    await waitFor(() => expect(bodies(lesson, 'no-show')).toEqual([{ allowCorrection: true }]));
  });

  it.each([
    [[['outstanding']], 'The $50 no-show fee stays. No other fee is added.'],
    [[['paid', '50.00', 'Late cancellation']], 'The $50 late-cancellation fee was already paid. No other fee is added.'],
  ] as [Fee[], string][])('and does not when the lesson has one: %j', async (fees, words) => {
    const { dialog } = await correctTo('No-show', 'day', 'completed', fees);
    expect(within(dialog).getByText(words)).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('This adds');
    expect(box(dialog)).toBeNull();
  });

  it('waits here too', async () => {
    school.fail[HISTORY] = 500;
    const { dialog } = await correctTo('No-show', 'day', 'completed', []);
    expect(await within(dialog).findByText("Couldn't check for a fee")).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Mark no-show' })).toBeDisabled();
  });
});

it('marking a lesson for the first time asks for no fees', async () => {
  sessionStorage.setItem('lessons-view-mode', 'day');
  school.lessons = [lessonOn(THURSDAY, 'Ava Mitchell', '14:00', '15:00')];
  renderLessons(<LessonsPage />);
  await quiet();
  press(/^Ava Mitchell/);
  await quiet();
  press('Complete');
  press('Mark completed', await screen.findByRole('dialog', { name: 'Mark as completed?' }));
  await quiet();
  expect(sent(HISTORY)).toEqual([]);
});
