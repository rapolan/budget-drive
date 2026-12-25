import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installSchool, lessonOn, quiet, removeSchool, renderLessons, school, schoolNow, sent, slot, THURSDAY } from '@/test/lessonsPage';
import type { HomeRole } from '@/test/homePage';
import { LessonsPage } from './Lessons';

// Lessons, Month (docs/ARCHITECTURE.md §105). Today is Thursday, January 14, 2027, 1:15 PM.
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);

beforeEach(() => installSchool());
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

const FRIDAY = '2027-01-15';
const FIND = 'POST /availability/find-slots';
const RANGE = 'GET /lessons/date-range';
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const title = () => screen.getByTestId('shown-dates').textContent;
const table = (name = 'January 2027') => screen.findByRole('table', { name });
const month = async (today = THURSDAY, name = 'January 2027', time = '13:15') => {
  school.tenantNow = schoolNow(today, time);
  sessionStorage.setItem('lessons-view-mode', 'month');
  renderLessons(<LessonsPage />);
  await table(name);
  await quiet();
};
const filterBy = (id: string) => fireEvent.change(screen.getByRole('combobox', { name: 'Instructor' }), { target: { value: id } });
/** A day by its full date, "January 14, 2027". */
const day = (date: string) => screen.getByRole('button', { name: new RegExp(`^\\w+day, ${date}, `) });
const cells = () => screen.getAllByRole('cell');
const weeks = () => screen.getAllByRole('row').length - 1;
/** What a day shows, line by line. */
const lines = (date: string) => [...day(date).querySelectorAll('[data-line]')].map((l) => l.textContent);
const works = (instructorId: string, dayOfWeek: number, more: object = {}) => ({ instructorId, dayOfWeek, startTime: '08:00:00', endTime: '17:00:00', isActive: true, ...more });
const held = () => {
  let release = () => {};
  const until = new Promise<void>((resolve) => (release = resolve));
  return { until, release: () => act(async () => release()) };
};

describe('the weeks shown', () => {
  it.each([
    // today, month, weeks, first and last day asked for, first and last cell
    ['4 weeks', '2026-02-10', 'February 2026', 4, '2026-02-01', '2026-02-28', /^1/, /^28/],
    ['5 weeks', '2027-03-10', 'March 2027', 5, '2027-02-28', '2027-04-03', /^28/, /^3/],
    ['6 weeks', '2027-01-14', 'January 2027', 6, '2026-12-27', '2027-02-06', /^27/, /^6/],
    ['December into January', '2026-12-10', 'December 2026', 5, '2026-11-29', '2027-01-02', /^29/, /^2/],
  ])('%s, whole, and those lessons are asked for', async (_name, today, name, count, startDate, endDate, first, last) => {
    await month(today, name);
    expect(weeks()).toBe(count);
    expect(within(await table(name)).getAllByRole('button')).toHaveLength(count * 7);
    expect(cells()[0]).toHaveTextContent(first);
    expect(cells()[count * 7 - 1]).toHaveTextContent(last);
    expect(sent(RANGE).map((c) => c.query)).toEqual([{ startDate, endDate }]);
  });

  it('starts on Sunday, with the full names for screen readers', async () => {
    await month();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['SunSunday', 'MonMonday', 'TueTuesday', 'WedWednesday', 'ThuThursday', 'FriFriday', 'SatSaturday']);
  });

  it('the days of the month before and after have their own lessons', async () => {
    school.lessons = [
      lessonOn('2026-12-28', 'A B', '08:00', '10:00', { status: 'completed' }),
      lessonOn('2026-12-28', 'C D', '10:15', '12:15', { status: 'completed' }),
      lessonOn('2027-02-06', 'E F', '08:00', '10:00'),
      lessonOn('2026-12-26', 'Too Early', '08:00', '10:00'),
      lessonOn('2027-02-07', 'Too Late', '08:00', '10:00'),
    ];
    await month();
    expect(lines('December 28, 2026')).toEqual(['28', '2 lessons']);
    expect(lines('February 6, 2027')).toEqual(['6', '1 lesson']);
    expect(lines('December 27, 2026')).toEqual(['27', 'No lessons']);
  });

  it('only the first day of the next month says its month', async () => {
    await month();
    expect(lines('February 1, 2027')[0]).toBe('Feb 1');
    expect(lines('January 1, 2027')[0]).toBe('1');
    expect(lines('February 2, 2027')[0]).toBe('2');
    press('Previous month');
    await table('December 2026');
    expect(lines('January 1, 2027')[0]).toBe('Jan 1');
    expect(lines('December 1, 2026')[0]).toBe('1');
  });

  it('"No lessons this month" looks at this month only', async () => {
    school.lessons = [lessonOn('2026-12-28', 'A B', '08:00', '10:00'), lessonOn('2027-02-01', 'C D', '08:00', '10:00')];
    await month();
    expect(screen.getByText('No lessons this month')).toBeInTheDocument();
    press('Next month');
    await table('February 2027');
    await quiet();
    expect(screen.queryByText('No lessons this month')).not.toBeInTheDocument();
  });
});

