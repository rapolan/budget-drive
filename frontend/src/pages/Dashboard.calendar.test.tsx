import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { at, book, home, installHome, lessonAt, place, removeHome, renderHome, student, type HomeRole } from '@/test/homePage';
import { slot } from '@/test/lessonsPage';
import { DashboardPage } from './Dashboard';
import { LessonsPage } from './Lessons';

// Home's week strip and day from 1024px up, and Tomorrow from 1600px
// (docs/ARCHITECTURE.md §104). Today is Monday, August 17, 2026, noon.
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/homePage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/homePage')).tenantContext);

beforeEach(() => installHome());
afterEach(() => {
  cleanup();
  removeHome();
  vi.useRealTimers();
  window.sessionStorage.clear();
});

const [SUN, MON, TUE, THU, FRI, SAT] = ['16', '17', '18', '20', '21', '22'].map((d) => `2026-08-${d}`);
const on = (date: string, name: string, start: string, end: string, more: object = {}) => lessonAt(name, start, end, { date, ...more });
const ADDRESS = '512 Third Ave, Chula Vista, CA 91910';

const strip = () => screen.findByRole('group', { name: 'Days of the week' });
const days = async () => within(await strip()).getAllByRole('button', { name: /day, / }).map((b) => b.getAttribute('aria-label'));
const dayButton = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}(,|$)`) });
const pick = async (name: string) => fireEvent.click(await dayButton(name));
const press = (name: string | RegExp, where: HTMLElement = document.body) => fireEvent.click(within(where).getByRole('button', { name }));
const block = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}, \\d`) });
const noBlock = (name: string) => expect(screen.queryByRole('button', { name: new RegExp(`^${name}, \\d`) })).not.toBeInTheDocument();
const open = () => screen.queryAllByRole('button', { name: /^Open time/ }).map((b) => b.getAttribute('aria-label'));
const asked = (call: string) => home.requests.filter((r) => r.call === call);
const ranges = () => asked('GET /lessons/date-range').map((r) => `${r.query.startDate} ${r.query.endDate}`);
const title = (name: string) => screen.findByRole('heading', { level: 1, name });
/** Nothing on its way any more. */
const settle = async () => {
  await screen.findByRole('heading', { name: 'To mark' });
  let before = -1;
  while (before !== home.calls.length) {
    before = home.calls.length;
    await act(() => new Promise((r) => setTimeout(r, 40)));
  }
};
const show = () => renderHome(<DashboardPage />);

