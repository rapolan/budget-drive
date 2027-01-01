// A lesson that is over and nobody marked comes first on Students and on the student's page (docs/ARCHITECTURE.md §108, §111).
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TENANT_NOW, TODAY, btw, call, change, findCard, finish, inSection, installSchool, lesson, lessonOn, mark, menuButtons, minor, money, openAt, quiet, removeSchool, row, school, section, setWidth, writes, type Row,
} from '@/test/studentsPage';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const pages = { '/students': StudentsPage, '/students/:id': StudentPage };
const settle = (ms = 20) => act(async () => { await new Promise((ready) => setTimeout(ready, ms)); });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const isla = (days = ['2026-12-19'], over: Parameters<typeof mark>[1] = {}) => row('Isla Brown', mark(days, { ...minor, ...btw(2, 3), balance: money({ credit: 200 }), ...over }));
const line = (card: HTMLElement) => within(card).getByTestId('line').textContent;

/** What the Review Queue still has of one student. */
const queue = (...ids: string[]) => {
  school.answers['GET /dashboard/review-queue'] = {
    totalCount: ids.length,
    days: ids.map((id) => ({ date: '2026-12-19', overdue: true, lessons: [{ id, studentId: 's-isla-brown', studentName: 'Isla Brown', instructorId: 'i-dana', instructorName: 'Dana Kim', date: '2026-12-19', startTime: '09:00:00', endTime: '11:00:00' }] })),
  };
};
/** The server saves it, and everything after that is as it then is. */
const saves = (path: string, then: () => void) => { school.after[`POST /lessons/${path}`] = then; };
const nextIs = (over: object) => change('Isla Brown', { lessonsToMark: [], scheduledLessons: 0, attention: false, ...over });

beforeEach(installSchool);
afterEach(() => {
  cleanup();
  removeSchool();
  vi.useRealTimers();
});

