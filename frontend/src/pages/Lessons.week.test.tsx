import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installSchool, lessonOn, quiet, removeSchool, renderLessons, school, schoolNow, sent, slot, THURSDAY } from '@/test/lessonsPage';
import { LessonsPage } from './Lessons';

// The Lessons page's top row and Week (docs/ARCHITECTURE.md §105).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);

beforeEach(() => installSchool());
afterEach(() => {
  cleanup();
  removeSchool();
});

const week = () => screen.findByRole('table', { name: /^Lessons/ });
const headings = async () => within(await week()).getAllByRole('columnheader').slice(1).map((h) => within(h).getByRole('button').textContent);
const later = () => fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
const earlier = () => fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
const shownDates = () => screen.getByTestId('shown-dates').textContent;

describe('the top row', () => {
  it('opens on this week, with one solid button and none of the old boxes', async () => {
    renderLessons(<LessonsPage />);
    expect(await headings()).toEqual(['Sun 100', 'Mon 110', 'Tue 120', 'Wed 130', 'Thu 14 today0', 'Fri 150', 'Sat 160']);
    expect(shownDates()).toBe('Jan 10 to 16');
    expect(screen.getByRole('heading', { level: 1, name: 'Lessons' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'View' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Day', 'Week', 'Month', 'List']);
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Book a lesson' })).toBeInTheDocument();
    for (const gone of ["Today's Lessons", 'Scheduled This Week', 'Completed This Month', 'Active Bookings', "Today's Schedule", 'Manage driving lessons and appointments']) {
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /^back$/i })).not.toBeInTheDocument();
  });

  it.each([
    ['table', 'List'],
    ['cards', 'List'],
    ['calendar', 'Month'],
    ['weekly', 'Week'],
    ['nonsense', 'Week'],
    ['day', 'Day'],
  ])('a saved view of "%s" opens %s', async (saved, name) => {
    sessionStorage.setItem('lessons-view-mode', saved);
    renderLessons(<LessonsPage />);
    expect(await screen.findByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
  });

  it('remembers the view and the instructor for the session', async () => {
    school.lessons = [lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '10:00'), lessonOn(THURSDAY, 'Zoe Adams', '08:00', '10:00', { instructorId: 'i-luis' })];
    const first = renderLessons(<LessonsPage />);
    await screen.findByText('Zoe A.');
    fireEvent.change(screen.getByRole('combobox', { name: 'Instructor' }), { target: { value: 'i-dana' } });
    expect(screen.queryByText('Zoe A.')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('lessons-calendar-instructor-filter')).toBe('i-dana');
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    first.unmount();
    renderLessons(<LessonsPage />);
    expect(await screen.findByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('combobox', { name: 'Instructor' })).toHaveValue('i-dana');
  });

  it('a saved instructor who is no longer there hides nothing', async () => {
    sessionStorage.setItem('lessons-calendar-instructor-filter', 'i-gone');
    school.lessons = [lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '10:00')];
    renderLessons(<LessonsPage />);
    expect(await screen.findByText('Ava M.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Instructor' })).toHaveValue('all');
  });
});