describe('the week strip', () => {
  it('has Sunday to Saturday with the lessons of each day, cancelled and no-show left out', async () => {
    book(
      on(SUN, 'A', '09:00', '10:00', { status: 'completed' }),
      on(MON, 'B', '09:00', '10:00'),
      on(MON, 'C', '14:00', '15:00'),
      on(MON, 'D', '14:00', '15:00', { status: 'cancelled' }),
      on(MON, 'E', '14:00', '15:00', { status: 'no_show' }),
      on(FRI, 'F', '14:00', '15:00'),
      on('2026-08-23', 'G', '14:00', '15:00')
    );
    show();
    expect(await days()).toEqual([
      'Sunday, August 16, 1 lesson',
      'Monday, August 17, today, 2 lessons',
      'Tuesday, August 18, 0 lessons',
      'Wednesday, August 19, 0 lessons',
      'Thursday, August 20, 0 lessons',
      'Friday, August 21, 1 lesson',
      'Saturday, August 22, 0 lessons',
    ]);
    expect(await screen.findByText(/^2 lessons, 0 done/)).toBeInTheDocument();
    expect(await dayButton('Monday, August 17')).toHaveTextContent('Mon 17');
  });

  it('goes over New Year, and reads whole weeks', async () => {
    home.tenantNow = at('2026-12-31', '12:00');
    book(on('2026-12-31', 'Old Year', '14:00', '15:00'), on('2027-01-01', 'New Year', '09:00', '10:00'), on('2027-01-04', 'Next Week', '09:00', '10:00'));
    show();
    expect(await days()).toEqual([
      'Sunday, December 27, 0 lessons',
      'Monday, December 28, 0 lessons',
      'Tuesday, December 29, 0 lessons',
      'Wednesday, December 30, 0 lessons',
      'Thursday, December 31, today, 1 lesson',
      'Friday, January 1, 1 lesson',
      'Saturday, January 2, 0 lessons',
    ]);
    await pick('Friday, January 1');
    await block('New Year');
    press('Next week');
    await pick('Monday, January 4');
    await block('Next Week');
    expect(ranges()).toEqual(['2026-12-27 2027-01-02', '2027-01-03 2027-01-09']);
  });

  it('shows a picked day on Home, by its name; the title stays on today; Today goes back', async () => {
    book(on(MON, 'Mia Torres', '14:00', '15:00'), on(FRI, 'Fay Friday', '09:00', '10:00'), on(FRI, 'Gus Friday', '11:00', '12:00'));
    show();
    await block('Mia Torres');
    const monday = await dayButton('Monday, August 17');
    const friday = await dayButton('Friday, August 21');
    expect([monday, friday].map((b) => [b.getAttribute('aria-pressed'), b.getAttribute('aria-current')])).toEqual([['true', 'date'], ['false', null]]);
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument();

    fireEvent.click(friday);
    await block('Fay Friday');
    noBlock('Mia Torres');
    expect(place.path).toBe('/');
    expect(screen.getByRole('heading', { level: 2, name: 'Friday, August 21' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Monday' })).toBeInTheDocument();
    expect(screen.getByText('1 lesson, 0 done')).toBeInTheDocument();
    expect([monday, friday].map((b) => [b.getAttribute('aria-pressed'), b.getAttribute('aria-current')])).toEqual([['false', 'date'], ['true', null]]);
    expect(monday.className).not.toBe((await dayButton('Tuesday, August 18')).className);
    // One read of the week for all of it.
    expect(ranges()).toEqual([`${SUN} ${SAT}`]);

    press('Today');
    await block('Mia Torres');
    expect(screen.queryByRole('heading', { name: 'Friday, August 21' })).not.toBeInTheDocument();
    // The button that was pressed is gone; the focus is on the day it led to.
    await waitFor(() => expect(monday).toHaveFocus());
  });

  it('the arrows go a week at a time, there and back', async () => {
    book(on('2026-08-24', 'Next Nina', '09:00', '10:00'), on('2026-08-10', 'Last Lou', '09:00', '10:00', { status: 'completed' }));
    show();
    await strip();
    press('Next week');
    await block('Next Nina');
    expect((await days())[0]).toBe('Sunday, August 23, 0 lessons');
    expect(screen.getByRole('heading', { name: 'Monday, August 24' })).toBeInTheDocument();
    press('Previous week');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument());
    press('Previous week');
    await block('Last Lou');
    expect((await days())[6]).toBe('Saturday, August 15, 0 lessons');
    await title('Monday');
  });

  it('fast clicks with slow answers never put one day\'s lessons under another day\'s name', async () => {
    const release: Record<string, () => void> = {};
    book(on(MON, 'Mia Torres', '14:00', '15:00'), on('2026-08-24', 'Week One', '09:00', '10:00'), on('2026-08-31', 'Week Two', '09:00', '10:00'));
    show();
    await block('Mia Torres');
    home.holdWhen = (call, query) => (call === 'GET /lessons/date-range' ? new Promise((r) => (release[query.startDate] = r)) : undefined);
    const truth = () => {
      const heading = screen.queryByRole('heading', { level: 2, name: /^\w+day, / })?.textContent ?? 'today';
      const pressed = document.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label') ?? '';
      const shown = ['Mia Torres', 'Week One', 'Week Two'].filter((n) => screen.queryByRole('button', { name: new RegExp(`^${n}, \\d`) }));
      return [heading, pressed, ...shown].join(' | ');
    };
    const now = 'today | Monday, August 17, today, 1 lesson | Mia Torres';
    press('Next week');
    press('Next week');
    await waitFor(() => expect(Object.keys(release)).toEqual(['2026-08-23', '2026-08-30']));
    expect(truth()).toBe(now);
    // The first one comes late, when nobody waits for it any more.
    await act(async () => release['2026-08-30']());
    await block('Week Two');
    expect(truth()).toBe('Monday, August 31 | Monday, August 31, 1 lesson | Week Two');
    await act(async () => release['2026-08-23']());
    expect(truth()).toBe('Monday, August 31 | Monday, August 31, 1 lesson | Week Two');
    press('Today');
    await block('Mia Torres');
    expect(truth()).toBe(now);
  });

  it('a week that did not load says so, keeps the strip, and can be tried again', async () => {
    book(on(MON, 'Mia Torres', '14:00', '15:00'), on('2026-08-24', 'Next Nina', '09:00', '10:00'));
    show();
    await block('Mia Torres');
    home.fail['GET /lessons/date-range'] = 500;
    press('Next week');
    expect(await screen.findByText("The lessons didn't load.")).toBeInTheDocument();
    expect(screen.queryByText(/No lessons/)).not.toBeInTheDocument();
    // No numbers that nobody knows.
    expect((await days())[1]).toBe('Monday, August 24');
    noBlock('Mia Torres');
    // Today is known, and still in the title.
    expect(screen.getByText('1 lesson, 0 done')).toBeInTheDocument();
    home.fail = {};
    press('Try again');
    await block('Next Nina');
  });

  it("today that did not load is said, also while another week is shown", async () => {
    home.holdWhen = () => undefined;
    book(on('2026-08-24', 'Next Nina', '09:00', '10:00'));
    home.fail['GET /lessons/date-range'] = 500;
    show();
    expect(await screen.findByText("The lessons didn't load.")).toBeInTheDocument();
    home.fail = {};
    press('Next week');
    await block('Next Nina');
    expect(screen.getByText("Today's lessons didn't load.")).toBeInTheDocument();
    expect(screen.queryByText(/No lessons/)).not.toBeInTheDocument();
    press('Try again');
    expect(await screen.findByText('No lessons')).toBeInTheDocument();
  });
});

describe('midnight', () => {
  const tick = () => act(() => vi.advanceTimersByTimeAsync(60_000));
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));

  it('takes a Home that shows today to the new day, also into a new week', async () => {
    home.tenantNow = at(SAT, '23:59');
    book(on(SAT, 'Sam Saturday', '10:00', '11:00', { status: 'completed' }), on('2026-08-23', 'Sue Sunday', '09:00', '10:00'));
    show();
    await block('Sam Saturday');
    await tick();
    await title('Sunday');
    await block('Sue Sunday');
    noBlock('Sam Saturday');
    expect(await dayButton('Sunday, August 23')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument();
  });

  it('leaves a day somebody picked, and says it is not today', async () => {
    home.tenantNow = at(MON, '23:59');
    book(on(FRI, 'Fay Friday', '09:00', '10:00'), on(MON, 'Mia Torres', '10:00', '11:00', { status: 'completed' }));
    show();
    await pick('Friday, August 21');
    await block('Fay Friday');
    await tick();
    await title('Tuesday');
    await block('Fay Friday');
    expect(screen.getByRole('heading', { name: 'Friday, August 21' })).toBeInTheDocument();
    expect(await dayButton('Tuesday, August 18')).toHaveAttribute('aria-current', 'date');
    press('Today');
    expect(await dayButton('Tuesday, August 18')).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps an open lesson open', async () => {
    home.tenantNow = at(SAT, '23:59');
    book(on(SAT, 'Sam Saturday', '10:00', '11:00'));
    show();
    fireEvent.click(await block('Sam Saturday'));
    await screen.findByRole('dialog', { name: 'Lesson details' });
    await tick();
    await title('Sunday');
    expect(screen.getByRole('dialog', { name: 'Lesson details' })).toBeInTheDocument();
  });
});

describe.each([
  ['America/New_York', '2026-08-18T04:30:00Z'],
  ['Pacific/Kiritimati', '2026-08-17T20:00:00Z'],
  ['Pacific/Pago_Pago', '2019-07-04T03:00:00Z'],
])('a browser in %s that says %s', (zone, now) => {
  const realZone = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = zone;
    vi.useFakeTimers({ now: new Date(now), shouldAdvanceTime: true });
  });
  afterEach(() => {
    process.env.TZ = realZone;
  });

  it("changes nothing: the school's today, week, picked day and booking", async () => {
    book(on(MON, 'Mia Torres', '14:00', '15:00'), on(SAT, 'Sam Saturday', '09:00', '10:00'));
    home.slots = [slot('i2', SAT, '14:45', '16:45')];
    show();
    await title('Monday');
    expect(await dayButton('Monday, August 17')).toHaveAttribute('aria-current', 'date');
    await pick('Saturday, August 22');
    await block('Sam Saturday');
    expect(screen.getByRole('heading', { name: 'Saturday, August 22' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^Open time/ }));
    expect(await screen.findByRole('dialog', { name: 'Book a lesson' })).toHaveTextContent('Book a lessonWho is the lesson for?');
    expect(ranges()).toEqual([`${SUN} ${SAT}`]);
  });
});