describe('what a day says', () => {
  it('its lessons, without cancelled ones, and what is to mark', async () => {
    school.lessons = [
      lessonOn(THURSDAY, 'Done D', '08:00', '10:00', { status: 'completed' }),
      lessonOn(THURSDAY, 'Over O', '10:15', '12:15'),
      lessonOn(THURSDAY, 'Now N', '12:30', '14:30'),
      lessonOn(THURSDAY, 'Later L', '15:00', '17:00'),
      lessonOn(THURSDAY, 'Gone G', '15:00', '17:00', { status: 'cancelled' }),
      lessonOn(THURSDAY, 'Missed M', '08:00', '10:00', { status: 'no_show' }),
      lessonOn('2027-01-09', 'Old O', '08:00', '10:00'),
      lessonOn(FRIDAY, 'New N', '08:00', '10:00'),
      lessonOn('2027-01-12', 'Only Cancelled', '08:00', '10:00', { status: 'cancelled' }),
    ];
    await month();
    expect(lines('January 14, 2027')).toEqual(['14', '5 lessons', '1 to mark']);
    expect(lines('January 9, 2027')).toEqual(['9', '1 lesson', '1 to mark']);
    expect(lines('January 15, 2027')).toEqual(['15', '1 lesson']);
    expect(lines('January 12, 2027')).toEqual(['12', 'No lessons']);
  });

  it('everything to a screen reader, with the full date', async () => {
    school.slots = [slot('i-dana', THURSDAY, '17:15', '19:15'), slot('i-luis', FRIDAY, '08:00', '10:00'), slot('i-luis', FRIDAY, '10:15', '12:15')];
    school.lessons = [
      lessonOn(THURSDAY, 'Done D', '08:00', '10:00', { status: 'completed' }),
      lessonOn(THURSDAY, 'Over O', '10:15', '12:15'),
      lessonOn(THURSDAY, 'Gone G', '15:00', '17:00', { status: 'cancelled' }),
      lessonOn(THURSDAY, 'Missed M', '08:00', '10:00', { status: 'no_show', instructorId: 'i-luis' }),
      lessonOn('2027-01-21', 'Full F', '08:00', '17:00'),
    ];
    school.hours = [works('i-dana', 4)];
    await month();
    expect(day('January 14, 2027')).toHaveAccessibleName('Thursday, January 14, 2027, 3 lessons: 1 completed, 1 no-show. 1 cancelled, not counted. 1 to mark. 1 open time. Open this day');
    expect(day('January 15, 2027')).toHaveAccessibleName('Friday, January 15, 2027, no lessons. 2 open times. Open this day');
    expect(day('January 21, 2027')).toHaveAccessibleName('Thursday, January 21, 2027, 1 lesson. Full, no open times. Open this day');
    expect(day('December 27, 2026')).toHaveAccessibleName('Sunday, December 27, 2026, no lessons. Open this day');
    expect(day('January 14, 2027')).toHaveAttribute('aria-current', 'date');
    expect(document.querySelectorAll('table [aria-current]')).toHaveLength(1);
  });

  it('no instructor names and no hover card', async () => {
    school.hours = [works('i-dana', 4), works('i-dana', 5)];
    school.lessons = [lessonOn(THURSDAY, 'A B', '08:00', '10:00')];
    await month();
    fireEvent.mouseEnter(day('January 14, 2027'));
    await act(() => new Promise((r) => setTimeout(r, 250)));
    expect(await table()).not.toHaveTextContent(/Dana|Luis/);
    expect(day('January 14, 2027')).not.toHaveAccessibleName(/Dana/);
    // The card's words; the day's own are in its label.
    expect(document.body).not.toHaveTextContent(/scheduled/);
  });

  it('the instructor filter changes every number', async () => {
    school.hours = [works('i-dana', 4), works('i-luis', 4), works('i-dana', 1), works('i-luis', 1)];
    school.slots = [slot('i-dana', THURSDAY, '17:15', '19:15'), slot('i-luis', THURSDAY, '15:00', '17:00'), slot('i-luis', THURSDAY, '17:15', '19:15'), slot('i-dana', '2027-01-18', '15:00', '17:00')];
    school.lessons = [
      lessonOn(THURSDAY, 'A B', '08:00', '10:00'),
      lessonOn(THURSDAY, 'C D', '10:15', '12:15'),
      lessonOn(THURSDAY, 'E F', '08:00', '10:00', { instructorId: 'i-luis' }),
      lessonOn('2027-01-18', 'G H', '08:00', '10:00', { instructorId: 'i-luis' }),
    ];
    await month();
    expect(lines('January 14, 2027')).toEqual(['14', '3 lessons', '3 to mark', '3 open']);
    expect(lines('January 18, 2027')).toEqual(['18', '1 lesson', '1 open']);
    filterBy('i-luis');
    expect(lines('January 14, 2027')).toEqual(['14', '1 lesson', '1 to mark', '2 open']);
    expect(lines('January 18, 2027')).toEqual(['18', '1 lesson', 'Full']);
    filterBy('i-dana');
    expect(lines('January 14, 2027')).toEqual(['14', '2 lessons', '2 to mark', '1 open']);
    expect(lines('January 18, 2027')).toEqual(['18', 'No lessons', '1 open']);
  });
});

