import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installSchool, lessonOn, quiet, removeSchool, renderLessons, school, schoolNow, sent, slot, THURSDAY } from '@/test/lessonsPage';
import { LessonsPage } from './Lessons';

// Phone, Month, List, links and keys (docs/ARCHITECTURE.md §105).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);

beforeEach(() => installSchool());
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

const press = (name: string | RegExp, where: HTMLElement = document.body) => fireEvent.click(within(where).getByRole('button', { name }));
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true';
const key = (k: string, target: Element = document.body, more: object = {}) => fireEvent.keyDown(target, { key: k, ...more });

describe('on a phone', () => {
  beforeEach(() => installSchool({ width: 390 }));
  const days = () => within(screen.getByRole('group', { name: 'Day' })).getAllByRole('button');

  it("opens on today's lessons in time order, with Mark, Done or Now", async () => {
    school.lessons = [
      lessonOn(THURSDAY, 'Omar Reed', '12:30', '14:30'),
      lessonOn(THURSDAY, 'Eli Foster', '08:00', '10:00', { status: 'completed' }),
      lessonOn(THURSDAY, 'Nora Hayes', '10:15', '12:15', { instructorId: 'i-luis' }),
      lessonOn('2027-01-15', 'Ava Mitchell', '08:00', '10:00'),
    ];
    renderLessons(<LessonsPage />);
    const list = await screen.findByRole('list', { name: 'Lessons on Thursday, January 14' });
    await quiet();
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/8:00.*Eli Foster.*Dana Kim, Chula Vista.*Done/),
      expect.stringMatching(/10:15.*Nora Hayes.*Luis Ortega, Chula Vista.*Mark/),
      expect.stringMatching(/12:30.*Omar Reed.*Dana Kim, Chula Vista.*Now/),
    ]);
    expect(days().map((d) => d.textContent)).toEqual(['Sun10', 'Mon11', 'Tue12', 'Wed13', 'Thu14', 'Fri15', 'Sat16']);
    expect(days()[4]).toHaveAttribute('aria-pressed', 'true');
    // Open times are for Day and Week on a laptop.
    expect(sent('POST /availability/find-slots')).toEqual([]);
  });

  it('marks from the row, in the same sheet as Home', async () => {
    const lesson = lessonOn(THURSDAY, 'Nora Hayes', '10:15', '12:15');
    school.lessons = [lesson];
    renderLessons(<LessonsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark Nora Hayes' }));
    const sheet = await screen.findByRole('dialog', { name: 'What happened?' });
    press('Completed', sheet);
    press('Mark completed', sheet);
    await waitFor(() => expect(sent(`POST /lessons/${lesson.id}/complete`)).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('list', { name: /^Lessons on/ })).toHaveTextContent('Done'));
  });

  it('moves by day and by week, and back to today', async () => {
    school.lessons = [lessonOn('2027-01-15', 'Ava Mitchell', '08:00', '10:00'), lessonOn('2027-01-21', 'Zoe Adams', '08:00', '10:00')];
    renderLessons(<LessonsPage />);
    expect(await screen.findByText('No lessons this day')).toBeInTheDocument();
    fireEvent.click(days()[5]);
    expect(await screen.findByText('Ava Mitchell')).toBeInTheDocument();
    press('Previous week');
    await waitFor(() => expect(days()[0]).toHaveTextContent('Sun3'));
    press('Next week');
    press('Next week');
    await waitFor(() => expect(days()[4]).toHaveTextContent('21'));
    fireEvent.click(days()[4]);
    expect(await screen.findByText('Zoe Adams')).toBeInTheDocument();
    press('Today');
    await waitFor(() => expect(days()[4]).toHaveTextContent('14'));
  });

  it('has a Sunday button by the same rule as Week', async () => {
    school.lessons = [lessonOn('2027-01-10', 'Ava Mitchell', '08:00', '10:00', { status: 'completed' }), lessonOn('2027-01-17', 'Zoe Adams', '08:00', '10:00')];
    renderLessons(<LessonsPage />);
    await screen.findByText('No lessons this day');
    fireEvent.click(days()[0]);
    expect(await screen.findByText('Ava Mitchell')).toBeInTheDocument();
    press('Next week');
    expect(await screen.findByText('Zoe Adams')).toBeInTheDocument();
    expect(days().map((d) => d.textContent)).toEqual(['Sun17', 'Mon18', 'Tue19', 'Wed20', 'Thu21', 'Fri22', 'Sat23']);
    expect(days()[0]).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    ['a Sunday', '2027-01-17', 0, 'Sun17', 'Sat23'],
    ['a Saturday', '2027-01-16', 6, 'Sun10', 'Sat16'],
  ])('on %s, that day is picked among seven', async (_name, today, at, first, last) => {
    school.tenantNow = schoolNow(today, '09:00');
    renderLessons(<LessonsPage />);
    await screen.findByText('No lessons this day');
    expect(days()).toHaveLength(7);
    expect([days()[0].textContent, days()[6].textContent]).toEqual([first, last]);
    expect(days().map((d) => d.getAttribute('aria-pressed'))).toEqual(days().map((_, i) => String(i === at)));
    expect(days()[at]).toHaveAccessibleName(/, today$/);
  });

  it('the search button opens List, and there is a way back and to Month', async () => {
    renderLessons(<LessonsPage />);
    await screen.findByText('No lessons this day');
    press('Search lessons');
    expect(await screen.findByRole('table', { name: 'Lessons' })).toBeInTheDocument();
    press('Month');
    expect(await screen.findByText('January 2027')).toBeInTheDocument();
    press('Days');
    expect(await screen.findByText('No lessons this day')).toBeInTheDocument();
  });
});

