import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { at, book, home, installHome, lessonAt, place, pressBack, removeHome, renderHome, student, TODAY, type HomeRole } from '@/test/homePage';
import { DashboardPage } from './Dashboard';

// Home below 1024px (docs/ARCHITECTURE.md §104). Marking one after another is
// in Dashboard.phoneMarking.
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/homePage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/homePage')).tenantContext);

const realZone = process.env.TZ;
beforeEach(() => installHome({ wide: false }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  removeHome();
  process.env.TZ = realZone;
});

const show = () => renderHome(<DashboardPage />);
const region = (name: string | RegExp) => screen.findByRole('region', { name });
const now = () => region('Now');
const items = (list: HTMLElement) => within(list).getAllByRole('listitem').map((li) => li.textContent);
const listed = async (name: string | RegExp) => items(await screen.findByRole('list', { name }));
const line = (name: RegExp) => screen.findByRole('button', { name });
const noLine = (name: RegExp) => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
/** Noon: one done, one to mark, two now, two next, three later, one cancelled, one no-show. */
const aDay = () =>
  book(
    lessonAt('Ava Done', '08:00', '10:00', { status: 'completed' }),
    lessonAt('Leo Unmarked', '09:00', '11:00', { instructorId: 'i2' }),
    lessonAt('Omar Reed', '11:00', '13:00'),
    lessonAt('Mia Torres', '11:00', '13:00', { instructorId: 'i2' }),
    lessonAt('Chloe Park', '13:15', '15:15'),
    lessonAt('Jo Vance', '13:15', '15:00', { instructorId: 'i2' }),
    lessonAt('Lea Later', '15:30', '17:30'),
    lessonAt('Lou Later', '15:30', '16:30', { instructorId: 'i2' }),
    lessonAt('Ruby Chen', '19:00', '20:55'),
    lessonAt('Cal Out', '16:00', '17:00', { status: 'cancelled' }),
    lessonAt('Nat Gone', '08:30', '09:30', { status: 'no_show' })
  );

const license = (instructorName: string, daysUntilExpiry: number) => ({ instructorId: instructorName, instructorName, expirationDate: '', daysUntilExpiry, severity: 'warning' });
const underBooked = { progress: { track: 'hours', hoursCompleted: 1, hoursScheduled: 0, hoursRequired: 6, displayLabel: '', percentComplete: 17, needsDateOfBirth: false } };
/** Everything Needs you can warn about, for staff: nine rows. */
function everything() {
  home.role = 'staff';
  home.held = { count: 2, days: 45, instructors: [{ instructorId: 'm', instructorName: 'Maria Lopez', count: 2 }] };
  home.licenses = [license('Devon Ashby', -3)];
  home.approvals = { waiting: 2, myPending: 1 };
  home.students = [
    student('Pam Permit', { learnerPermitExpiration: '2026-08-20' }),
    student('Tia Eighteen', { dateOfBirth: '2008-08-17', ...underBooked }),
    student('Fay Forgotten', { activeEnrollment: { status: 'active', completed: false, enrollmentDate: '2026-08-01' } }),
  ];
  home.noShows = [{ studentId: 's', studentName: 'Jane Doe', noShowDate: '2026-08-10', notificationId: 'n1' }];
  home.payments = [{ id: 'p1', status: 'pending', amount: '125.00' }];
}