describe('open times', () => {
  it('one request, from today to the last Saturday shown', async () => {
    await month();
    expect(sent(FIND).map((c) => c.body)).toEqual([{ startDate: '2027-01-14T00:00:00Z', endDate: '2027-02-06T23:59:59Z', duration: 120 }]);
    press('Next month');
    await table('February 2027');
    await quiet();
    expect(sent(FIND)[1].body).toEqual({ startDate: '2027-01-31T00:00:00Z', endDate: '2027-03-06T23:59:59Z', duration: 120 });
  });

  it('a month that is over asks for none', async () => {
    await month();
    press('Previous month');
    await table('December 2026');
    press('Previous month');
    await table('November 2026');
    await quiet();
    // December's sheet ends on January 2, before today.
    expect(sent(FIND)).toHaveLength(1);
    expect(await table('November 2026')).not.toHaveTextContent(/open|Full/);
  });

  it.each(['all', 'i-dana', 'i-luis'])('Month and Week show the same number for each day (%s)', async (who) => {
    school.lessons = [lessonOn(THURSDAY, 'A B', '15:00', '17:00'), lessonOn('2027-01-16', 'C D', '08:00', '10:00', { instructorId: 'i-luis' })];
    school.timeOff = [{ instructorId: 'i-luis', startDate: FRIDAY, endDate: FRIDAY, startTime: null, endTime: null, isApproved: true }];
    school.slots = [
      slot('i-dana', THURSDAY, '12:30', '14:30'), // started
      slot('i-dana', THURSDAY, '14:45', '16:45'), // on a lesson
      slot('i-dana', THURSDAY, '17:15', '19:15'),
      slot('i-luis', THURSDAY, '14:45', '16:45'),
      slot('i-luis', THURSDAY, '17:15', '19:15'),
      slot('i-luis', FRIDAY, '08:00', '10:00'), // time off
      slot('i-dana', FRIDAY, '08:00', '10:00'),
      slot('i-luis', '2027-01-16', '10:05', '12:05'), // inside the buffer
      slot('i-luis', '2027-01-16', '12:30', '14:30'),
    ];
    await month();
    filterBy(who);
    const dates = ['10', '11', '12', '13', '14', '15', '16'];
    const numberIn = (text: string | null) => [...(text ?? '').matchAll(/(\d+) open/g)].reduce((sum, m) => sum + Number(m[1]), 0);
    const inMonth = dates.map((d) => numberIn(lines(`January ${d}, 2027`).join(' ')));
    expect(inMonth).toEqual({ all: [0, 0, 0, 0, 3, 1, 1], 'i-dana': [0, 0, 0, 0, 1, 1, 0], 'i-luis': [0, 0, 0, 0, 2, 0, 1] }[who]);
    press('Week');
    await screen.findByRole('table', { name: /^Lessons/ });
    await quiet();
    const rows = screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell'));
    expect(dates.map((_, i) => rows.reduce((sum, row) => sum + numberIn([...row[i].querySelectorAll('button')].map((b) => b.textContent).join(' ')), 0))).toEqual(inMonth);
  });

  it('the month is there while they load, and only they are added', async () => {
    const slow = held();
    school.hold[FIND] = slow.until;
    school.hours = [works('i-dana', 5), works('i-dana', 1)];
    school.lessons = [lessonOn(FRIDAY, 'A B', '08:00', '10:00'), lessonOn('2027-01-18', 'C D', '08:00', '17:00')];
    school.slots = [slot('i-dana', FRIDAY, '10:15', '12:15')];
    await month();
    expect(lines('January 15, 2027')).toEqual(['15', '1 lesson']);
    // Not "Full" either: that isn't known yet.
    expect(lines('January 18, 2027')).toEqual(['18', '1 lesson']);
    expect(day('January 18, 2027')).toHaveAccessibleName('Monday, January 18, 2027, 1 lesson. Open this day');
    const before = day('January 15, 2027').className;
    await slow.release();
    await waitFor(() => expect(lines('January 15, 2027')).toEqual(['15', '1 lesson', '1 open']));
    expect(lines('January 18, 2027')).toEqual(['18', '1 lesson', 'Full']);
    expect(day('January 15, 2027').className).toBe(before);
  });

  it.each([FIND, 'GET /availability/settings', 'GET /availability/instructor/i-dana/time-off'])('%s failed: one line says so, and nothing is called full', async (call) => {
    school.fail[call] = 500;
    school.hours = [works('i-dana', 5)];
    school.lessons = [lessonOn(FRIDAY, 'A B', '08:00', '10:00')];
    school.slots = [slot('i-dana', THURSDAY, '17:15', '19:15')];
    await month();
    expect(await screen.findByText("Open times couldn't be loaded")).toBeInTheDocument();
    expect(lines('January 15, 2027')).toEqual(['15', '1 lesson']);
    expect(lines('January 14, 2027')).toEqual(['14', 'No lessons']);
  });

  it('a past day has none, whatever the server says, and is quieter', async () => {
    school.hours = [works('i-dana', 3)];
    school.lessons = [lessonOn('2027-01-13', 'A B', '08:00', '10:00', { status: 'completed' })];
    school.slots = [slot('i-dana', '2027-01-13', '15:00', '17:00')];
    await month();
    expect(lines('January 13, 2027')).toEqual(['13', '1 lesson']);
    const look = (date: string) => day(date).querySelector('[data-line]')!.className;
    expect(look('January 13, 2027')).toContain('text-tx-secondary');
    expect(look('January 15, 2027')).toContain('text-tx-primary');
    expect(look('February 2, 2027')).toContain('text-tx-secondary');
  });

  it('a Sunday when one instructor works', async () => {
    school.hours = [works('i-luis', 0)];
    school.slots = [slot('i-luis', '2027-01-17', '09:00', '11:00')];
    school.lessons = [lessonOn('2027-01-17', 'A B', '12:00', '14:00', { instructorId: 'i-luis' }), lessonOn('2027-01-24', 'C D', '09:00', '17:00', { instructorId: 'i-luis' })];
    await month();
    expect(lines('January 17, 2027')).toEqual(['17', '1 lesson', '1 open']);
    expect(lines('January 24, 2027')).toEqual(['24', '1 lesson', 'Full']);
    expect(lines('January 31, 2027')).toEqual(['31', 'No lessons']);
    filterBy('i-dana');
    expect(lines('January 24, 2027')).toEqual(['24', 'No lessons']);
  });

  it('booking, marking and cancelling refresh Month', async () => {
    const lesson = lessonOn(THURSDAY, 'Nora Hayes', '10:15', '12:15');
    school.lessons = [lesson];
    await month();
    expect(lines('January 14, 2027')).toEqual(['14', '1 lesson', '1 to mark']);
    fireEvent.click(day('January 14, 2027'));
    fireEvent.click(await screen.findByRole('button', { name: /^Nora Hayes,/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Completed' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark completed' }));
    await waitFor(() => expect(sent(`POST /lessons/${lesson.id}/complete`)).toHaveLength(1));
    await quiet();
    const asked = sent(FIND).length;
    press('Month');
    await waitFor(() => expect(lines('January 14, 2027')).toEqual(['14', '1 lesson']));
    await quiet();
    expect(sent(FIND).length).toBeGreaterThan(asked);
  });
});