describe('links to this page', () => {
  it('openSmartBooking opens the booking form', async () => {
    renderLessons(<LessonsPage />, { openSmartBooking: true });
    expect(await screen.findByRole('dialog', { name: 'Book a lesson' })).toBeInTheDocument();
  });

  it('scrollToTable opens List on what is scheduled', async () => {
    school.lessons = [lessonOn(THURSDAY, 'Ava Mitchell', '18:00', '19:00'), lessonOn(THURSDAY, 'Eli Foster', '08:00', '10:00', { status: 'completed' })];
    renderLessons(<LessonsPage />, { scrollToTable: true });
    expect(await screen.findByText('Ava Mitchell')).toBeInTheDocument();
    expect(pressed('List')).toBe(true);
    expect(screen.queryByText('Eli Foster')).not.toBeInTheDocument();
  });

  it("Home's week line opens the day that was clicked", async () => {
    renderLessons(<LessonsPage />, { openDay: '2027-01-19' });
    await waitFor(() => expect(screen.getByTestId('shown-dates')).toHaveTextContent('Tue, Jan 19'));
    expect(pressed('Day')).toBe(true);
  });

  it('a Sunday opened from Home is in the week it starts', async () => {
    renderLessons(<LessonsPage />, { openDay: '2027-01-17' });
    await waitFor(() => expect(screen.getByTestId('shown-dates')).toHaveTextContent('Sun, Jan 17'));
    press('Week');
    await waitFor(() => expect(screen.getByTestId('shown-dates')).toHaveTextContent('Jan 17 to 23'));
  });
});

describe('keyboard shortcuts', () => {
  const at = () => screen.getByTestId('shown-dates').textContent;

  it('1 to 4 change the view; left, right and T the dates', async () => {
    renderLessons(<LessonsPage />);
    await screen.findByText('No lessons this week');
    key('ArrowRight');
    await waitFor(() => expect(at()).toBe('Jan 17 to 23'));
    key('t');
    await waitFor(() => expect(at()).toBe('Jan 10 to 16'));
    key('1');
    expect(pressed('Day')).toBe(true);
    key('ArrowLeft');
    expect(at()).toBe('Wed, Jan 13');
    key('3');
    await waitFor(() => expect(at()).toBe('January 2027'));
    key('ArrowRight');
    await waitFor(() => expect(at()).toBe('February 2027'));
    key('4');
    expect(pressed('List')).toBe(true);
    key('2');
    expect(pressed('Week')).toBe(true);
  });

  it('N books and ? helps; neither runs behind an open dialog', async () => {
    renderLessons(<LessonsPage />);
    await screen.findByText('No lessons this week');
    key('?');
    const help = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(help).toHaveTextContent(/Day.*Week.*Month.*List/);
    key('4');
    key('n');
    expect(pressed('Week')).toBe(true);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    key('Escape', help);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    key('n');
    expect(await screen.findByRole('dialog', { name: 'Book a lesson' })).toBeInTheDocument();
    key('4');
    expect(pressed('Week')).toBe(true);
  });

  it('do nothing while typing, choosing, in a menu, with Ctrl, or with any other dialog open', async () => {
    renderLessons(<LessonsPage />);
    await screen.findByText('No lessons this week');
    const extra = document.createElement('div');
    extra.innerHTML = '<textarea></textarea><div contenteditable="true" tabindex="0"></div><div role="menu" tabindex="0"><button role="menuitem"></button></div>';
    document.body.append(extra);
    for (const box of [screen.getByRole('combobox', { name: 'Instructor' }), ...extra.querySelectorAll('textarea, [contenteditable]')]) key('4', box);
    key('4', extra.querySelector('[role=menuitem]')!);
    expect(pressed('Week')).toBe(true);
    // An open menu blocks them wherever the focus is.
    key('4');
    expect(pressed('Week')).toBe(true);
    extra.innerHTML = '<div role="dialog"></div>';
    key('4');
    expect(pressed('Week')).toBe(true);
    extra.innerHTML = '<div data-modal></div>';
    key('4');
    expect(pressed('Week')).toBe(true);
    extra.remove();
    key('4', document.body, { ctrlKey: true });
    key('4', document.body, { metaKey: true });
    expect(pressed('Week')).toBe(true);
    key('4');
    expect(pressed('List')).toBe(true);
  });
});