describe('the page, from top to bottom', () => {
  it('goes: title, search and payment, now, to do, rest of the day', async () => {
    aDay();
    show();
    expect(await screen.findByRole('heading', { level: 1, name: 'Monday' })).toBeInTheDocument();
    expect(screen.getByText('9 lessons, 1 done')).toBeInTheDocument();
    expect(screen.getByText(/August 17/)).toHaveClass('sr-only');
    await screen.findByRole('button', { name: /^1 lesson to mark/ });
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Now', 'To do', 'Rest of the day']);
    const order = ['Find a student', 'Take payment', /^Omar Reed/, /^Next at/, /lesson to mark/, 'Open calendar', /^Later/, /^Earlier/].map((name) => screen.getByRole('button', { name }));
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING, `${i}`).toBeTruthy();
    }
  });

  it('has none of the old parts, no money, no open times', async () => {
    aDay();
    home.payments = [{ id: 'p', status: 'completed', amount: '500.00' }];
    show();
    await screen.findByRole('region', { name: 'To do' });
    for (const gone of ['Needs you', 'To mark', 'Today', 'Coming up']) expect(screen.queryByRole('heading', { name: gone })).not.toBeInTheDocument();
    for (const gone of [/Alerts$/, /To approve$/, /^Book a lesson$/, /^Mark (?!1 lesson)/]) noLine(gone);
    expect(screen.queryByText(/\$|revenue/i)).not.toBeInTheDocument();
    expect(home.calls.filter((c) => c.includes('availability') || c.startsWith('GET /payments/'))).toEqual([]);
  });

  it.each(['owner', 'admin', 'staff'] as HomeRole[])('%s has the search, the payment and Mark', async (role) => {
    home.role = role;
    aDay();
    show();
    expect(await screen.findByRole('button', { name: 'Mark 1 lesson' })).toHaveTextContent(/^Mark$/);
    await userEvent.click(screen.getByRole('button', { name: 'Take payment' }));
    expect(await screen.findByRole('heading', { name: /payment/i })).toBeInTheDocument();
    expect(home.refused).toEqual([]);
  });

  it('a viewer has the same page with nothing that writes, no refused call, and the summary', async () => {
    everything();
    home.role = 'viewer';
    aDay();
    show();
    expect(await screen.findByText('1 lesson to mark')).toBeInTheDocument();
    expect(screen.getByText('No-show follow-up')).toBeInTheDocument();
    for (const write of ['Find a student', 'Take payment', /^Mark/, /Dismiss/, /lesson to mark/]) expect(screen.queryByRole('button', { name: write })).not.toBeInTheDocument();
    await userEvent.click(within(await now()).getByRole('button', { name: /^Omar Reed/ }));
    expect(screen.getByRole('dialog', { name: 'Lesson' })).toHaveTextContent('Omar Reed11:00 AM to 1:00 PMMarcus WebbNow');
    expect(home.refused).toEqual([]);
  });
});

describe('every lesson of today is in one place', () => {
  it('Now, Next, Later and Earlier hold each one once, whatever its state', async () => {
    aDay();
    show();
    expect(await listed('Now')).toEqual(['Mia Torres Devon Ashby', 'Omar Reed Marcus Webb']);
    await userEvent.click(await line(/^Next at 1:15 PM/));
    await userEvent.click(await line(/^Later/));
    await userEvent.click(await line(/^Earlier/));
    expect(await listed('Next at 1:15 PM')).toEqual(['Jo Vance Devon Ashby', 'Chloe Park Marcus Webb']);
    expect(await listed('Later')).toEqual(['3:30 PM Lou Later Devon Ashby', '3:30 PM Lea Later Marcus Webb', '7:00 PM Ruby Chen Marcus Webb']);
    expect(await listed('Earlier')).toEqual([
      '8:00 AM Ava Done Marcus Webb Done',
      '8:30 AM Nat Gone Marcus Webb No-show',
      '9:00 AM Leo Unmarked Devon Ashby To mark',
      '4:00 PM Cal Out Marcus Webb Cancelled',
    ]);
    for (const { studentName } of home.lessons) expect(screen.getAllByRole('button', { name: new RegExp(`^(\\d.*M )?${studentName}`) }), String(studentName)).toHaveLength(1);
  });

  it.each([
    ['07:59', { next: 1 }],
    ['08:00', { now: 1 }],
    ['09:59', { now: 1 }],
    ['10:00', { earlier: 1 }],
  ])('at %s a lesson from 8 to 10 is in %o', async (currentTime, where) => {
    home.tenantNow = at(TODAY, currentTime);
    book(lessonAt('Ava Mitchell', '08:00', '10:00'));
    show();
    const name = 'now' in where ? 'Now' : 'next' in where ? 'Next' : 'No more lessons today';
    expect(await region(name)).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /^Ava Mitchell/ })).toHaveLength('earlier' in where ? 0 : 1);
    expect(Boolean(screen.queryByRole('button', { name: /^Earlier/ }))).toBe('earlier' in where);
  });

  it('a lesson completed before it ended is done, not going on', async () => {
    book(lessonAt('Ava Mitchell', '11:00', '13:00', { status: 'completed' }));
    show();
    expect(await region('No more lessons today')).toBeInTheDocument();
    expect(await line(/^Earlier 1 done$/)).toBeInTheDocument();
  });
});