describe('"Full" only when it is certain', () => {
  // All of it true: tomorrow, one lesson, Dana works Fridays, nothing open.
  beforeEach(() => {
    school.hours = [works('i-dana', 5)];
    school.lessons = [lessonOn(FRIDAY, 'A B', '08:00', '17:00')];
  });
  const tomorrow = () => lines('January 15, 2027');

  it('all of it true', async () => {
    await month();
    expect(tomorrow()).toEqual(['15', '1 lesson', 'Full']);
  });
  it('also today', async () => {
    school.lessons = [lessonOn(THURSDAY, 'A B', '14:00', '17:00')];
    school.hours = [works('i-dana', 4)];
    await month();
    expect(lines('January 14, 2027')).toEqual(['14', '1 lesson', 'Full']);
  });

  it.each<[string, () => void]>([
    ['the day is over', () => (school.tenantNow = schoolNow('2027-01-16', '09:00'))],
    ['no lesson', () => (school.lessons = [])],
    ['only a cancelled lesson', () => (school.lessons = [lessonOn(FRIDAY, 'A B', '08:00', '17:00', { status: 'cancelled' })])],
    ['no one has hours', () => (school.hours = [])],
    ['hours on another weekday', () => (school.hours = [works('i-dana', 4)])],
    ['hours that are switched off', () => (school.hours = [works('i-dana', 5, { isActive: false })])],
    ['hours of someone who no longer teaches', () => (school.instructors[0].status = 'terminated')],
    ['hours of someone the filter hides', () => sessionStorage.setItem('lessons-calendar-instructor-filter', 'i-luis')],
    ['a time is open', () => (school.slots = [slot('i-luis', FRIDAY, '08:00', '10:00')])],
    ['open times failed', () => (school.fail[FIND] = 500)],
    ['the hours did not load', () => (school.fail['GET /availability/all'] = 500)],
    ['a viewer', () => (school.role = 'viewer')],
  ])('not when: %s', async (_why, change) => {
    change();
    await month(school.tenantNow.today, 'January 2027', school.tenantNow.currentTime);
    expect(tomorrow()[0]).toBe('15');
    expect(await table()).not.toHaveTextContent(/full/i);
    expect(day('January 15, 2027')).not.toHaveAccessibleName(/full/i);
  });

  it('not while the next month is still loading its open times', async () => {
    await month();
    const slow = held();
    school.hold[FIND] = slow.until;
    school.lessons.push(lessonOn('2027-02-05', 'C D', '08:00', '17:00'), lessonOn('2027-02-12', 'E F', '08:00', '17:00'));
    press('Next month');
    await table('February 2027');
    await quiet();
    // February 5 was on January's sheet too.
    expect(await table('February 2027')).not.toHaveTextContent('Full');
    await slow.release();
    await waitFor(() => expect(lines('February 12, 2027')).toEqual(['12', '1 lesson', 'Full']));
    expect(lines('February 5, 2027')).toEqual(['5', '1 lesson', 'Full']);
  });
});