describe('the week', () => {
  it('says each lesson as a full sentence, with its state in words', async () => {
    school.lessons = [
      lessonOn(THURSDAY, 'Eli Foster', '08:00', '10:00', { status: 'completed' }),
      lessonOn(THURSDAY, 'Nora Hayes', '10:15', '12:15'),
      lessonOn(THURSDAY, 'Omar Reed', '12:30', '14:30'),
      lessonOn(THURSDAY, 'Ruby Chen', '19:00', '21:00'),
      lessonOn(THURSDAY, 'Max Hill', '14:45', '16:45', { status: 'cancelled' }),
      lessonOn(THURSDAY, 'Ivy Nash', '14:45', '16:45', { status: 'no_show' }),
      lessonOn('2027-01-13', 'Zoe Adams', '10:00', '12:00'),
      lessonOn('2027-01-15', 'Cher', '08:00', '10:00'),
    ];
    renderLessons(<LessonsPage />);
    const say = async (name: string) => (await screen.findByRole('button', { name: new RegExp(`^${name},`) })).getAttribute('aria-label');
    expect(await say('Eli Foster')).toBe('Eli Foster, 8:00 AM to 10:00 AM, Thursday, January 14, with Dana Kim, done');
    expect(await say('Nora Hayes')).toBe('Nora Hayes, 10:15 AM to 12:15 PM, Thursday, January 14, with Dana Kim, mark this');
    expect(await say('Omar Reed')).toMatch(/now$/);
    expect(await say('Ruby Chen')).toBe('Ruby Chen, 7:00 PM to 9:00 PM, Thursday, January 14, with Dana Kim, upcoming');
    expect(await say('Max Hill')).toMatch(/cancelled$/);
    expect(await say('Ivy Nash')).toMatch(/no-show$/);
    // Yesterday's unmarked lesson is still to mark, however early it was.
    expect(await say('Zoe Adams')).toMatch(/Wednesday, January 13, with Dana Kim, mark this$/);
    expect(await say('Cher')).toMatch(/upcoming$/);
    // One line, readable without color; the full name on hover.
    const line = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name},`) });
    expect(line('Nora Hayes')).toHaveTextContent('10:15Nora H.Mark');
    expect(line('Omar Reed')).toHaveTextContent('Now');
    expect(line('Max Hill')).toHaveTextContent('Cancelled');
    expect(line('Ivy Nash')).toHaveTextContent('No-show');
    expect(line('Cher')).toHaveTextContent('8:00Cher');
    expect(line('Eli Foster').querySelector('svg')).not.toBeNull();
    expect(line('Nora Hayes')).toHaveAttribute('title', 'Nora Hayes');
    // Cancelled is not counted, and the label says so.
    const day = screen.getByRole('button', { name: /^Thu 14, today/ });
    expect(day).toHaveTextContent('Thu 14 today5');
    expect(day).toHaveAccessibleName(/5 lessons shown, not counting cancelled/);
  });

  it('has a row for every active instructor, and for anyone else with a lesson', async () => {
    school.instructors.push({ id: 'i-old', fullName: 'Marcus Webb', status: 'terminated' }, { id: 'i-quiet', fullName: 'Renee Cole', status: 'on_leave' });
    school.lessons = [
      lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '10:00', { instructorId: 'i-old' }),
      lessonOn(THURSDAY, 'Leo Grant', '08:00', '10:00', { instructorId: 'i-missing' }),
    ];
    renderLessons(<LessonsPage />);
    await screen.findByText('Ava M.');
    expect(screen.getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['Dana Kim', 'Luis Ortega', 'Marcus Webb', 'Unknown Instructor']);
    expect(screen.getByText('Leo G.')).toBeInTheDocument();
  });

  it('shows all of a very full day and lessons at the same time, in time order', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `Student${i} X`);
    school.lessons = names.map((n, i) => lessonOn(THURSDAY, n, `${String(20 - i).padStart(2, '0')}:00`, `${21 - i}:00`));
    school.lessons.push(lessonOn(THURSDAY, 'Twin Y', '20:00', '21:00'));
    renderLessons(<LessonsPage />);
    await screen.findByText('Twin Y.');
    const cell = within(screen.getAllByRole('row')[1]).getAllByRole('cell')[4];
    const lines = within(cell).getAllByRole('listitem').map((li) => li.textContent);
    expect(lines).toHaveLength(13);
    expect(lines[0]).toContain('9:00');
    expect(cell).not.toHaveTextContent(/more/i);
  });

  describe('Sunday', () => {
    const DANA_SUNDAYS = { instructorId: 'i-dana', dayOfWeek: 0, startTime: '08:00:00', endTime: '17:00:00', isActive: true };
    const NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dayNames = async () => (await headings()).map((h) => h!.slice(0, 3));
    /** The text of each instructor's Sunday. */
    const sundays = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent);

    it('is first, and blank, in a week without one', async () => {
      school.hours = [{ ...DANA_SUNDAYS, dayOfWeek: 1 }];
      renderLessons(<LessonsPage />);
      expect(await dayNames()).toEqual(NAMES);
      await quiet();
      expect(await dayNames()).toEqual(NAMES);
      expect(sundays()).toEqual(['', '']);
    });
    it('shows its lesson, in the week it starts', async () => {
      school.lessons = [lessonOn('2027-01-10', 'Ava Mitchell', '08:00', '10:00', { status: 'completed' })];
      renderLessons(<LessonsPage />);
      await screen.findByText('Ava M.');
      expect(await dayNames()).toEqual(NAMES);
      expect((await headings())[0]).toBe('Sun 101');
      expect(shownDates()).toBe('Jan 10 to 16');
    });
    it('is never in the week before', async () => {
      school.lessons = [lessonOn('2027-01-17', 'Ava Mitchell', '08:00', '10:00')];
      renderLessons(<LessonsPage />);
      expect(await screen.findByText('No lessons this week')).toBeInTheDocument();
      expect(screen.queryByText('Ava M.')).not.toBeInTheDocument();
      later();
      expect(await screen.findByText('Ava M.')).toBeInTheDocument();
      expect((await headings())[0]).toBe('Sun 171');
      expect(shownDates()).toBe('Jan 17 to 23');
    });
    it('is first when someone works Sundays, and only they have open times', async () => {
      school.hours = [DANA_SUNDAYS];
      school.slots = [slot('i-dana', '2027-01-17', '09:00', '11:00')];
      renderLessons(<LessonsPage />);
      expect(await dayNames()).toEqual(NAMES);
      later();
      expect(await screen.findByRole('button', { name: '1 open time for Dana Kim on Sunday, January 17: 9:00 AM. Book it' })).toBeInTheDocument();
      expect(await dayNames()).toEqual(NAMES);
      // Luis has no Sunday hours: nothing, not "0 open" or "closed".
      expect(sundays()).toEqual(['+1 open', '']);
    });
    it('is where the page opens when today is Sunday', async () => {
      school.tenantNow = schoolNow('2027-01-17', '09:00');
      renderLessons(<LessonsPage />);
      expect(await headings()).toEqual(['Sun 17 today0', 'Mon 180', 'Tue 190', 'Wed 200', 'Thu 210', 'Fri 220', 'Sat 230']);
      expect(shownDates()).toBe('Jan 17 to 23');
    });
    it('is six days back when today is Saturday, the last column', async () => {
      school.tenantNow = schoolNow('2027-01-16', '09:00');
      renderLessons(<LessonsPage />);
      expect(await headings()).toEqual(['Sun 100', 'Mon 110', 'Tue 120', 'Wed 130', 'Thu 140', 'Fri 150', 'Sat 16 today0']);
      expect(shownDates()).toBe('Jan 10 to 16');
    });
  });

  it('a week with no lessons says so, and still has its rows', async () => {
    renderLessons(<LessonsPage />);
    expect(await screen.findByText('No lessons this week')).toBeInTheDocument();
    expect(screen.getAllByRole('rowheader')).toHaveLength(2);
  });

  it('a week that did not load is an error with a way to try again, never an empty week', async () => {
    school.fail['GET /lessons/date-range'] = 500;
    renderLessons(<LessonsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent("didn't load");
    expect(screen.queryByText('No lessons this week')).not.toBeInTheDocument();
    school.fail = {};
    school.lessons = [lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '10:00')];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Ava M.')).toBeInTheDocument();
  });

  it('a day heading opens that day', async () => {
    renderLessons(<LessonsPage />);
    await week();
    fireEvent.click(screen.getByRole('button', { name: /^Tue 12/ }));
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    expect(shownDates()).toBe('Tue, Jan 12');
  });

  it("brings today's column into view when it is off the edge, without an animation", async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    renderLessons(<LessonsPage />);
    await week();
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(scroll.mock.contexts[0]).toHaveTextContent('Thu 14 today');
    scroll.mockRestore();
  });
});

describe('the lessons are those of the dates shown', () => {
  it('asks for the week, not for the newest 50', async () => {
    renderLessons(<LessonsPage />);
    await week();
    expect(sent('GET /lessons/date-range').map((c) => c.query)).toEqual([{ startDate: '2027-01-10', endDate: '2027-01-16' }]);
    expect(sent('GET /lessons')).toEqual([]);
    // Names come with the lessons, so no capped list of students is read.
    expect(sent('GET /students')).toEqual([]);
  });

  it('names a student and an instructor the capped lists would miss', async () => {
    school.instructors = Array.from({ length: 1200 }, (_, i) => ({ id: `i-${i}`, fullName: `Teacher ${i}`, status: 'terminated' }));
    school.lessons = [lessonOn(THURSDAY, 'Student Number1001', '08:00', '10:00', { instructorId: 'i-1199' })];
    renderLessons(<LessonsPage />);
    expect(await screen.findByRole('button', { name: /^Student Number1001,.*with Teacher 1199/ })).toBeInTheDocument();
  });

  it('a past week and a far future week are complete when the school has more than 50', async () => {
    // 60 lessons after them and 60 before keep both weeks off any newest-50 page.
    for (let i = 0; i < 60; i += 1) {
      school.lessons.push(lessonOn('2027-01-20', `Filler${i} A`, '08:00', '10:00'), lessonOn('2028-06-01', `Late${i} B`, '08:00', '10:00'));
    }
    const past = ['Ann', 'Ben', 'Cal'].map((n, i) => lessonOn(`2026-11-${23 + i}`, `${n} Past`, '08:00', '10:00', { status: 'completed' }));
    const future = ['Dee', 'Eve', 'Fay'].map((n, i) => lessonOn(`2027-09-${20 + i}`, `${n} Future`, '08:00', '10:00'));
    school.lessons.push(...past, ...future);

    const first = renderLessons(<LessonsPage />, { openDay: '2026-11-24' });
    fireEvent.click(await screen.findByRole('button', { name: 'Week' }));
    for (const l of past) expect(await screen.findByRole('button', { name: new RegExp(`^${l.studentName},`) })).toBeInTheDocument();
    first.unmount();
    renderLessons(<LessonsPage />, { openDay: '2027-09-22' });
    fireEvent.click(await screen.findByRole('button', { name: 'Week' }));
    for (const l of future) expect(await screen.findByRole('button', { name: new RegExp(`^${l.studentName},`) })).toBeInTheDocument();
  });

  it('keeps the last week on screen, under its own dates, until the next one is here', async () => {
    school.lessons = [lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '10:00'), lessonOn('2027-01-21', 'Zoe Adams', '08:00', '10:00')];
    renderLessons(<LessonsPage />);
    await screen.findByText('Ava M.');
    await quiet();
    let release = () => {};
    school.hold['GET /lessons/date-range'] = new Promise((resolve) => (release = resolve));
    later();
    await act(async () => {});
    expect(screen.getByText('Ava M.')).toBeInTheDocument();
    expect(shownDates()).toBe('Jan 10 to 16');
    expect((await headings())[0]).toBe('Sun 100');
    await act(async () => release());
    expect(await screen.findByText('Zoe A.')).toBeInTheDocument();
    expect(screen.queryByText('Ava M.')).not.toBeInTheDocument();
    expect(shownDates()).toBe('Jan 17 to 23');
  });
});

describe('weeks in any browser zone', () => {
  const realTz = process.env.TZ;
  // The browser's own date is years off as well, near midnight.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2031-07-05T23:59:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = realTz;
  });

  describe.each(['UTC', 'America/New_York', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/London'])('browser in %s', (zone) => {
    it.each([
      // today, what is asked for, the dates shown, first and last heading
      ['spring forward', '2027-03-14', '2027-03-14', '2027-03-20', 'Mar 14 to 20', 'Sun 14', 'Sat 20'],
      ['the day before spring forward', '2027-03-13', '2027-03-07', '2027-03-13', 'Mar 7 to 13', 'Sun 7', 'Sat 13'],
      ['fall back', '2027-11-07', '2027-11-07', '2027-11-13', 'Nov 7 to 13', 'Sun 7', 'Sat 13'],
      ['the day before fall back', '2027-11-06', '2027-10-31', '2027-11-06', 'Oct 31 to Nov 6', 'Sun 31', 'Sat 6'],
      ['a Monday', '2027-03-15', '2027-03-14', '2027-03-20', 'Mar 14 to 20', 'Sun 14', 'Sat 20'],
      ['a month end', '2027-08-31', '2027-08-29', '2027-09-04', 'Aug 29 to Sep 4', 'Sun 29', 'Sat 4'],
      ['New Year', '2027-12-31', '2027-12-26', '2028-01-01', 'Dec 26 to Jan 1, 2028', 'Sun 26', 'Sat 1'],
      ['a leap day', '2028-02-29', '2028-02-27', '2028-03-04', 'Feb 27 to Mar 4', 'Sun 27', 'Sat 4'],
    ])('%s', async (_name, today, from, to, shown, first, last) => {
      process.env.TZ = zone;
      school.tenantNow = schoolNow(today, '09:00');
      school.lessons = [lessonOn(from, 'First Day', '08:00', '10:00'), lessonOn(to, 'Last Day', '19:00', '21:00')];
      renderLessons(<LessonsPage />);
      expect(await screen.findByText('First D.')).toBeInTheDocument();
      expect(screen.getByText('Last D.')).toBeInTheDocument();
      expect(sent('GET /lessons/date-range')[0].query).toEqual({ startDate: from, endDate: to });
      expect(shownDates()).toBe(shown);
      const days = (await headings()).map((h) => h!.replace(' today', ''));
      expect(days[0]).toBe(`${first}1`);
      expect(days[days.length - 1]).toBe(`${last}1`);
    });
  });

  // Both ways round, and at times when the browser is already on another day.
  it.each([
    ['America/New_York', 'America/Los_Angeles', '2026-03-01', '23:30'],
    ['America/Los_Angeles', 'America/New_York', '2026-03-01', '00:30'],
    ['Pacific/Kiritimati', 'America/Los_Angeles', '2026-02-28', '12:00'],
  ])("browser in %s, school in %s: today, this month and what is over are the school's", async (zone, timezone, today, time) => {
    process.env.TZ = zone;
    school.tenantNow = { ...schoolNow(today, time), timezone };
    school.hours = [{ instructorId: 'i-dana', dayOfWeek: 0, startTime: '08:00:00', endTime: '17:00:00', isActive: true }];
    const before = lessonOn('2026-02-25', 'Before Today', '08:00', '10:00');
    const after = lessonOn('2026-03-02', 'After Today', '08:00', '10:00');
    school.lessons = [before, after, lessonOn(today, 'On Today', '10:00', '11:00', { status: 'completed' })];
    renderLessons(<LessonsPage />);
    // A Sunday starts its week, so "before" is a week back; a Saturday ends it.
    const sunday = today === '2026-03-01';
    const seesBefore = async () => expect(await screen.findByRole('button', { name: /^Before Today,.*mark this$/ })).toBeInTheDocument();
    const seesAfter = async () => expect(await screen.findByRole('button', { name: /^After Today,.*upcoming$/ })).toBeInTheDocument();
    await (sunday ? seesAfter() : seesBefore());
    const current = screen.getAllByRole('columnheader').filter((h) => h.getAttribute('aria-current') === 'date');
    expect(current.map((h) => h.textContent)).toEqual([`${today === '2026-03-01' ? 'Sun 1' : 'Sat 28'} today1`]);
    expect(current[0]).toBe(screen.getAllByRole('columnheader')[sunday ? 1 : 7]);
    if (sunday) earlier();
    else later();
    await (sunday ? seesBefore() : seesAfter());
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    const [name, first, last, day] = today === '2026-03-01' ? ['March 2026', '2026-03-01', '2026-04-04', 'Sunday, March 1, 2026'] : ['February 2026', '2026-02-01', '2026-02-28', 'Saturday, February 28, 2026'];
    expect(await screen.findByRole('table', { name })).toBeInTheDocument();
    expect(sent('GET /lessons/date-range').slice(-1)[0].query).toEqual({ startDate: first, endDate: last });
    expect(screen.getByRole('button', { name: new RegExp(`^${day}, 1 lesson`) })).toHaveAttribute('aria-current', 'date');
    expect(shownDates()).toBe(name);
  });

  it('goes back and forward over New Year and returns to today', async () => {
    renderLessons(<LessonsPage />);
    await week();
    earlier();
    await waitFor(() => expect(shownDates()).toBe('Jan 3 to 9'));
    earlier();
    await waitFor(() => expect(shownDates()).toBe('Dec 27 to Jan 2'));
    earlier();
    await waitFor(() => expect(shownDates()).toBe('Dec 20 to 26, 2026'));
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(shownDates()).toBe('Jan 10 to 16'));
  });

  // From before one clock change, over New Year, to after the next one.
  it.each(['America/Los_Angeles', 'Pacific/Kiritimati'])('earlier and later never skip or repeat a day (browser in %s)', async (zone) => {
    process.env.TZ = zone;
    renderLessons(<LessonsPage />);
    // Each week once: a week seen again is also read again.
    const asked = () => [...new Set(sent('GET /lessons/date-range').map((c) => c.query.startDate))];
    const seen: string[][] = [];
    const see = async (weeks: number) => {
      await waitFor(() => expect(asked()).toHaveLength(weeks));
      await waitFor(() => expect(screen.getByRole('table').closest('[aria-busy]')).toBeNull());
      seen.push((await headings()).map((h) => h!.replace(/( today)?0$/, '')));
    };
    await week();
    await see(1);
    for (let i = 2; i <= 12; i += 1) {
      earlier();
      await see(i);
    }
    // Back in one go, then on.
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(shownDates()).toBe('Jan 10 to 16'));
    for (let i = 13; i <= 22; i += 1) {
      later();
      await see(i);
    }
    const weeks = asked().map((start, i) => ({ start, days: seen[i] })).sort((a, b) => a.start.localeCompare(b.start));
    expect([weeks[0].start, weeks[21].start]).toEqual(['2026-10-25', '2027-03-21']);
    const expected = Array.from({ length: 22 * 7 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 9, 25 + i));
      return `${d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}`;
    });
    expect(weeks.flatMap((w) => w.days)).toEqual(expected);
  }, 20_000);
});