describe('Month', () => {
  const month = async (state?: object) => {
    sessionStorage.setItem('lessons-view-mode', 'calendar');
    renderLessons(<LessonsPage />, state);
    await screen.findByRole('table', { name: 'January 2027' });
    await quiet();
  };
  const day = (name: string) => screen.getByRole('button', { name: new RegExp(`${name}\\b`) });

  it('loads the whole month and opens Day', async () => {
    school.lessons = [
      lessonOn('2027-01-01', 'New Year', '08:00', '10:00', { status: 'completed' }),
      lessonOn('2027-01-31', 'Last Day', '08:00', '10:00', { instructorId: 'i-luis' }),
      lessonOn('2027-01-31', 'Gone', '08:00', '10:00', { status: 'cancelled' }),
    ];
    await month();
    expect(sent('GET /lessons/date-range').map((c) => c.query)).toEqual([{ startDate: '2027-01-01', endDate: '2027-01-31' }]);
    expect(day('January 1')).toHaveAccessibleName('Friday, January 1, 1 lesson: 1 completed. With Dana Kim. Open this day');
    expect(day('January 31')).toHaveAccessibleName('Sunday, January 31, 1 lesson: 1 scheduled, 1 cancelled. With Dana Kim, Luis Ortega. Open this day');
    expect(day('January 14')).toHaveAttribute('aria-current', 'date');
    fireEvent.click(day('January 31'));
    expect(screen.getByTestId('shown-dates')).toHaveTextContent('Sun, Jan 31');
    expect(await screen.findByRole('button', { name: /^Last Day,/ })).toBeInTheDocument();
  });

  it('counts only the chosen instructor', async () => {
    school.lessons = [lessonOn(THURSDAY, 'A B', '08:00', '10:00'), lessonOn(THURSDAY, 'C D', '08:00', '10:00', { instructorId: 'i-luis' })];
    await month();
    expect(day('January 14')).toHaveTextContent('2 lessons');
    fireEvent.change(screen.getByRole('combobox', { name: 'Instructor' }), { target: { value: 'i-luis' } });
    expect(day('January 14')).toHaveTextContent('1 lesson');
  });

  it('has no guess at what is open, and none of the figures made from it', async () => {
    school.hours = [1, 2, 3, 4, 5].map((dayOfWeek) => ({ instructorId: 'i-dana', dayOfWeek, startTime: '08:00:00', endTime: '17:00:00', isActive: true }));
    school.slots = [slot('i-dana', '2027-01-15', '08:00', '10:00')];
    school.lessons = [lessonOn(THURSDAY, 'A B', '08:00', '10:00')];
    await month();
    fireEvent.mouseEnter(day('January 14'));
    await new Promise((r) => setTimeout(r, 250));
    expect(document.body).not.toHaveTextContent(/open slot|\d open|FULL|Fully booked|Utilization|Available|Limited|Lessons This Month/);
    // Who works that day is still there.
    expect(day('January 15')).toHaveTextContent('Dana');
  });
});