describe('who sees what', () => {
  const fill = () => {
    school.lessons = [lessonOn('2027-01-13', 'A B', '08:00', '10:00')];
    school.slots = [slot('i-dana', FRIDAY, '08:00', '10:00')];
  };
  it.each<HomeRole>(['owner', 'admin', 'staff'])('%s: lessons, to mark and open', async (role) => {
    school.role = role;
    fill();
    await month();
    expect(lines('January 13, 2027')).toEqual(['13', '1 lesson', '1 to mark']);
    expect(lines('January 15, 2027')).toEqual(['15', 'No lessons', '1 open']);
    expect(school.refused).toEqual([]);
  });

  it.each([1366, 390])('viewer at %ipx: lesson counts only, and nothing refused', async (width) => {
    installSchool({ width });
    school.role = 'viewer';
    fill();
    await month();
    expect(lines('January 13, 2027')).toEqual(width === 390 ? ['13', '1'] : ['13', '1 lesson']);
    expect(day('January 13, 2027')).toHaveAccessibleName('Wednesday, January 13, 2027, 1 lesson. Open this day');
    expect(document.body).not.toHaveTextContent(/to mark|\d open/);
    expect(sent(FIND)).toEqual([]);
    expect(school.refused).toEqual([]);
  });
});

describe('opening a day and coming back', () => {
  it.each([
    ['January 20, 2027', 'Wed, Jan 20'],
    ['February 1, 2027', 'Mon, Feb 1'],
    ['December 27, 2026', 'Sun, Dec 27, 2026'],
  ])('%s opens Day on it, and Month is January again', async (date, shown) => {
    await month();
    fireEvent.click(day(date));
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(title()).toBe(shown));
    press('Month');
    expect(await table('January 2027')).toBeInTheDocument();
    expect(title()).toBe('January 2027');
  });

  it('also after a day or two, List or the 3 key, but not from a day January does not show', async () => {
    await month();
    fireEvent.click(day('February 1, 2027'));
    press('Next day');
    await waitFor(() => expect(title()).toBe('Tue, Feb 2'));
    press('List');
    fireEvent.keyDown(document.body, { key: '3' });
    expect(await table('January 2027')).toBeInTheDocument();
    fireEvent.click(day('February 6, 2027'));
    press('Next day');
    await waitFor(() => expect(title()).toBe('Sun, Feb 7'));
    press('Month');
    expect(await table('February 2027')).toBeInTheDocument();
  });

  it('a month reached with the arrows is not sent back to an older one', async () => {
    await month();
    fireEvent.click(day('February 1, 2027'));
    press('Month');
    await table('January 2027');
    press('Next month');
    await table('February 2027');
    press('Week');
    await waitFor(() => expect(title()).toBe('Jan 31 to Feb 6'));
    press('Month');
    expect(await table('February 2027')).toBeInTheDocument();
  });

  it('a day pressed while the next month loads: back is the month it was pressed in', async () => {
    await month();
    const slow = held();
    school.holdWhen = (call, query) => (call === RANGE && query.startDate === '2027-01-31' ? slow.until : undefined);
    press('Next month');
    await act(async () => {});
    expect(title()).toBe('January 2027');
    fireEvent.click(day('February 2, 2027'));
    press('Month');
    expect(await table('January 2027')).toBeInTheDocument();
    await slow.release();
    expect(title()).toBe('January 2027');
  });
});