describe('Now', () => {
  it.each([1, 4, 7])('%i at a time, all until the same minute: said once, with a bar', async (n) => {
    book(...Array.from({ length: n }, (_, i) => lessonAt(`Student ${i}`, '11:00', '13:00')));
    show();
    const card = await now();
    expect(await listed('Now')).toHaveLength(n);
    expect(within(card).getAllByText(/^until 1:00 PM$/).filter((e) => !e.closest('li'))).toHaveLength(1);
    const bar = within(card).getByTestId('now-bar');
    expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('50%');
  });

  it('ending at different times: no bar, and each says until when', async () => {
    book(lessonAt('Omar Reed', '11:00', '13:00'), lessonAt('Mia Torres', '11:30', '12:30', { instructorId: 'i2' }));
    show();
    expect(await listed('Now')).toEqual(['Omar Reed Marcus Webb until 1:00 PM', 'Mia Torres Devon Ashby until 12:30 PM']);
    expect(screen.queryByTestId('now-bar')).not.toBeInTheDocument();
  });

  it('one until midnight ends at the end of the day', async () => {
    home.tenantNow = at(TODAY, '23:00');
    book(lessonAt('Night Nell', '22:00', '00:00'));
    show();
    expect(await listed('Now')).toHaveLength(1);
    expect((screen.getByTestId('now-bar').firstElementChild as HTMLElement).style.width).toBe('50%');
  });

  it('names are written in full, however long', async () => {
    const long = 'Maximiliana Featherstonehaugh-Cholmondeley de la Fuente';
    book(lessonAt(long, '11:00', '13:00'));
    show();
    const name = await screen.findByText(long);
    for (let el: HTMLElement | null = name; el && el.tagName !== 'SECTION'; el = el.parentElement) expect(el.className).not.toMatch(/truncate|line-clamp|overflow-hidden/);
  });

  it('nothing going on: the next ones, with their time', async () => {
    book(lessonAt('Chloe Park', '14:45', '16:45'), lessonAt('Leo Grant', '14:45', '15:45', { instructorId: 'i2' }), lessonAt('Ruby Chen', '19:00', '20:00'));
    show();
    const card = await region('Next');
    expect(within(card).getByRole('heading', { name: 'Next' })).toBeInTheDocument();
    expect(within(card).getByText('at 2:45 PM')).toBeInTheDocument();
    expect(await listed('Next')).toEqual([expect.stringMatching(/^Leo Grant/), expect.stringMatching(/^Chloe Park/)]);
    expect(await line(/^Later 1 lesson, 7:00 PM$/)).toBeInTheDocument();
    noLine(/^Next at/);
  });

  it('nothing left', async () => {
    book(lessonAt('Ava Done', '08:00', '10:00', { status: 'completed' }));
    show();
    expect(await screen.findByRole('heading', { name: 'No more lessons today' })).toBeInTheDocument();
    noLine(/^Later/);
  });

  it('a lesson going on opens its panel, with every way to mark it', async () => {
    book(lessonAt('Omar Reed', '11:00', '13:00', { id: 'x' }));
    show();
    await userEvent.click(within(await now()).getByRole('button', { name: /^Omar Reed/ }));
    const panel = await screen.findByRole('dialog', { name: 'Lesson details' });
    for (const name of ['Complete', 'No-show', 'Cancel lesson']) expect(within(panel).getByRole('button', { name })).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Complete' }));
    expect(home.bodies).toEqual([]);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Mark as completed?' })).getByRole('button', { name: 'Mark completed' }));
    await waitFor(() => expect(home.calls).toContain('POST /lessons/x/complete'));
    expect(await region('No more lessons today')).toBeInTheDocument();
  });

  it('a row of Next, Later and Earlier opens the panel too', async () => {
    aDay();
    show();
    for (const [open, row] of [[/^Next at/, /^Jo Vance/], [/^Later/, /Ruby Chen/], [/^Earlier/, /Leo Unmarked/]]) {
      await userEvent.click(await line(open));
      await userEvent.click(await line(row));
      expect(await screen.findByRole('dialog', { name: 'Lesson details' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Close panel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
  });
});

describe('while the page stays open', () => {
  beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));

  it('a lesson starts, another ends: groups change, open lines stay open, the focus stays on its lesson', async () => {
    home.tenantNow = at(TODAY, '12:29');
    book(
      lessonAt('Omar Reed', '11:00', '12:30'),
      lessonAt('Chloe Park', '12:45', '14:00'),
      lessonAt('Lea Later', '15:30', '17:30'),
      lessonAt('Ruby Chen', '19:00', '20:00')
    );
    show();
    fireEvent.click(await line(/^Next at 12:45 PM/));
    fireEvent.click(await line(/^Later/));
    (await line(/^Chloe Park/)).focus();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    // 12:30: Omar is over, Chloe is next, as a tile.
    expect(await listed('Next')).toEqual([expect.stringMatching(/^Chloe Park/)]);
    expect(screen.getByRole('button', { name: /^Chloe Park/ })).toHaveFocus();
    expect(screen.getByRole('button', { name: /^Later/ })).toHaveAttribute('aria-expanded', 'true');
    expect(await line(/^Earlier 1 to mark$/)).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(15 * 60_000));
    expect(await listed('Now')).toEqual([expect.stringMatching(/^Chloe Park/)]);
    expect(screen.getByRole('button', { name: /^Chloe Park/ })).toHaveFocus();
    // Opened before, so the ones that are next now are open too.
    expect(await listed('Next at 3:30 PM')).toEqual(['Lea Later Marcus Webb']);
    expect(await listed('Later')).toEqual(['7:00 PM Ruby Chen Marcus Webb']);
  });

  it('a focused lesson that goes into a closed line leaves the focus at its heading, never nowhere', async () => {
    home.tenantNow = at(TODAY, '12:29');
    book(lessonAt('Omar Reed', '11:00', '12:30'), lessonAt('Ruby Chen', '19:00', '20:00'));
    show();
    (await line(/^Omar Reed/)).focus();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(await screen.findByRole('heading', { name: 'Next' })).toHaveFocus();
  });

  it('an open lesson stays open when it ends, and To do has it at once', async () => {
    home.tenantNow = at(TODAY, '12:29');
    book(lessonAt('Omar Reed', '11:00', '12:30'));
    show();
    fireEvent.click(await line(/^Omar Reed/));
    await screen.findByRole('dialog', { name: 'Lesson details' });
    home.tenantNow = { ...home.tenantNow, currentTime: '12:31' };
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(screen.getByRole('dialog', { name: 'Lesson details' })).toHaveTextContent('Omar Reed');
    expect(await screen.findByText('1 lesson to mark')).toBeInTheDocument();
  });

  it('lines stay open through a refresh', async () => {
    aDay();
    show();
    fireEvent.click(await line(/^Earlier/));
    fireEvent.click(await line(/^Omar Reed/));
    fireEvent.click(await screen.findByRole('button', { name: 'No-show' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark no-show' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(async () => expect(await listed('Earlier')).toContain('11:00 AM Omar Reed Marcus Webb No-show'));
  });

  it('midnight brings the new day', async () => {
    home.tenantNow = at(TODAY, '23:59');
    book(lessonAt('Ava Done', '08:00', '10:00', { status: 'completed' }), lessonAt('Tom Tuesday', '09:00', '10:00', { date: '2026-08-18' }));
    show();
    await region('No more lessons today');
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(await screen.findByRole('heading', { level: 1, name: 'Tuesday' })).toBeInTheDocument();
    expect(await listed('Next')).toEqual([expect.stringMatching(/^Tom Tuesday/)]);
    noLine(/^Earlier/);
  });

  it.each([
    ['America/New_York', '2026-03-02T04:30:00Z'],
    ['Pacific/Kiritimati', '2026-03-01T20:00:00Z'],
    ['Pacific/Pago_Pago', '2019-07-04T03:00:00Z'],
  ])("a browser in %s at %s: the school's Sunday", async (zone, browserNow) => {
    process.env.TZ = zone;
    vi.setSystemTime(new Date(browserNow));
    home.tenantNow = at('2026-03-01', '12:00');
    book(
      lessonAt('Yan Yesterday', '11:00', '13:00', { date: '2026-02-28' }),
      lessonAt('Mia Torres', '11:00', '13:00', { date: '2026-03-01' }),
      lessonAt('Tom Tomorrow', '08:00', '10:00', { date: '2026-03-02' })
    );
    show();
    expect(await screen.findByRole('heading', { level: 1, name: 'Sunday' })).toBeInTheDocument();
    expect(await listed('Now')).toEqual([expect.stringMatching(/^Mia Torres/)]);
    expect(await line(/^Tomorrow 1 lesson, 8:00 AM$/)).toBeInTheDocument();
    expect(await screen.findByText('Oldest from yesterday')).toBeInTheDocument();
  });
});

describe('Rest of the day', () => {
  it('sums up what is later and what was earlier', async () => {
    aDay();
    show();
    expect(await line(/^Later 3 lessons, from 3:30 PM$/)).toHaveAttribute('aria-expanded', 'false');
    expect(await line(/^Earlier 1 done, 1 to mark, 1 no-show, 1 cancelled$/)).toHaveAttribute('aria-expanded', 'false');
    noLine(/^Tomorrow/);
  });

  it('Open calendar goes to today in Lessons', async () => {
    aDay();
    show();
    await userEvent.click(await line(/^Open calendar$/));
    expect(place).toEqual({ path: '/lessons', state: { openDay: TODAY } });
  });

  it.each([
    ['tomorrow', TODAY, '2026-08-18', /^Tomorrow 2 lessons, first at 8:00 AM$/],
    ['the next day with lessons, by name', TODAY, '2026-08-20', /^Thursday 2 lessons, first at 8:00 AM$/],
    ['a week ahead, with the date', TODAY, '2026-08-24', /^Monday, August 24 2 lessons, first at 8:00 AM$/],
    ['across a new year', '2026-12-31', '2027-01-02', /^Saturday 2 lessons, first at 8:00 AM$/],
    ['from a Saturday to a Sunday', '2026-08-22', '2026-08-23', /^Tomorrow 2 lessons, first at 8:00 AM$/],
  ])('%s', async (_, today, date, name) => {
    home.tenantNow = at(today, '12:00');
    book(
      lessonAt('Ava Mitchell', '11:00', '13:00', { date: today }),
      lessonAt('Early Out', '07:00', '08:00', { date, status: 'cancelled' }),
      lessonAt('B', '09:00', '10:00', { date }),
      lessonAt('A', '08:00', '10:00', { date })
    );
    show();
    await userEvent.click(await line(name));
    expect(place).toEqual({ path: '/lessons', state: { openDay: date } });
  });

  it('eight days ahead is too far, and a failure is not "none"', async () => {
    book(lessonAt('Ava Mitchell', '11:00', '13:00'), lessonAt('Far Fred', '08:00', '10:00', { date: '2026-08-25' }));
    const page = show();
    await now();
    await waitFor(() => expect(home.requests.filter((r) => r.call === 'GET /lessons/date-range')).toHaveLength(2));
    noLine(/lesson, 8:00 AM/);
    page.unmount();

    home.holdWhen = (call, query) => (call === 'GET /lessons/date-range' && query.startDate === '2026-08-23' ? Promise.reject(new Error('down')) : undefined);
    show();
    expect(await screen.findByText("The next lessons didn't load.")).toBeInTheDocument();
    home.holdWhen = () => undefined;
    book(lessonAt('Sue Sunday', '08:00', '10:00', { date: '2026-08-23' }));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await line(/^Sunday 1 lesson, 8:00 AM$/)).toBeInTheDocument();
  });

  it('a viewer reads the next day, but has no way to a page that is not theirs', async () => {
    home.role = 'viewer';
    book(lessonAt('Ava Mitchell', '11:00', '13:00'), lessonAt('Tom', '08:00', '10:00', { date: '2026-08-18' }));
    show();
    expect((await region('Rest of the day'))).toHaveTextContent(/Tomorrow\s*1 lesson, 8:00 AM/);
    noLine(/^Tomorrow|Open calendar/);
  });
});

describe('a day without lessons', () => {
  it('says so with the next day and Book a lesson, then To do', async () => {
    book(lessonAt('Mia Torres', '09:00', '10:00', { date: '2026-08-20' }));
    show();
    expect(await screen.findByText('No lessons today')).toBeInTheDocument();
    expect(screen.getByText('Next: Thu, Aug 20, 1 lesson')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['To do']);
    await userEvent.click(screen.getByRole('button', { name: 'Book a lesson' }));
    expect(await screen.findByText('Smart Booking')).toBeInTheDocument();
  });

  it('lessons that did not load are never called that', async () => {
    home.fail['GET /lessons/date-range'] = 500;
    show();
    expect(await screen.findByText("Today's lessons didn't load.")).toBeInTheDocument();
    expect(screen.queryByText(/No (more )?lessons/)).not.toBeInTheDocument();
    home.fail = {};
    aDay();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await now()).toBeInTheDocument();
  });

  it('a day with only cancelled ones still shows them', async () => {
    book(lessonAt('Cal Out', '16:00', '17:00', { status: 'cancelled' }));
    show();
    expect(await region('No more lessons today')).toBeInTheDocument();
    expect(await line(/^Earlier 1 cancelled$/)).toBeInTheDocument();
  });
});

describe('To do', () => {
  const todo = () => region('To do');
  const rows = async () => within(within(await todo()).getByRole('list')).getAllByRole('listitem').map((li) => [...li.querySelectorAll('span.block')].map((words) => words.textContent));

  it('nothing at all', async () => {
    show();
    expect(await within(await todo()).findByText('Nothing needs you right now')).toBeInTheDocument();
    noLine(/to mark/);
  });

  it.each([
    ['2026-08-17', 'Oldest from today'],
    ['2026-08-16', 'Oldest from yesterday'],
    ['2026-08-11', 'Oldest from Tuesday'],
    ['2026-08-10', 'Oldest from Aug 10'],
    ['2025-12-30', 'Oldest from Dec 30, 2025'],
  ])('lessons to mark come first; one of %s: %s', async (date, detail) => {
    home.approvals = { waiting: 2, myPending: 0 };
    book(lessonAt('Zoe Adams', '08:00', '10:00'), lessonAt('Old Olga', '08:00', '09:00', { date }));
    show();
    await waitFor(async () => expect(await rows()).toEqual([['2 lessons to mark', detail], ['2 requests to approve']]));
    await userEvent.click(await line(/^2 lessons to mark/));
    expect(place.path).toBe('/review-queue');
  });

  it('five rows: all of them, no more', async () => {
    everything();
    home.noShows = [];
    home.students = [];
    home.payments = [];
    book(lessonAt('Zoe Adams', '08:00', '10:00'));
    show();
    await waitFor(async () => expect((await rows()).map((r) => r[0])).toEqual([
      '1 lesson to mark', '2 certificate forms held over 45 days', '1 instructor license expired', '2 requests to approve', '1 of your requests is waiting',
    ]));
    noLine(/more$/);
  });

  it('ten rows: five, and the rest in place, with the focus on the first that came', async () => {
    everything();
    book(lessonAt('Zoe Adams', '08:00', '10:00'));
    show();
    await userEvent.click(await line(/^5 more$/));
    const all = await rows();
    expect(all.map((r) => r[0])).toEqual([
      '1 lesson to mark', '2 certificate forms held over 45 days', '1 instructor license expired', '2 requests to approve', '1 of your requests is waiting',
      'Permit expiring', 'No-show follow-up', '1 student turning 18', '1 student to follow up', '1 pending payment',
    ]);
    expect(screen.getByRole('button', { name: /^Permit expiring/ })).toHaveFocus();
    noLine(/more$/);
  });

  it('the whole row is the button, and goes where Open went', async () => {
    everything();
    show();
    await userEvent.click(await line(/^4 more$/));
    for (const [name, to] of [
      [/^2 certificate forms/, { path: '/certificates?section=stock', state: null }],
      [/^1 instructor license/, { path: '/instructors', state: null }],
      [/^2 requests/, { path: '/approvals', state: null }],
      [/^Permit expiring/, { path: '/students', state: { openStudentId: 's-Pam Permit' } }],
      [/^No-show follow-up/, { path: '/students', state: { filter: 'no_show_followup' } }],
      [/^1 pending payment/, { path: '/payments', state: null }],
    ] as const) {
      await userEvent.click(await line(name));
      expect(place, String(name)).toEqual(to);
    }
  });

  it('Dismiss stands beside its row, not in it, and does not open it', async () => {
    home.noShows = [{ studentId: 's', studentName: 'Jane Doe', noShowDate: '', notificationId: 'n1' }];
    show();
    const dismiss = await screen.findByRole('button', { name: 'Dismiss no-show alert' });
    expect(dismiss.parentElement!.closest('button')).toBeNull();
    home.fail['POST /dashboard/alerts/n1/dismiss'] = 500;
    await userEvent.click(dismiss);
    expect(await screen.findByRole('alert')).toHaveTextContent("That didn't save");
    expect(place.path).toBe('/');
    home.fail = {};
    await userEvent.click(dismiss);
    expect(await screen.findByText('Nothing needs you right now')).toBeInTheDocument();
    expect(place.path).toBe('/');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'To do' })).toHaveFocus());
  });

  it.each(['GET /dashboard/review-queue', 'GET /dashboard/license-expiry-alerts', 'GET /lessons'])('%s failed: says so, keeps the rest, and can be tried again', async (call) => {
    home.fail[call] = 500;
    home.approvals = { waiting: 2, myPending: 0 };
    show();
    expect(await within(await todo()).findByText(/didn't load\.$/)).toBeInTheDocument();
    expect(await screen.findByText('2 requests to approve')).toBeInTheDocument();
    home.approvals = { waiting: 0, myPending: 0 };
    expect(screen.queryByText('Nothing needs you right now')).not.toBeInTheDocument();
    home.fail = {};
    await userEvent.click(within(await todo()).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'To do' })).queryByText(/didn't load/)).not.toBeInTheDocument());
  });

  it('is not called empty while a part is still on its way', async () => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    home.holdWhen = (call) => (call === 'GET /dashboard/review-queue' ? held : undefined);
    show();
    expect(await within(await todo()).findByText('Checking...')).toBeInTheDocument();
    await act(async () => release());
    expect(await screen.findByText('Nothing needs you right now')).toBeInTheDocument();
  });
});