describe('the day', () => {
  it('has a row for every active instructor, with how many are done and nothing for none', async () => {
    home.instructors.push({ id: 'i3', fullName: 'Gone Gary', status: 'inactive' }, { id: 'i4', fullName: 'Left Lena', status: 'inactive' });
    book(
      on(MON, 'A', '08:00', '09:00', { status: 'completed' }),
      on(MON, 'B', '09:00', '10:00', { status: 'completed' }),
      on(MON, 'C', '13:00', '14:00'),
      on(MON, 'D', '15:00', '16:00'),
      on(MON, 'E', '16:00', '17:00', { status: 'cancelled' }),
      on(MON, 'F', '16:00', '17:00', { status: 'no_show' }),
      on(MON, 'G', '09:00', '10:00', { instructorId: 'i4' })
    );
    show();
    await block('A');
    expect(screen.getAllByTestId('grid-row').map((r) => r.textContent)).toEqual(['Devon Ashby', 'Left Lena0 of 1 done', 'Marcus Webb2 of 4 done']);
    await pick('Tuesday, August 18');
    await waitFor(() => expect(screen.getAllByTestId('grid-row').map((r) => r.textContent)).toEqual(['Devon Ashby', 'Marcus Webb']));
  });

  it('is drawn in the width there is, an evening lesson included; only a very long day scrolls', async () => {
    book(on(MON, 'Ruby Chen', '19:00', '21:00'), on(TUE, 'Late Larry', '21:00', '22:30'));
    show();
    const ruby = await block('Ruby Chen');
    const drawing = () => (screen.getByTestId('day-grid').firstElementChild as HTMLElement).style;
    const { left, width } = ruby.closest('li')!.style;
    expect(parseFloat(left) + parseFloat(width)).toBeCloseTo(100, 3);
    // 13 hours of 1366px have about 80px each.
    expect(drawing().minWidth).toBe(`${124 + 13 * 76}px`);
    await pick('Tuesday, August 18');
    await block('Late Larry');
    expect(drawing().minWidth).toBe(`${124 + 15 * 76}px`);
  });

  it('a finished lesson is a check and its time, and still "done" to a screen reader', async () => {
    book(on(MON, 'Ava Mitchell', '08:00', '10:00', { status: 'completed' }));
    show();
    const done = await block('Ava Mitchell');
    expect(done).toHaveAccessibleName('Ava Mitchell, 8:00 AM to 10:00 AM, Marcus Webb, done');
    expect(within(done).getByTestId('block-state').textContent).toBe('8:00');
    expect(within(done).getByTestId('block-state').querySelector('svg')).toBeInTheDocument();
  });

  it('has the line for now only on today', async () => {
    book(on(MON, 'Mia Torres', '14:00', '15:00'), on(FRI, 'Fay Friday', '09:00', '13:00'));
    show();
    await block('Mia Torres');
    expect(screen.getByTestId('now-line')).toBeInTheDocument();
    await pick('Friday, August 21');
    expect(await block('Fay Friday')).toHaveAccessibleName(/upcoming$/);
    expect(screen.queryByTestId('now-line')).not.toBeInTheDocument();
  });

  it('without lessons keeps its rows and open times', async () => {
    home.slots = [slot('i2', THU, '14:45', '16:45')];
    show();
    await pick('Thursday, August 20');
    expect(await screen.findByText('No lessons on this day')).toBeInTheDocument();
    expect(screen.getAllByTestId('grid-row')).toHaveLength(2);
    await waitFor(() => expect(open()).toEqual(['Open time, 2:45 PM to 4:45 PM, Devon Ashby. Book it']));
  });

  it('without instructors too has the message with Book a lesson', async () => {
    home.instructors = [];
    show();
    expect(await screen.findByText('No lessons today')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Book a lesson' })).toHaveLength(2);
    expect(screen.queryByTestId('day-grid')).not.toBeInTheDocument();
  });

  it('shows the pickup city from 1600px only, and never a guess', async () => {
    const lessons = () => book(on(MON, 'Mia Torres', '14:00', '16:00', { pickupAddress: ADDRESS }), on(MON, 'Max Hill', '08:00', '10:00', { pickupAddress: 'Lincoln High School' }));
    lessons();
    const { unmount } = show();
    expect(await block('Mia Torres')).not.toHaveTextContent('Chula Vista');
    unmount();
    installHome({ width: 1600 });
    lessons();
    show();
    expect(await block('Mia Torres')).toHaveTextContent('Chula Vista');
    expect(await block('Max Hill')).not.toHaveTextContent('Lincoln');
  });
});

const person = (s: { id: string; fullName: string }) => ({ type: 'student', id: s.id, name: s.fullName, phone: null, email: null, status: 'active', archivedAt: null });

describe('open times on Home', () => {
  const FRIDAY_SLOT = () => slot('i2', FRI, '14:45', '16:45');

  it.each(['owner', 'admin', 'staff'] as HomeRole[])('%s: a click opens the form with instructor, day and time, and the booking shows', async (role) => {
    home.role = role;
    home.slots = [FRIDAY_SLOT(), slot('i1', MON, '13:00', '15:00')];
    home.students = [student('New Student', { email: 'new@example.com', address: '9 Oak St, Bonita, CA 91902' })];
    home.people = [person(home.students[0])];
    show();
    expect(await screen.findByText('1:00 open')).toBeInTheDocument();
    await pick('Friday, August 21');
    await waitFor(() => expect(open()).toEqual(['Open time, 2:45 PM to 4:45 PM, Devon Ashby. Book it']));
    fireEvent.click(screen.getByRole('button', { name: /^Open time/ }));
    const form = await screen.findByRole('dialog', { name: 'Book a lesson' });
    expect(form).toHaveTextContent('Who is the lesson for?');
    fireEvent.change(within(form).getByRole('searchbox'), { target: { value: 'New' } });
    fireEvent.click(await within(form).findByRole('button', { name: /^New Student/ }));
    await within(form).findByRole('heading', { name: 'Check and book' });
    expect(form).toHaveTextContent('Devon Ashby');
    expect(form).toHaveTextContent('Fri, Aug 21, 2:45 PM');
    expect(form).toHaveTextContent('2-hour drive');
    const before = asked('POST /availability/find-slots').length;
    fireEvent.click(within(form).getByRole('button', { name: 'Book the lesson' }));
    await waitFor(() => expect(asked('POST /lessons')).toHaveLength(1));
    expect(asked('POST /lessons')[0].body).toMatchObject({ instructorId: 'i2', date: FRI, startTime: '14:45:00', endTime: '16:45:00', duration: 120 });
    expect(await dayButton('Friday, August 21')).toHaveAccessibleName(/1 lesson$/);
    await waitFor(() => expect(asked('POST /availability/find-slots').length).toBeGreaterThan(before));
    expect(home.refused).toEqual([]);
  });

  it('while they load there is no line about it, and the lessons are there', async () => {
    let release = () => {};
    home.holdWhen = (call) => (call === 'POST /availability/find-slots' ? new Promise((r) => (release = r)) : undefined);
    home.slots = [slot('i2', MON, '14:45', '16:45')];
    book(on(MON, 'Mia Torres', '14:00', '15:00'));
    show();
    await block('Mia Torres');
    await waitFor(() => expect(asked('POST /availability/find-slots')).toHaveLength(1));
    expect(open()).toEqual([]);
    expect(screen.queryByText(/couldn't be loaded/)).not.toBeInTheDocument();
    await act(async () => release());
    expect(await screen.findByText('2:45 open')).toBeInTheDocument();
  });

  it('when they fail, one line says so and the lessons stay', async () => {
    home.fail['POST /availability/find-slots'] = 500;
    home.slots = [slot('i2', MON, '14:45', '16:45')];
    book(on(MON, 'Mia Torres', '14:00', '15:00'));
    show();
    expect(await screen.findByText("Open times couldn't be loaded")).toBeInTheDocument();
    await block('Mia Torres');
    expect(open()).toEqual([]);
  });

  it('are the same as in Lessons for the same day', async () => {
    book(on(FRI, 'Fay Friday', '09:00', '10:00'));
    home.slots = [
      slot('i1', FRI, '08:00', '10:00'), // in the way
      slot('i1', FRI, '10:10', '12:10'), // inside the buffer
      slot('i1', FRI, '10:15', '12:15'),
      slot('i2', FRI, '14:45', '16:45'),
      slot('i2', SAT, '08:00', '10:00'),
    ];
    const { unmount } = show();
    await pick('Friday, August 21');
    await waitFor(() => expect(open()).toHaveLength(2));
    const here = open();
    const request = asked('POST /availability/find-slots').map((r) => r.body);
    unmount();
    home.requests = [];
    window.sessionStorage.setItem('lessons-view-mode', 'day');
    renderHome(<LessonsPage />);
    await screen.findByTestId('day-grid');
    for (let i = 0; i < 4; i += 1) press('Next day');
    await block('Fay Friday');
    await waitFor(() => expect(open()).toHaveLength(2));
    expect(open()).toEqual(here);
    expect(asked('POST /availability/find-slots').map((r) => r.body)).toEqual(request);
  });

  it('on a Sunday only one of the two works', async () => {
    home.slots = [slot('i2', '2026-08-23', '09:00', '11:00'), slot('i2', '2026-08-23', '11:15', '13:15')];
    show();
    await strip();
    press('Next week');
    await screen.findByRole('heading', { name: 'Monday, August 24' });
    await pick('Sunday, August 23');
    await waitFor(() => expect(open()).toEqual(['Open time, 9:00 AM to 11:00 AM, Devon Ashby. Book it', 'Open time, 11:15 AM to 1:15 PM, Devon Ashby. Book it']));
    expect(screen.getAllByTestId('grid-row').map((r) => r.textContent)).toEqual(['Devon Ashby', 'Marcus Webb']);
  });

  it('a day that is over asks for none', async () => {
    show();
    await strip();
    await settle();
    home.requests = [];
    press('Previous week');
    await screen.findByRole('heading', { name: 'Monday, August 10' });
    await settle();
    expect(asked('POST /availability/find-slots')).toEqual([]);
  });
});

describe('the lesson panel on another day', () => {
  const details = () => screen.findByRole('dialog', { name: 'Lesson details' });

  it.each([
    // 9:00 is over today, but not on Friday.
    ['Friday, August 21', FRI, true],
    ['Sunday, August 16', SUN, false],
  ])('%s: can be rescheduled: %s', async (name, date, can) => {
    book(on(date, 'Ava Mitchell', '09:00', '10:00'));
    show();
    await pick(name);
    fireEvent.click(await block('Ava Mitchell'));
    const panel = await details();
    expect(Boolean(within(panel).queryByRole('button', { name: /Reschedule/ }))).toBe(can);
    if (!can) return;
    press(/Reschedule/, panel);
    const form = await screen.findByRole('dialog', { name: 'Move a lesson for Ava Mitchell' });
    expect(form).toHaveTextContent('Now booked');
  });

  it('marks a lesson of an earlier day, once for a double click, and the day follows', async () => {
    book(on(SUN, 'Ava Mitchell', '09:00', '10:00', { id: 'x' }));
    show();
    await pick('Sunday, August 16');
    fireEvent.click(await block('Ava Mitchell'));
    press(/^(Completed|Mark Complete|Complete)/i, await details());
    const yes = within(await screen.findByRole('dialog', { name: 'Mark as completed?' })).getByRole('button', { name: 'Mark completed' });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(async () => expect(await block('Ava Mitchell')).toHaveAccessibleName(/done$/));
    expect(asked('POST /lessons/x/complete')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Sunday, August 16' })).toBeInTheDocument();
    expect(await screen.findByText('All lessons are marked')).toBeInTheDocument();
  });

  it('cancelling a lesson takes it out of the strip and the day\'s count', async () => {
    book(on(FRI, 'Ava Mitchell', '09:00', '10:00', { id: 'x' }));
    show();
    await pick('Friday, August 21');
    fireEvent.click(await block('Ava Mitchell'));
    press(/Cancel Lesson|^Cancel$/i, await details());
    press('Cancel lesson', await screen.findByRole('dialog', { name: 'Cancel this lesson?' }));
    await waitFor(async () => expect(await dayButton('Friday, August 21')).toHaveAccessibleName(/ 0 lessons$/));
    expect(await screen.findByText('No lessons on this day')).toBeInTheDocument();
  });

  it('a lesson of today that ends is asked about also while another day is shown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    book(on(MON, 'Ava Mitchell', '11:00', '12:01'), on(FRI, 'Fay Friday', '09:00', '10:00'));
    show();
    await screen.findByText('All lessons are marked');
    await pick('Friday, August 21');
    await block('Fay Friday');
    home.tenantNow = { ...home.tenantNow, currentTime: '12:02' };
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(await screen.findByRole('button', { name: 'Completed: Ava Mitchell' })).toBeInTheDocument();
    expect(screen.getByText('1 lesson, 0 done, 1 to mark')).toBeInTheDocument();
  });
});

describe('where it reads from', () => {
  it("today's lessons do not wait for the list of 1,000, nor fall with it", async () => {
    book(on(MON, 'Mia Torres', '14:00', '15:00'));
    home.fail['GET /lessons'] = 500;
    show();
    await block('Mia Torres');
    expect(screen.getByText(/^1 lesson, 0 done/)).toBeInTheDocument();
    // Follow-ups need that list, so nobody is told that nothing needs them.
    expect(await screen.findByText("Part of this list didn't load.")).toBeInTheDocument();
    expect(screen.queryByText('Nothing needs you right now')).not.toBeInTheDocument();
  });

  it('shares its answers with Lessons', async () => {
    book(on(MON, 'Mia Torres', '14:00', '15:00'));
    let go: (page: string) => void = () => undefined;
    const { useState } = await import('react');
    const App = () => {
      const [page, setPage] = useState('home');
      go = setPage;
      return page === 'home' ? <DashboardPage /> : <LessonsPage />;
    };
    window.sessionStorage.setItem('lessons-view-mode', 'day');
    renderHome(<App />);
    await block('Mia Torres');
    // No new answer ever comes: what each page shows is what the other had read.
    home.holdWhen = (call) => (call === 'GET /lessons/date-range' ? new Promise(() => {}) : undefined);
    act(() => go('lessons'));
    await block('Mia Torres');
    expect(screen.getByRole('heading', { level: 1, name: 'Lessons' })).toBeInTheDocument();
    act(() => go('home'));
    await block('Mia Torres');
    expect(screen.getByRole('heading', { level: 1, name: 'Monday' })).toBeInTheDocument();
  });
});

describe('a viewer', () => {
  it('has the same strip and day, read-only, and is refused nothing', async () => {
    installHome({ width: 1920 });
    home.role = 'viewer';
    home.slots = [slot('i2', FRI, '14:45', '16:45')];
    book(on(FRI, 'Fay Friday', '09:00', '10:00'), on(TUE, 'Tom Tuesday', '09:00', '10:00'));
    show();
    await screen.findByRole('heading', { name: 'Tomorrow, 1 lesson' });
    await pick('Friday, August 21');
    fireEvent.click(await block('Fay Friday'));
    const summary = await screen.findByRole('dialog', { name: 'Lesson' });
    expect(summary).toHaveTextContent('Friday, August 21, 9:00 AM to 10:00 AM');
    expect(within(summary).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Close']);
    fireEvent.click(within(summary).getByText('Close'));
    expect(open()).toEqual([]);
    expect(screen.queryByRole('button', { name: /book|mark|completed|reschedule/i })).not.toBeInTheDocument();
    expect(home.refused).toEqual([]);
    expect(home.calls.filter((c) => c.includes('availability'))).toEqual([]);
  });
});

describe('Tomorrow, from 1600px', () => {
  const tomorrow = () => screen.queryByRole('heading', { level: 2, name: /^(Tomorrow|\w+day)(, \w+ \d+)?, \d+ lessons?$/ })?.textContent ?? null;
  const part = async (name: string) => screen.findByRole('region', { name });
  beforeEach(() => installHome({ width: 1600 }));

  it('shows the next day with its open times, and opens it in the card', async () => {
    book(on(TUE, 'Tom Tuesday', '09:00', '10:00'), on(TUE, 'Tia Tuesday', '11:00', '12:00'), on(TUE, 'Off Olga', '13:00', '14:00', { status: 'cancelled' }));
    home.slots = [slot('i2', TUE, '14:45', '16:45')];
    show();
    const box = await part('Tomorrow, 2 lessons');
    expect(within(box).getByRole('button', { name: /^Tom Tuesday, 9/ })).toBeInTheDocument();
    expect(await within(box).findByText('2:45 open')).toBeInTheDocument();
    expect(within(box).queryByTestId('now-line')).not.toBeInTheDocument();
    press('Open Tuesday', box);
    expect(screen.getByRole('heading', { name: 'Tuesday, August 18' })).toBeInTheDocument();
    // Never the same day twice, and the focus goes along.
    expect(tomorrow()).toBeNull();
    await waitFor(async () => expect(await dayButton('Tuesday, August 18')).toHaveFocus());
    press('Today');
    await part('Tomorrow, 2 lessons');
    // One read of the week, and one of its open times, for both.
    expect(ranges()).toEqual([`${SUN} ${SAT}`]);
    expect(asked('POST /availability/find-slots')).toHaveLength(1);
  });

  it('a lesson and an open time in it work as in the day', async () => {
    book(on(TUE, 'Tom Tuesday', '09:00', '10:00'));
    home.slots = [slot('i2', TUE, '14:45', '16:45')];
    show();
    const box = await part('Tomorrow, 1 lesson');
    fireEvent.click(within(box).getByRole('button', { name: /^Tom Tuesday/ }));
    const panel = await screen.findByRole('dialog', { name: 'Lesson details' });
    expect(within(panel).getByRole('button', { name: /Reschedule/ })).toBeInTheDocument();
    press('Close panel', panel);
    fireEvent.click(await within(box).findByRole('button', { name: /^Open time/ }));
    expect(await screen.findByRole('dialog', { name: 'Book a lesson' })).toHaveTextContent('Who is the lesson for?');
  });

  it('without lessons tomorrow it is the next day that has some, by its name', async () => {
    book(on(TUE, 'Off Olga', '13:00', '14:00', { status: 'cancelled' }), on(THU, 'Thea', '09:00', '10:00'), on(FRI, 'Fay', '09:00', '10:00'));
    show();
    const box = await part('Thursday, 1 lesson');
    expect(within(box).getByRole('button', { name: 'Open Thursday' })).toBeInTheDocument();
  });

  it('on a Saturday it looks into the next week', async () => {
    home.tenantNow = at(SAT, '12:00');
    book(on('2026-08-24', 'Mona Monday', '09:00', '10:00'));
    show();
    await part('Monday, 1 lesson');
    expect(ranges()).toEqual([`${SUN} ${SAT}`, '2026-08-23 2026-08-29']);
  });

  it('looks seven days ahead: the same weekday says its date, the eighth day is too far', async () => {
    book(on('2026-08-24', 'Mona Monday', '09:00', '10:00'));
    const { unmount } = show();
    expect(within(await part('Monday, August 24, 1 lesson')).getByRole('button', { name: 'Open August 24' })).toBeInTheDocument();
    unmount();
    installHome({ width: 1600 });
    book(on('2026-08-25', 'Tess Tuesday', '09:00', '10:00'));
    show();
    await waitFor(() => expect(ranges()).toHaveLength(2));
    await settle();
    expect(tomorrow()).toBeNull();
  });

  it('that did not load says so, and can be tried again', async () => {
    home.tenantNow = at(SAT, '12:00');
    book(on('2026-08-23', 'Sue Sunday', '09:00', '10:00'), on(SAT, 'Sam', '14:00', '15:00'));
    home.holdWhen = async (_call, query) => {
      if (query.startDate === '2026-08-23') home.fail['GET /lessons/date-range'] = 500;
    };
    show();
    const box = await part('Tomorrow');
    expect(await within(box).findByText("The next lessons didn't load.")).toBeInTheDocument();
    home.fail = {};
    home.holdWhen = () => undefined;
    press('Try again', box);
    await part('Tomorrow, 1 lesson');
  });

  it.each([1024, 1366, 1599])('at %ipx there is none, and nothing is asked for it', async (width) => {
    installHome({ width });
    home.tenantNow = at(SAT, '12:00');
    book(on('2026-08-23', 'Sue Sunday', '09:00', '10:00'));
    show();
    await settle();
    expect(tomorrow()).toBeNull();
    expect(ranges()).toEqual([`${SUN} ${SAT}`]);
    expect(asked('POST /availability/find-slots')).toHaveLength(1);
  });
});

describe('To mark', () => {
  const toMark = (n: number) => book(...Array.from({ length: n }, (_, i) => on(MON, `Student ${i}`, '08:00', '09:00')));
  const rows = () => within(screen.queryByRole('list', { name: 'Lessons to mark' }) ?? document.createElement('ul')).queryAllByRole('listitem').length;

  it.each([
    [1366, 0, 0], [1366, 3, 3], [1366, 4, 3], [1366, 10, 3],
    [1600, 6, 6], [1600, 7, 6],
  ])('at %ipx, of %i lessons %i show', async (width, all, shown) => {
    installHome({ width });
    toMark(all);
    show();
    await settle();
    expect(rows()).toBe(shown);
    const more = screen.queryByRole('button', { name: `See all ${all}` });
    if (all <= shown) return expect(more).toBeNull();
    await userEvent.click(more!);
    expect(place.path).toBe('/review-queue');
  });
});

it('Coming up is not on a laptop any more', async () => {
  book(on(TUE, 'Tom Tuesday', '09:00', '10:00'));
  show();
  await strip();
  expect(screen.queryByRole('heading', { name: 'Coming up' })).not.toBeInTheDocument();
});

describe('a phone', () => {
  it('has its own Home still: no strip, no grid, no open times, and another week only for the next day', async () => {
    installHome({ wide: false });
    home.tenantNow = at(SAT, '12:00');
    book(on(SAT, 'Sam Saturday', '14:00', '15:00'), on('2026-08-23', 'Sue Sunday', '09:00', '10:00'));
    show();
    expect(await screen.findByRole('list', { name: 'Next' })).toHaveTextContent('Sam Saturday');
    expect(await screen.findByRole('button', { name: /^Tomorrow 1 lesson/ })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Days of the week' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('day-grid')).not.toBeInTheDocument();
    expect(home.calls.filter((c) => c.includes('availability'))).toEqual([]);
    expect(ranges()).toEqual([`${SUN} ${SAT}`, '2026-08-23 2026-08-29']);
  });

  it('asks for no other week when this one has a lesson to come', async () => {
    installHome({ wide: false });
    book(on(MON, 'Moe Monday', '14:00', '15:00'), on(TUE, 'Tom Tuesday', '09:00', '10:00'));
    show();
    expect(await screen.findByRole('button', { name: /^Tomorrow 1 lesson/ })).toBeInTheDocument();
    expect(ranges()).toEqual([`${SUN} ${SAT}`]);
  });
});