describe('fast through the months, slow answers', () => {
  it('never one month\'s numbers under another\'s name', async () => {
    school.hours = [works('i-dana', 5)];
    school.lessons = [lessonOn(FRIDAY, 'Jan J', '08:00', '10:00'), lessonOn('2027-02-12', 'Feb F', '08:00', '10:00'), lessonOn('2027-02-12', 'Feb G', '10:15', '12:15'), lessonOn('2027-03-12', 'Mar M', '08:00', '10:00')];
    school.slots = [slot('i-dana', FRIDAY, '15:00', '17:00'), slot('i-dana', '2027-02-12', '15:00', '17:00'), slot('i-dana', '2027-03-12', '13:00', '15:00'), slot('i-dana', '2027-03-12', '15:15', '17:15')];
    await month();
    const february = held();
    const march = held();
    school.holdWhen = (call, query) => (call !== RANGE ? undefined : query.startDate === '2027-01-31' ? february.until : query.startDate === '2027-02-28' ? march.until : undefined);
    press('Next month');
    press('Next month');
    await act(async () => {});
    const stillJanuary = () => {
      expect(title()).toBe('January 2027');
      expect(weeks()).toBe(6);
      // Its open times stay as well: nothing goes blank.
      expect(lines('January 15, 2027')).toEqual(['15', '1 lesson', '1 open']);
    };
    stillJanuary();
    await february.release();
    await quiet();
    stillJanuary();
    await march.release();
    await table('March 2027');
    await quiet();
    expect(title()).toBe('March 2027');
    expect(lines('March 12, 2027')).toEqual(['12', '1 lesson', '2 open']);
    // The month that was only passed through never cost an open-times request.
    expect(sent(FIND).map((c) => c.body.startDate.slice(0, 10))).toEqual(['2027-01-14', '2027-02-28']);
  });

  it('open times of a month that was left never show in the next', async () => {
    school.slots = [slot('i-dana', '2027-02-02', '08:00', '10:00'), slot('i-dana', '2027-03-02', '08:00', '10:00')];
    const slow = held();
    let asked = 0;
    school.holdWhen = (call) => (call === FIND && (asked += 1) === 1 ? slow.until : undefined);
    await month();
    press('Next month');
    await table('February 2027');
    await waitFor(() => expect(lines('February 2, 2027')).toEqual(['2', 'No lessons', '1 open']));
    await slow.release();
    await quiet();
    expect(title()).toBe('February 2027');
    expect(lines('March 2, 2027')).toEqual(['2', 'No lessons', '1 open']);
  });
});