describe('List', () => {
  const list = async () => {
    sessionStorage.setItem('lessons-view-mode', 'table');
    renderLessons(<LessonsPage />);
    await screen.findByRole('table', { name: 'Lessons' });
    await quiet();
  };

  it('says plainly how many lessons it searches', async () => {
    for (let i = 0; i < 70; i += 1) school.lessons.push(lessonOn('2027-01-20', `Pupil${i} A`, '08:00', '10:00'));
    await list();
    expect(screen.getByText('Searching the 50 lessons on this page')).toBeInTheDocument();
    press('Next');
    expect(await screen.findByText('Searching the 20 lessons on this page')).toBeInTheDocument();
  });

  it('"This Week" is the calendar\'s week, as a heading and as a filter', async () => {
    school.tenantNow = { ...schoolNow(THURSDAY, '13:15'), weekStart: '2027-01-10', weekEnd: '2027-01-16' };
    school.lessons = [
      lessonOn('2027-01-09', 'Sat Before', '08:00', '10:00'),
      lessonOn('2027-01-10', 'Sun First', '08:00', '10:00'),
      lessonOn('2027-01-16', 'Sat Last', '08:00', '10:00'),
      lessonOn('2027-01-17', 'Sun Next', '08:00', '10:00'),
      lessonOn('2027-01-21', 'Thu Next', '08:00', '10:00'),
    ];
    await list();
    const lines = () => within(screen.getByRole('table', { name: 'Lessons' })).getAllByRole('row').slice(1).map((r) => r.querySelector('h3, td:nth-child(2)')?.textContent);
    expect(lines()).toEqual(['This Week', 'Sat Last', 'Later', 'Sun Next', 'Thu Next', 'Past', 'Sun First', 'Sat Before']);
    press('This Week');
    expect(lines()).toEqual(['This Week', 'Sat Last', 'Past', 'Sun First']);
    press('Week');
    await screen.findByText('Sat L.');
    expect(sent('GET /lessons/date-range')[0].query).toEqual({ startDate: '2027-01-10', endDate: '2027-01-16' });
  });

  it('on a Saturday, Sunday is tomorrow and the rest of its week is later', async () => {
    school.tenantNow = schoolNow('2027-01-16', '09:00');
    school.lessons = [lessonOn('2027-01-17', 'Sun Next', '08:00', '10:00'), lessonOn('2027-01-18', 'Mon Next', '08:00', '10:00')];
    await list();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Tomorrow', 'Later']);
  });

  it('searches, filters by instructor, and keeps the History', async () => {
    school.lessons = [
      lessonOn('2027-01-20', 'Ava Mitchell', '08:00', '10:00', { createdByName: 'Sam Owner' }),
      lessonOn('2027-01-20', 'Zoe Adams', '08:00', '10:00', { instructorId: 'i-luis' }),
    ];
    await list();
    expect(screen.getByRole('columnheader', { name: 'History' })).toBeInTheDocument();
    expect(screen.getAllByText(/Created by Sam Owner/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole('textbox', { name: /search/i }), { target: { value: 'zoe' } });
    expect(screen.queryByText('Ava Mitchell')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: /search/i }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Instructor' }), { target: { value: 'i-dana' } });
    expect(screen.getByText('Ava Mitchell')).toBeInTheDocument();
    expect(screen.queryByText('Zoe Adams')).not.toBeInTheDocument();
  });

  it('a row action asks first, and a failure is said', async () => {
    const lesson = lessonOn('2027-01-20', 'Ava Mitchell', '08:00', '10:00');
    school.lessons = [lesson];
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await list();
    press('Cancel lesson');
    expect(ask).toHaveBeenCalledWith('Are you sure you want to cancel this lesson?');
    expect(sent(`POST /lessons/${lesson.id}/cancel`)).toHaveLength(0);
    ask.mockReturnValue(true);
    school.fail[`POST /lessons/${lesson.id}/cancel`] = 409;
    press('Cancel lesson');
    expect(await screen.findByText('Refused 409')).toBeInTheDocument();
    school.fail = {};
    press('Cancel lesson');
    expect(await screen.findByText('Lesson cancelled successfully')).toBeInTheDocument();
  });

  it('can still correct a no-show to completed from its status', async () => {
    const lesson = lessonOn('2027-01-10', 'Ava Mitchell', '08:00', '10:00', { status: 'no_show' });
    school.lessons = [lesson];
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await list();
    press(/^No Show\d/);
    fireEvent.click(screen.getByText('no show'));
    press('Completed');
    await waitFor(() => expect(sent(`POST /lessons/${lesson.id}/complete`).map((c) => c.body)).toEqual([{ allowCorrection: true }]));
  });

  it('keys do nothing while the status menu is open', async () => {
    school.lessons = [lessonOn(THURSDAY, 'Nora Hayes', '15:00', '16:00')];
    sessionStorage.setItem('lessons-view-mode', 'list');
    renderLessons(<LessonsPage />);
    const row = (await screen.findByText('Nora Hayes')).closest('tr')!;
    fireEvent.click(within(row).getAllByText('scheduled')[0]);
    expect(within(row).getByRole('button', { name: 'Completed' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: '1' });
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('has no Cards view and no "Today\'s Schedule"', async () => {
    await list();
    expect(screen.queryByRole('button', { name: /cards/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Today's Schedule")).not.toBeInTheDocument();
  });
});