describe('Find a student', () => {
  const PEOPLE = [
    { type: 'guardian', id: 'g1', name: 'Pat Mitchell', email: 'pat@example.com', phone: null, archivedAt: null },
    { type: 'student', id: 's1', name: 'Ava Mitchell', email: 'ava@example.com', phone: '310-555-0101', archivedAt: null },
  ];
  const open = async () => {
    home.people = PEOPLE;
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Find a student' }));
    return screen.getByRole('dialog', { name: 'Find a student' });
  };
  const box = () => screen.getByRole('combobox', { name: 'Find a student' });

  it('opens over the whole screen with the cursor in it; a result opens the student, and Back is Home again', async () => {
    const dialog = await open();
    expect(box()).toHaveFocus();
    await userEvent.type(box(), 'mitch');
    const found = await within(dialog).findAllByRole('option');
    expect(found.map((o) => o.textContent)).toEqual(['Ava Mitchell310-555-0101, ava@example.com']);
    await userEvent.click(found[0]);
    expect(place).toEqual({ path: '/students', state: { openStudentId: 's1' } });
    act(() => pressBack.now());
    expect(place).toEqual({ path: '/', state: null });
  });

  it.each([
    ['results', 'mitch', /Ava Mitchell/],
    ['no result', 'pat', /No student matches/],
    ['a failure', 'mitch', /didn't work/],
  ])('Add a student is at the end, with %s', async (what, term, said) => {
    const dialog = await open();
    if (what === 'no result') home.people = [PEOPLE[0]];
    if (what === 'a failure') home.fail['GET /search/people'] = 500;
    await userEvent.type(box(), term);
    const last = (await within(dialog).findAllByText(said)).pop()!;
    const add = within(dialog).getByRole('button', { name: 'Add a student' });
    expect(last.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(add);
    expect(screen.queryByRole('dialog', { name: 'Find a student' })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /student/i })).toBeInTheDocument();
  });

  it('Close, Escape and Back close it, on Home, with the focus where it was', async () => {
    await open();
    for (const close of [
      () => userEvent.click(screen.getByRole('button', { name: 'Close' })),
      () => userEvent.keyboard('{Escape}'),
      async () => act(() => pressBack.now()),
    ]) {
      if (!screen.queryByRole('dialog')) await userEvent.click(screen.getByRole('button', { name: 'Find a student' }));
      await close();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(place).toEqual({ path: '/', state: null });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Find a student' })).toHaveFocus());
    }
  });
});