describe('a browser in another time zone', () => {
  const realTz = process.env.TZ;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2031-07-05T23:59:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = realTz;
  });

  it.each(
    ['UTC', 'America/New_York', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'].flatMap((zone) => [
      [zone, 'just before midnight', '2027-01-31', '23:59', 'January 2027', '2026-12-27', '2027-02-06', 'January 31, 2027'],
      [zone, 'just after midnight', '2027-02-01', '00:01', 'February 2027', '2027-01-31', '2027-03-06', 'February 1, 2027'],
      [zone, 'the day the clocks change', '2027-03-14', '09:00', 'March 2027', '2027-02-28', '2027-04-03', 'March 14, 2027'],
    ])
  )('%s, %s', async (zone, _when, today, time, name, startDate, endDate, current) => {
    process.env.TZ = zone;
    school.lessons = [
      lessonOn('2027-01-31', 'Last Day', '19:00', '21:00'),
      lessonOn('2027-02-01', 'First Day', '08:00', '10:00'),
      lessonOn('2027-03-14', 'Clock Day', '08:00', '10:00', { status: 'completed' }),
    ];
    school.slots = [slot('i-dana', '2027-01-30', '15:00', '17:00'), slot('i-dana', '2027-02-02', '15:00', '17:00')];
    await month(today, name, time);
    expect(sent(RANGE).map((c) => c.query)).toEqual([{ startDate, endDate }]);
    expect(day(current)).toHaveAttribute('aria-current', 'date');
    if (today < '2027-03') {
      expect(lines('January 31, 2027')).toEqual(['31', '1 lesson', '1 to mark']);
      expect(lines('February 1, 2027')).toEqual([today === '2027-02-01' ? '1' : 'Feb 1', '1 lesson']);
      expect(lines('February 2, 2027')).toEqual(['2', 'No lessons', '1 open']);
    } else expect(lines(current)).toEqual(['14', '1 lesson']);
  });
});

