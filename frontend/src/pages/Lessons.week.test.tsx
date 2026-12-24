import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installSchool, lessonOn, quiet, removeSchool, renderLessons, school, schoolNow, sent, THURSDAY } from '@/test/lessonsPage';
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
    expect(await headings()).toEqual(['Mon 110', 'Tue 120', 'Wed 130', 'Thu 14 today0', 'Fri 150', 'Sat 160']);
    expect(shownDates()).toBe('Jan 11 to 16');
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
    const cell = within(screen.getAllByRole('row')[1]).getAllByRole('cell')[3];
    const lines = within(cell).getAllByRole('listitem').map((li) => li.textContent);
    expect(lines).toHaveLength(13);
    expect(lines[0]).toContain('9:00');
    expect(cell).not.toHaveTextContent(/more/i);
  });

  describe('Sunday', () => {
    it('is left out of a week without one', async () => {
      school.hours = [{ instructorId: 'i-dana', dayOfWeek: 1, startTime: '08:00:00', endTime: '17:00:00', isActive: true }];
      renderLessons(<LessonsPage />);
      expect(await headings()).toHaveLength(6);
      await quiet();
      expect(await headings()).toHaveLength(6);
    });
    it('is there when it has a lesson', async () => {
      school.lessons = [lessonOn('2027-01-17', 'Ava Mitchell', '08:00', '10:00')];
      renderLessons(<LessonsPage />);
      await screen.findByText('Ava M.');
      expect((await headings()).pop()).toBe('Sun 171');
      expect(shownDates()).toBe('Jan 11 to 17');
    });
    it('is there when someone works Sundays', async () => {
      school.hours = [{ instructorId: 'i-dana', dayOfWeek: 0, startTime: '08:00:00', endTime: '17:00:00', isActive: true }];
      renderLessons(<LessonsPage />);
      await waitFor(async () => expect(await headings()).toHaveLength(7));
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
    expect(sent('GET /lessons/date-range').map((c) => c.query)).toEqual([{ startDate: '2027-01-11', endDate: '2027-01-17' }]);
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
    expect(shownDates()).toBe('Jan 11 to 16');
    expect((await headings())[0]).toBe('Mon 110');
    await act(async () => release());
    expect(await screen.findByText('Zoe A.')).toBeInTheDocument();
    expect(screen.queryByText('Ava M.')).not.toBeInTheDocument();
    expect(shownDates()).toBe('Jan 18 to 23');
  });
});

describe('weeks in any browser zone', () => {
  const realTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = realTz;
  });

  describe.each(['UTC', 'America/New_York', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/London'])('browser in %s', (zone) => {
    it.each([
      // today, what is asked for, the dates shown, first and last heading
      ['spring forward', '2027-03-14', '2027-03-08', '2027-03-14', 'Mar 8 to 14', 'Mon 8', 'Sun 14'],
      ['fall back', '2027-11-07', '2027-11-01', '2027-11-07', 'Nov 1 to 7', 'Mon 1', 'Sun 7'],
      ['a Monday', '2027-03-15', '2027-03-15', '2027-03-21', 'Mar 15 to 21', 'Mon 15', 'Sun 21'],
      ['New Year', '2027-12-31', '2027-12-27', '2028-01-02', 'Dec 27 to Jan 2, 2028', 'Mon 27', 'Sun 2'],
      ['a leap day', '2028-02-29', '2028-02-28', '2028-03-05', 'Feb 28 to Mar 5', 'Mon 28', 'Sun 5'],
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
    expect(await screen.findByRole('button', { name: /^Before Today,.*mark this$/ })).toBeInTheDocument();
    const current = screen.getAllByRole('columnheader').filter((h) => h.getAttribute('aria-current') === 'date');
    expect(current.map((h) => h.textContent)).toEqual([`${today === '2026-03-01' ? 'Sun 1' : 'Sat 28'} today1`]);
    later();
    expect(await screen.findByRole('button', { name: /^After Today,.*upcoming$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    const [name, first, last, day] = today === '2026-03-01' ? ['March 2026', '2026-03-01', '2026-03-31', 'Sunday, March 1'] : ['February 2026', '2026-02-01', '2026-02-28', 'Saturday, February 28'];
    expect(await screen.findByRole('table', { name })).toBeInTheDocument();
    expect(sent('GET /lessons/date-range').slice(-1)[0].query).toEqual({ startDate: first, endDate: last });
    expect(screen.getByRole('button', { name: new RegExp(`^${day}, 1 lesson`) })).toHaveAttribute('aria-current', 'date');
    expect(shownDates()).toBe(name);
  });

  it('goes back and forward over New Year and returns to today', async () => {
    renderLessons(<LessonsPage />);
    await week();
    earlier();
    await waitFor(() => expect(shownDates()).toBe('Jan 4 to 9'));
    earlier();
    await waitFor(() => expect(shownDates()).toBe('Dec 28 to Jan 2'));
    earlier();
    await waitFor(() => expect(shownDates()).toBe('Dec 21 to 26, 2026'));
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(shownDates()).toBe('Jan 11 to 16'));
  });
});