describe('on Students', () => {
  const open = (state?: object) => openAt(pages, { pathname: '/students', state });
  const show = () => screen.getByRole('group', { name: 'Show' });
  const pills = () => within(show()).getAllByRole('button').map((b) => b.textContent);
  const view = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name }));
  const everybody = (): Row[] => [
    row('Fay Finish', finish(minor)),
    isla(),
    row('Cal Call', call({ code: 'no_show', date: '2026-12-20' })),
    row('Tia Track', { nextLesson: lessonOn('2026-12-30') }),
  ];

  it.each([true, false])('the card says it in yellow, with Mark, and stands right after "Ready to finish" (laptop: %s)', async (laptop) => {
    setWidth(laptop);
    school.rows = everybody();
    open();
    const card = await findCard('Isla Brown');
    expect(line(card)).toBe('Dec 19 not marked yet');
    expect(within(card).getByTestId('line').className).toMatch(/text-status-warning-text/);
    const button = within(card).getByRole('button', { name: 'Mark Isla Brown' });
    expect(button).toHaveTextContent(/^Mark$/);
    expect(button.className).toMatch(/text-status-warning-text/);
    expect(within(card).queryByRole('button', { name: /^(Book|Call) / })).toBeNull();
    expect(inSection('Ready to finish')).toEqual(['Fay Finish']);
    expect(inSection('Next step')).toEqual(['Isla Brown', 'Cal Call']);
    expect(pills()).toEqual(['Active 4', 'To mark 1', 'To finish 1', 'To book 1', 'To pay 0', 'Follow up 1']);
  });

  it.each<[string, () => Row, string]>([
    ['two', () => isla(['2026-12-19', '2026-12-21']), '2 lessons not marked yet'],
    ['today', () => isla([TODAY]), "Today's lesson not marked yet"],
    ['last year, but not a year ago', () => isla(['2025-12-28']), 'Dec 28 not marked yet'],
    ['more than a year ago', () => isla(['2025-11-03']), 'Nov 3, 2025 not marked yet'],
    ['dropped', () => isla(undefined, { lifecycleStatus: 'dropped', group: null }), 'Dropped, Dec 19 not marked yet'],
    ['archived', () => isla(undefined, { lifecycleStatus: 'archived', group: null }), 'Archived, Dec 19 not marked yet'],
  ])('the words: %s', async (_what, student, words) => {
    school.rows = [student()];
    sessionStorage.setItem('students-filters', JSON.stringify({ step: 'mark' }));
    open();
    expect(line(await findCard('Isla Brown'))).toBe(words);
    expect(screen.getByRole('button', { name: 'Mark Isla Brown' })).toBeInTheDocument();
  });

  it('the same in the list and in Side by side', async () => {
    setWidth(1400);
    school.rows = everybody();
    open();
    await findCard('Isla Brown');
    view('List');
    const table = await screen.findByRole('region', { name: 'Other active students' });
    expect(within(table).getByRole('button', { name: 'Mark Isla Brown' })).toBeInTheDocument();
    expect(table).toHaveTextContent('Dec 19 not marked yet');
    view('Side by side');
    const side = await screen.findByTestId('side-list');
    await waitFor(() => expect(side).toHaveTextContent('Dec 19 not marked yet'));
    expect(pills()[1]).toBe('To mark 1');
    fireEvent.click(within(side).getByText('Isla Brown'));
    expect(await within(screen.getByTestId('side-student')).findByRole('button', { name: 'Mark lesson' })).toBeInTheDocument();
  });

  it('the pill: gone at 0, but not while it is chosen; its list has also who was dropped', async () => {
    school.rows = [row('Tia Track'), isla(), row('Dee Dropped', mark(['2026-12-01'], { lifecycleStatus: 'dropped', group: null }))];
    open();
    await findCard('Isla Brown');
    press('To mark 2');
    await findCard('Dee Dropped');
    expect(inSection('To mark')).toHaveLength(2);
    expect(within(section('To mark')).getByRole('heading').textContent).toBe('To mark 2');
    school.rows = [row('Tia Track')];
    fireEvent.click(within(show()).getByRole('button', { name: /^Active/ }));
    await waitFor(() => expect(pills()).toEqual(['Active 1', 'To book 0', 'To pay 0', 'Follow up 0']));
    cleanup();
    sessionStorage.setItem('students-filters', JSON.stringify({ step: 'mark' }));
    open();
    expect(await screen.findByText('Nobody to mark')).toBeInTheDocument();
    expect(within(show()).getByRole('button', { name: 'To mark 0' })).toHaveAttribute('aria-pressed', 'true');
  });

  it("more than one page: the number is the server's, and \"Show more\" brings the rest", async () => {
    school.rows = Array.from({ length: 53 }, (_, i) => row(`Wait ${String(i + 1).padStart(2, '0')}`, mark(['2026-12-19'])));
    open();
    await findCard('Wait 01');
    press('To mark 53');
    await findCard('Wait 01');
    press('Show more');
    await findCard('Wait 53');
    expect(inSection('To mark')).toHaveLength(53);
  });

  it.each([
    ['Completed', 'Mark completed', 'complete', () => finish(btw(3, 3)), 'Ready to finish', 'Finish Isla Brown'],
    ['No-show', 'Mark no-show', 'no-show', () => call({ code: 'no_show', date: '2026-12-19' }), 'No-show Dec 19', 'Call Isla Brown'],
    ['Cancel lesson', 'Cancel lesson', 'cancel', () => ({ nextStep: 'book', reason: { code: 'no_lesson_booked' }, fits: { book: true } }), 'No lesson booked', 'Book Isla Brown'],
  ])('one lesson, %s: the window of Home, saved once on a double press, and the next step without a reload', async (choice, confirm, path, next, words, button) => {
    school.rows = [isla()];
    saves(`m-1/${path}`, () => nextIs(next()));
    open();
    fireEvent.click(within(await findCard('Isla Brown')).getByRole('button', { name: 'Mark Isla Brown' }));
    const dialog = screen.getByRole('dialog', { name: 'What happened?' });
    expect(dialog).toHaveTextContent('Sat, Dec 19, 9:00 AM to 11:00 AM');
    expect(dialog).toHaveTextContent('Dana Kim');
    fireEvent.click(within(dialog).getByRole('button', { name: choice }));
    const save = within(screen.getByRole('dialog')).getByRole('button', { name: confirm });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(line(screen.getByText('Isla Brown', { selector: '[data-student]' }).closest('li')!)).toBe(words));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
    expect(within(show()).queryByRole('button', { name: /To mark/ })).toBeNull();
    expect(writes()).toEqual([`POST /lessons/m-1/${path}`]);
  });

  it('three lessons: one after another, oldest first; one skipped still waits', async () => {
    school.rows = [isla(['2026-12-19', '2026-12-20', '2026-12-21'])];
    queue('m-1', 'm-2', 'm-3');
    const left = (ids: string[]) => () => {
      queue(...ids);
      change('Isla Brown', { reason: { code: 'not_marked', date: '2026-12-20', count: ids.length }, lessonsToMark: ids.map((id) => ({ id, date: '2026-12-20', startTime: '09:00:00', endTime: '11:00:00', instructorName: 'Dana Kim' })) });
    };
    saves('m-1/complete', left(['m-2', 'm-3']));
    saves('m-3/no-show', left(['m-2']));
    open();
    fireEvent.click(within(await findCard('Isla Brown')).getByRole('button', { name: 'Mark Isla Brown' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark lessons' });
    expect(dialog).toHaveTextContent('1 of 3');
    expect(dialog).toHaveTextContent('Sat, Dec 19');
    await settle(450);
    press('Completed');
    await settle(450);
    press('Mark completed');
    await waitFor(() => expect(dialog).toHaveTextContent('2 of 3'));
    await settle(450);
    press('Skip for now');
    expect(dialog).toHaveTextContent('3 of 3');
    await settle(450);
    press('No-show');
    await settle(450);
    press('Mark no-show');
    await waitFor(() => expect(dialog).toHaveTextContent('1 lesson still to mark'));
    await settle(450);
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).slice(-1)[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(line(await findCard('Isla Brown'))).toBe('Dec 20 not marked yet');
    expect(writes()).toEqual(['POST /lessons/m-1/complete', 'POST /lessons/m-3/no-show']);
  });

  it('two lessons, and one was marked in another window while this one was open: it is passed over and said', async () => {
    school.rows = [isla(['2026-12-19', '2026-12-21'])];
    queue('m-2');
    open();
    fireEvent.click(within(await findCard('Isla Brown')).getByRole('button', { name: 'Mark Isla Brown' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark lessons' });
    await waitFor(() => expect(dialog).toHaveTextContent('2 of 2'));
    expect(dialog).toHaveTextContent('Isla Brown no longer needs marking');
  });

  it.each([
    ['completed', 'Somebody already marked this lesson as completed. Nothing was changed.'],
    ['no show', 'Somebody already marked this lesson as a no-show. Nothing was changed.'],
    ['cancelled', 'Somebody already cancelled this lesson. Nothing was changed.'],
  ])('somebody else marked it %s first: said in plain words, and the list is right', async (status, words) => {
    school.rows = [isla()];
    open();
    fireEvent.click(within(await findCard('Isla Brown')).getByRole('button', { name: 'Mark Isla Brown' }));
    school.fail['POST /lessons/m-1/complete'] = 409;
    school.failWith = { error: `Lesson is already ${status} and cannot be transitioned again` };
    nextIs(finish(btw(3, 3)));
    press('Completed');
    press('Mark completed');
    expect(await screen.findByText(words)).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Mark completed' })).toBeNull();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).slice(-1)[0]);
    await waitFor(() => expect(line(screen.getByText('Isla Brown', { selector: '[data-student]' }).closest('li')!)).toBe('Ready to finish'));
  });

  it('a connection that broke can be tried again', async () => {
    school.rows = [isla()];
    open();
    fireEvent.click(within(await findCard('Isla Brown')).getByRole('button', { name: 'Mark Isla Brown' }));
    school.lost['POST /lessons/m-1/complete'] = () => {};
    press('Completed');
    press('Mark completed');
    expect(await screen.findByText("That didn't save. Check your connection and try again.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark completed' })).toBeEnabled();
  });

  it('a viewer reads the line, without a button and without a number', async () => {
    school.role = 'viewer';
    school.rows = [isla()];
    open();
    const card = await findCard('Isla Brown');
    expect(line(card)).toBe('Dec 19 not marked yet');
    expect(within(card).queryByRole('button', { name: /^(Mark|Book|Call) / })).toBeNull();
    expect(document.body).not.toHaveTextContent(/To mark|No lesson booked/);
    expect(school.refused).toEqual([]);
  });

  it('a lesson that ends while the page is open shows up by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    school.rows = [row('Isla Brown', { ...minor, ...btw(2, 3), nextLesson: lessonOn(TODAY) })];
    school.lessonEndsAt = '10:00:00';
    school.tenantNow = { ...TENANT_NOW, currentTime: '09:58' };
    open();
    expect(line(await findCard('Isla Brown'))).toBe('Today, 8:00 AM');
    const before = school.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(school.calls).toHaveLength(before);
    school.rows = [isla([TODAY])];
    school.lessonEndsAt = null;
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    await waitFor(() => expect(line(screen.getByText('Isla Brown', { selector: '[data-student]' }).closest('li')!)).toBe("Today's lesson not marked yet"));
    const after = school.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(121_000));
    expect(school.calls).toHaveLength(after);
  });
});

describe("on the student's page", () => {
  const open = async (student: Row) => {
    school.rows = [student];
    openAt(pages, `/students/${student.id}`);
    await screen.findByRole('heading', { level: 1, name: student.fullName });
    await waitFor(() => expect(document.querySelector('.animate-pulse')).toBeNull());
  };
  const answer = () => within(screen.getByRole('region', { name: 'Next lesson' })).getByTestId('answer').textContent;
  const attention = () => screen.queryAllByTestId('attention').map((el) => el.textContent);

  it.each([true, false])('one line at the top; the main button, the label and the Lessons part stay (laptop: %s)', async (laptop) => {
    setWidth(laptop);
    school.lessons['s-isla-brown'] = [lesson('2026-12-12', 'completed'), lesson('2026-12-19', 'scheduled', { id: 'm-1' })];
    await open(isla());
    expect(attention()).toEqual(['Lesson Dec 19, 9:00 AM not marked yetMark lesson']);
    expect(answer()).toBe('None booked');
    expect(screen.getByRole('region', { name: 'Next lesson' })).toHaveTextContent('Last lesson Sat, Dec 12');
    expect(screen.getByTestId('who').textContent).toBe('16 years old1 lesson to go');
    expect(screen.getByRole('button', { name: 'Book a lesson' })).toBeInTheDocument();
    if (laptop) expect(within(screen.getByRole('region', { name: 'Lessons' })).getByRole('button', { name: /^Mark/ })).toBeInTheDocument();
    press('Mark lesson');
    expect(screen.getByRole('dialog', { name: 'What happened?' })).toHaveTextContent('Sat, Dec 19, 9:00 AM to 11:00 AM');
  });

  it('two lessons; a follow-up that is open stays in the "…" and its line comes after marking', async () => {
    queue('m-1', 'm-2');
    await open(isla(['2026-12-19', '2026-12-21'], { noShowAlert: { notificationId: 'n-1', date: '2026-12-10' }, fits: { call: true } }));
    expect(attention()).toEqual(['2 lessons not marked yetMark lessons']);
    press('More actions for Isla Brown');
    expect(menuButtons()).toContain('No-show follow-up');
    press('More actions for Isla Brown');
    const after = { m1: () => queue('m-2'), m2: () => { queue(); nextIs(call({ code: 'no_show', date: '2026-12-10' })); } };
    saves('m-1/complete', after.m1);
    saves('m-2/cancel', after.m2);
    press('Mark lessons');
    const dialog = screen.getByRole('dialog', { name: 'Mark lessons' });
    await settle(450);
    press('Completed');
    await settle(450);
    press('Mark completed');
    await waitFor(() => expect(dialog).toHaveTextContent('2 of 2'));
    await settle(450);
    press('Cancelled');
    await settle(450);
    press('Cancel lesson');
    await waitFor(() => expect(dialog).toHaveTextContent('All done'));
    await settle(450);
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).slice(-1)[0]);
    await waitFor(() => expect(attention()).toEqual(['No-show Dec 10Mark as contacted']));
  });

  it.each([
    ['today', () => isla([TODAY]), 'Lesson today, 9:00 AM not marked yet'],
    ['an archived student', () => isla(undefined, { lifecycleStatus: 'archived', archivedAt: '2026-12-20T00:00:00Z', group: null }), 'Lesson Dec 19, 9:00 AM not marked yet'],
  ])('%s', async (_what, student, words) => {
    await open(student());
    expect(attention()).toEqual([`${words}Mark lesson`]);
  });

  it('a paused student keeps the label under the name', async () => {
    const paused = btw(2, 3);
    await open(isla(undefined, { ...paused, activeEnrollment: { ...paused.activeEnrollment, status: 'suspended' } }));
    expect(screen.getByTestId('who').textContent).toBe('16 years oldProgram suspended');
    expect(attention()).toHaveLength(1);
  });

  it('a viewer: the line, no button', async () => {
    school.role = 'viewer';
    await open(isla());
    expect(attention()).toEqual(['Lesson Dec 19, 9:00 AM not marked yet']);
    expect(screen.queryByRole('button', { name: /^Mark/ })).toBeNull();
  });

  it('a lesson that ends while the page is open shows up by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    school.tenantNow = { ...TENANT_NOW, currentTime: '09:59' };
    await open(row('Isla Brown', { ...minor, ...btw(2, 3), nextLesson: lessonOn(TODAY) }));
    expect(answer()).toMatch(/^Today, 8:00 AM/);
    change('Isla Brown', { ...mark([TODAY]), nextLesson: null });
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    await waitFor(() => expect(attention()).toEqual(['Lesson today, 9:00 AM not marked yetMark lesson']));
    expect(answer()).toBe('None booked');
  });

  it('nothing to mark: nothing new', async () => {
    await open(row('Quinn Quiet', quiet()));
    expect(attention()).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Mark/ })).toBeNull();
  });
});