describe('on a phone', () => {
  beforeEach(() => installSchool({ width: 390 }));

  it('a letter for each weekday, the number of lessons, and a dot for what is to mark', async () => {
    school.slots = [slot('i-dana', FRIDAY, '08:00', '10:00')];
    school.lessons = [lessonOn('2027-01-09', 'A B', '08:00', '10:00'), lessonOn('2027-01-09', 'C D', '10:15', '12:15', { status: 'completed' }), lessonOn(FRIDAY, 'E F', '15:00', '17:00')];
    await month();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['SSunday', 'MMonday', 'TTuesday', 'WWednesday', 'TThursday', 'FFriday', 'SSaturday']);
    expect(lines('January 9, 2027')).toEqual(['9', '2']);
    expect(lines('January 15, 2027')).toEqual(['15', '1']);
    expect(lines('January 14, 2027')).toEqual(['14', '']);
    expect(lines('February 1, 2027')[0]).toBe('1');
    expect(within(day('January 9, 2027')).getByTestId('to-mark-dot')).toBeInTheDocument();
    expect(screen.getAllByTestId('to-mark-dot')).toHaveLength(2);
    expect(screen.getByText('Has lessons to mark')).toBeInTheDocument();
    expect(day('January 9, 2027')).toHaveAccessibleName('Saturday, January 9, 2027, 2 lessons: 1 completed. 1 to mark. Open this day');
    // No open counts, and none are asked for.
    await quiet();
    expect(await table()).not.toHaveTextContent('open');
    expect(sent(FIND)).toEqual([]);
  });

  it('no dot, no line about the dot', async () => {
    school.lessons = [lessonOn('2027-01-09', 'A B', '08:00', '10:00', { instructorId: 'i-luis' })];
    await month();
    expect(screen.getByText('Has lessons to mark')).toBeInTheDocument();
    filterBy('i-dana');
    expect(screen.queryByText('Has lessons to mark')).not.toBeInTheDocument();
    expect(screen.queryByTestId('to-mark-dot')).not.toBeInTheDocument();
  });

  it('opens a day of the month after, comes back, and still has Today and the filter', async () => {
    await month();
    press('Next month');
    await table('February 2027');
    fireEvent.click(day('March 2, 2027'));
    expect(await screen.findByRole('group', { name: 'Day' })).toBeInTheDocument();
    press('Search lessons');
    press('Month');
    expect(await table('February 2027')).toBeInTheDocument();
    press('Today');
    expect(await table('January 2027')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Instructor' })).toBeInTheDocument();
  });
});
