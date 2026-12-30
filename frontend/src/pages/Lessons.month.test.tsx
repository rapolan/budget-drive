import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

describe('the height of the weeks (§131)', () => {
  // jsdom has no layout: the page has room for `room` px of weeks, and says how much it scrolls.
  const roomFor = (room: number, text = 16, wide = 1456) => {
    const rows = 600;
    const rect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(rows);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'TBODY' ? ({ ...rect.call(this), height: rows } as DOMRect) : rect.call(this);
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(wide);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1000 + rows - room);
    document.documentElement.style.fontSize = `${text}px`;
  };
  afterEach(() => (document.documentElement.style.fontSize = ''));
  const forms = () => new Set(screen.getAllByRole('cell').map((cell) => within(cell).getByRole('button').className));
  const inMain = async (...at: Parameters<typeof month>) => {
    const main = document.createElement('main');
    document.body.append(main);
    const [today = THURSDAY, name = 'January 2027'] = at;
    school.tenantNow = schoolNow(today, '13:15');
    sessionStorage.setItem('lessons-view-mode', 'month');
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><LessonsPage /></MemoryRouter>
      </QueryClientProvider>,
      { container: main }
    );
    await table(name);
    await quiet();
    return document.querySelector('tbody')!;
  };

  it.each([
    // The laptop of these tests is wider than 1280px: 91px a week.
    ['six weeks with room for three lines', THURSDAY, 'January 2027', 546, 16, 'three-lines'],
    ['six weeks without', THURSDAY, 'January 2027', 545, 16, 'two-lines'],
    ['four weeks need less', '2026-02-10', 'February 2026', 364, 16, 'three-lines'],
    ['larger text needs more', '2026-02-10', 'February 2026', 364, 32, 'two-lines'],
  ])('%s', async (_name, today, name, room, text, form) => {
    roomFor(room, text);
    const body = await inMain(today, name);
    expect(body).toHaveAttribute('data-form', form);
    expect(forms().size).toBe(1);
  });

  it('a day too narrow for two things in one line keeps three', async () => {
    roomFor(545, 32, 1399);
    expect(await inMain()).toHaveAttribute('data-form', 'three-lines');
  });

  it('two lines say and do the same as three', async () => {
    school.hours = [works('i-dana', 4), works('i-dana', 5)];
    school.slots = [slot('i-dana', FRIDAY, '10:15', '12:15')];
    school.lessons = [lessonOn(THURSDAY, 'Over O', '10:15', '12:15'), lessonOn(FRIDAY, 'A B', '08:00', '10:00')];
    roomFor(400);
    expect(await inMain()).toHaveAttribute('data-form', 'two-lines');
    // The lesson of today is over, and so are the day's times: that isn't "Full".
    expect(lines('January 14, 2027')).toEqual(['14', '1 lesson', '1 to mark', 'None left']);
    expect(lines('January 15, 2027')).toEqual(['15', '1 lesson', '1 open']);
    expect(day('January 15, 2027')).toHaveAccessibleName('Friday, January 15, 2027, 1 lesson. 1 open time. Open this day');
    fireEvent.click(day('January 15, 2027'));
    expect(title()).toBe('Fri, Jan 15');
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

  const today = () => lines('January 14, 2027');
  const TODAY_LABEL = 'Thursday, January 14, 2027, 1 lesson. No open times left today. Open this day';

  it('not today when only the day\'s times are over: said calmly, without red', async () => {
    school.lessons = [lessonOn(THURSDAY, 'A B', '08:00', '10:00', { status: 'completed' })];
    school.hours = [works('i-dana', 4), works('i-luis', 4)];
    await month(THURSDAY, 'January 2027', '16:30');
    expect(today()).toEqual(['14', '1 lesson', 'None left']);
    expect(day('January 14, 2027')).toHaveAccessibleName(TODAY_LABEL.replace('1 lesson', '1 lesson: 1 completed'));
    expect(day('January 14, 2027').querySelector('[data-level]')).toBeNull();
    const words = [...day('January 14, 2027').querySelectorAll('[data-line]')].find((l) => l.textContent === 'None left')!;
    expect(words.className).not.toMatch(/danger/);
  });

  it('nor when one of two still teaches and the other could have, earlier', async () => {
    school.lessons = [lessonOn(THURSDAY, 'A B', '15:00', '17:00')];
    school.hours = [works('i-dana', 4), works('i-luis', 4)];
    await month(THURSDAY, 'January 2027', '15:30');
    expect(today()).toEqual(['14', '1 lesson', 'None left']);
    // Of the one who teaches until the end it is certain.
    filterBy('i-dana');
    expect(today()).toEqual(['14', '1 lesson', 'Full']);
  });

  it('on a phone: no red bar, and the words for a screen reader', async () => {
    installSchool({ width: 390 });
    school.lessons = [lessonOn(THURSDAY, 'A B', '08:00', '10:00')];
    school.hours = [works('i-dana', 4)];
    await month(THURSDAY, 'January 2027', '16:30');
    expect(day('January 14, 2027').querySelector('[data-level]')).toBeNull();
    expect(day('January 14, 2027')).toHaveAccessibleName(TODAY_LABEL.replace('. No', '. 1 to mark. No'));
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

/** How full a day is drawn: which bar, and how far. null: no bar. */
const bar = (date: string) => {
  const drawn = day(date).querySelector<HTMLElement>('[data-level]');
  return drawn && [drawn.dataset.level, drawn.querySelector<HTMLElement>('span')!.style.width];
};
const bars = () => document.querySelectorAll('td [data-level]').length;
const key = () => [...(screen.queryByTestId('month-key')?.children ?? [])].map((item) => item.textContent);
/** `count` lessons, or open times, one after another from 6 AM. */
const at = (n: number) => [`${String(6 + (n % 16)).padStart(2, '0')}:00`, `${String(7 + (n % 16)).padStart(2, '0')}:00`] as const;
const taken = (date: string, count: number, more: object = {}) => Array.from({ length: count }, (_, n) => lessonOn(date, `S ${n}`, ...at(n), { instructorId: 'i-dana', ...more }));
const free = (date: string, count: number, instructorId = 'i-luis') => Array.from({ length: count }, (_, n) => slot(instructorId, date, ...at(n)));
const everyDay = (instructorId: string) => [0, 1, 2, 3, 4, 5, 6].map((d) => works(instructorId, d));

describe.each([['laptop', 1366], ['phone', 390]] as const)('how full a day is, on a %s', (_screen, width) => {
  const isWide = width >= 1024;
  /** What stands under the number of lessons on a laptop; a phone has no words. */
  const word = (date: string) => lines(date).find((l) => /open|Full/.test(l!)) ?? null;
  const expectNothing = (date: string) => {
    expect(bar(date)).toBeNull();
    expect(word(date)).toBeNull();
    expect(day(date)).not.toHaveAccessibleName(/open time|full/i);
  };
  beforeEach(() => {
    installSchool({ width });
    school.scheduling.bufferTimeBetweenLessons = 0;
    school.hours = [...everyDay('i-dana'), ...everyDay('i-luis')];
  });

  it.each([
    // taken, open, color, width, word, for screen readers
    [17, 3, 'nearly', '85%', '3 open', 'Nearly full, 3 open times'],
    [14, 6, 'open', '70%', '6 open', '6 open times'],
    [3, 1, 'nearly', '75%', '1 open', 'Nearly full, 1 open time'],
    [2, 1, 'open', null, '1 open', '1 open time'],
    [4, 0, 'full', '', 'Full', 'Full, no open times'],
    [0, 12, 'open', '0%', '12 open', '12 open times'],
  ])('%i taken and %i open: %s', async (lessons, open, level, drawn, words, spoken) => {
    school.lessons = taken(FRIDAY, lessons);
    school.slots = free(FRIDAY, open);
    await month();
    expect(bar('January 15, 2027')![0]).toBe(level);
    if (drawn !== null) expect(bar('January 15, 2027')![1]).toBe(drawn);
    expect(word('January 15, 2027')).toBe(isWide ? words : null);
    const name = day('January 15, 2027').getAttribute('aria-label')!;
    expect(name.split('. ')).toContain(spoken);
    expect(name.includes('Nearly full')).toBe(level === 'nearly');
    expect(bars()).toBe(1);
  });

  it('nothing taken and nothing open: nothing', async () => {
    await month();
    expect(bars()).toBe(0);
    expectNothing('January 15, 2027');
  });

  it('screen readers get the words, never the bar', async () => {
    school.lessons = taken(FRIDAY, 1);
    school.slots = free(FRIDAY, 1);
    await month();
    for (const drawn of document.querySelectorAll('[data-level]')) expect(drawn).toHaveAttribute('aria-hidden', 'true');
    expect(document.querySelectorAll('[data-level]').length).toBeGreaterThan(0);
  });

  it('cancelled and no-show lessons fill nothing, a completed one does', async () => {
    school.lessons = [
      ...taken(FRIDAY, 3, { status: 'cancelled' }), ...taken(FRIDAY, 3, { status: 'no_show' }), ...taken(FRIDAY, 1),
      lessonOn(THURSDAY, 'This Morning', '08:00', '10:00', { status: 'completed' }), ...taken(THURSDAY, 5, { status: 'no_show' }),
    ];
    school.slots = [...free(FRIDAY, 1), slot('i-luis', THURSDAY, '15:00', '17:00')];
    await month();
    expect(bar('January 15, 2027')).toEqual(['open', '50%']);
    expect(bar('January 14, 2027')).toEqual(['open', '50%']);
  });

  it('only a no-show, and nothing open: nothing was taken, so nothing is said', async () => {
    school.lessons = [lessonOn(THURSDAY, 'Missed M', '08:00', '10:00', { status: 'no_show' })];
    await month();
    expectNothing('January 14, 2027');
  });

  it('a past day has nothing; today counts only the times still to come', async () => {
    school.lessons = [...taken('2027-01-13', 2, { status: 'completed' }), ...taken(THURSDAY, 3, { status: 'completed' })];
    school.slots = [...free('2027-01-13', 2), slot('i-luis', THURSDAY, '08:00', '10:00'), slot('i-luis', THURSDAY, '13:00', '15:00'), slot('i-luis', THURSDAY, '15:00', '17:00')];
    await month();
    expectNothing('January 13, 2027');
    expect(bar('January 14, 2027')).toEqual(['nearly', '75%']);
  });

  it('the days of the month before and after that are on the sheet', async () => {
    school.lessons = [...taken('2026-12-28', 2), ...taken('2027-02-01', 1), ...taken('2027-02-02', 2)];
    school.slots = [...free('2026-12-28', 1), ...free('2027-02-01', 3)];
    await month();
    expectNothing('December 28, 2026');
    expect(bar('February 1, 2027')).toEqual(['open', '25%']);
    expect(bar('February 2, 2027')![0]).toBe('full');
  });

  it('a day nobody works, everybody off without lessons, and one of two off', async () => {
    const off = (instructorId: string, date: string) => ({ instructorId, startDate: date, endDate: date, startTime: null, endTime: null, isApproved: true });
    school.hours = [1, 2, 3, 4, 5].flatMap((d) => [works('i-dana', d), works('i-luis', d)]);
    school.timeOff = [off('i-dana', '2027-01-18'), off('i-luis', '2027-01-18'), off('i-luis', '2027-01-19')];
    school.lessons = taken('2027-01-17', 1); // a Sunday, by hand
    school.slots = ['2027-01-18', '2027-01-19'].flatMap((date) => [...free(date, 2, 'i-dana'), ...free(date, 2, 'i-luis')]);
    await month();
    expectNothing('January 17, 2027');
    expectNothing('January 18, 2027');
    expect(day('January 19, 2027')).toHaveAccessibleName(/ 2 open times/);
    expect(bar('January 19, 2027')).toEqual(['open', '0%']);
  });

  it('one instructor: their lessons and their times. Full for one, green for all', async () => {
    school.lessons = [...taken(FRIDAY, 4), lessonOn(FRIDAY, 'Evening E', '20:00', '21:00', { instructorId: 'i-luis' })];
    school.slots = free(FRIDAY, 5);
    await month();
    expect(bar('January 15, 2027')).toEqual(['open', '50%']);
    filterBy('i-dana');
    expect(bar('January 15, 2027')![0]).toBe('full');
    filterBy('i-luis');
    expect(bar('January 15, 2027')).toEqual(['open', expect.stringMatching(/^16\.6/)]);
  });

  it.each(['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'])("the school's day counts, just around its midnight, with the browser in %s", async (zone) => {
    const realTz = process.env.TZ;
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2031-07-05T23:59:00Z') });
    try {
      process.env.TZ = zone;
      school.lessons = [...taken(THURSDAY, 1, { status: 'completed' }), ...taken(FRIDAY, 1)];
      school.slots = [slot('i-luis', THURSDAY, '23:59', '23:59'), slot('i-luis', FRIDAY, '08:00', '10:00')];
      await month(THURSDAY, 'January 2027', '23:58');
      expect([bar('January 14, 2027'), bar('January 15, 2027')]).toEqual([['open', '50%'], ['open', '50%']]);
      cleanup();
      await month(FRIDAY, 'January 2027', '00:01');
      expect([bar('January 14, 2027'), bar('January 15, 2027')]).toEqual([null, ['open', '50%']]);
    } finally {
      vi.useRealTimers();
      process.env.TZ = realTz;
    }
  });

  it('the calendar is there at once, and the bars come when they are ready', async () => {
    const slow = held();
    school.hold[FIND] = slow.until;
    school.lessons = taken(FRIDAY, 1);
    school.slots = free(FRIDAY, 1);
    await month();
    expect(sent(FIND)).toHaveLength(1);
    expect(day('January 15, 2027')).toBeInTheDocument();
    expect(bars()).toBe(0);
    expect(key()).toEqual([]);
    expectNothing('January 15, 2027');
    await slow.release();
    await waitFor(() => expect(bar('January 15, 2027')).toEqual(['open', '50%']));
  });

  it.each([FIND, 'GET /availability/settings', 'GET /availability/instructor/i-luis/time-off'])('%s failed: one line, no bar, no word, no key', async (call) => {
    school.fail[call] = 500;
    school.lessons = taken(FRIDAY, 1);
    school.slots = free(FRIDAY, 1);
    await month();
    expect(await screen.findByText("Open times couldn't be loaded")).toBeInTheDocument();
    expect(bars()).toBe(0);
    expect(key()).toEqual([]);
    expectNothing('January 15, 2027');
  });

  it('a viewer: no bar, no word, no key, and nothing asked', async () => {
    school.role = 'viewer';
    school.lessons = [...taken(FRIDAY, 1), ...taken('2027-01-09', 1)];
    school.slots = free(FRIDAY, 1);
    await month();
    expect(bars()).toBe(0);
    expect(key()).toEqual([]);
    expectNothing('January 15, 2027');
    expect(sent(FIND)).toEqual([]);
  });

  it('one request for the whole sheet, and none for a month left less than a minute ago', async () => {
    school.lessons = taken(FRIDAY, 1);
    school.slots = [...free(FRIDAY, 1), ...free('2027-02-12', 1)];
    await month();
    expect(sent(FIND).map((c) => c.body)).toEqual([{ startDate: '2027-01-14T00:00:00Z', endDate: '2027-02-06T23:59:59Z', duration: 120 }]);
    press('Next month');
    await table('February 2027');
    await quiet();
    const asked = school.calls.filter((c) => /availability/.test(c.call)).length;
    press('Previous month');
    await table('January 2027');
    await quiet();
    press('Next month');
    await table('February 2027');
    await quiet();
    expect(sent(FIND)).toHaveLength(2);
    expect(school.calls.filter((c) => /availability/.test(c.call))).toHaveLength(asked);
    expect(bar('February 12, 2027')).toEqual(['open', '0%']);
  });

  it('coming back to the page asks again: hours and time off are changed on other pages', async () => {
    school.lessons = taken(FRIDAY, 1);
    school.slots = free(FRIDAY, 2);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const show = async () => {
      sessionStorage.setItem('lessons-view-mode', 'month');
      const { unmount } = render(<QueryClientProvider client={client}><MemoryRouter><LessonsPage /></MemoryRouter></QueryClientProvider>);
      await table();
      await quiet();
      return unmount;
    };
    const leave = await show();
    expect(bar('January 15, 2027')![0]).toBe('open');
    leave();
    school.timeOff = [{ instructorId: 'i-luis', startDate: FRIDAY, endDate: FRIDAY, startTime: null, endTime: null, isApproved: true }];
    await show();
    await waitFor(() => expect(bar('January 15, 2027')![0]).toBe('full'));
    cleanup();
    school.timeOff = [];
    await show();
    await waitFor(() => expect(bar('January 15, 2027')![0]).toBe('open'));
  });

  it('a lesson cancelled in its day: the month is not red any more', async () => {
    const lesson = lessonOn(FRIDAY, 'Nora Hayes', '10:00', '12:00');
    school.lessons = [lesson];
    await month();
    expect(bar('January 15, 2027')![0]).toBe('full');
    fireEvent.click(day('January 15, 2027'));
    fireEvent.click((await screen.findAllByRole('button', { name: /Nora Hayes/ }))[0]);
    fireEvent.click(await screen.findByRole('button', { name: /^Cancel lesson/ }));
    school.slots = [slot('i-dana', FRIDAY, '10:00', '12:00')];
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this lesson?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel lesson' }));
    await waitFor(() => expect(sent(`POST /lessons/${lesson.id}/cancel`)).toHaveLength(1));
    await quiet();
    press('Month');
    await table();
    await waitFor(() => expect(bar('January 15, 2027')).toEqual(['open', '0%']));
  });
});

describe('the bars follow a change, without a new visit', () => {
  /** The open booking form, through to "booked", for a student found by name. */
  const bookIt = async () => {
    const form = await screen.findByRole('dialog', { name: 'Book a lesson' });
    fireEvent.change(within(form).getByRole('searchbox'), { target: { value: 'New' } });
    fireEvent.click(await within(form).findByRole('button', { name: /^New Student/ }));
    fireEvent.click(await within(form).findByRole('button', { name: 'Book the lesson' }));
    await waitFor(() => expect(sent('POST /lessons')).toHaveLength(1));
  };

  it('booking the last open time turns the day red', async () => {
    school.hours = [works('i-luis', 5)];
    school.slots = [slot('i-luis', FRIDAY, '14:45', '16:45')];
    school.lessons = [lessonOn(FRIDAY, 'A B', '08:00', '10:00', { instructorId: 'i-luis' })];
    await month();
    expect(bar('January 15, 2027')).toEqual(['open', '50%']);
    fireEvent.click(day('January 15, 2027'));
    fireEvent.click(await screen.findByRole('button', { name: 'Open time, 2:45 PM to 4:45 PM, Luis Ortega. Book it' }));
    await bookIt();
    school.slots = [];
    await quiet();
    press('Month');
    await table();
    await waitFor(() => expect(bar('January 15, 2027')).toEqual(['full', '']));
    expect(lines('January 15, 2027')).toEqual(['15', '2 lessons', 'Full']);
  });

  it("changing a lesson's car asks again: a car that is free can open a time", async () => {
    school.lessons = [lessonOn(FRIDAY, 'Nora Hayes', '10:15', '12:15')];
    await month();
    fireEvent.click(day('January 15, 2027'));
    fireEvent.click(await screen.findByRole('button', { name: /^Nora Hayes,/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(school.calls.filter((c) => c.call.startsWith('PUT /lessons/'))).toHaveLength(1));
    await quiet();
    const asked = sent(FIND).length;
    press('Month');
    await table();
    await quiet();
    expect(sent(FIND).length).toBe(asked + 1);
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
    expect(screen.getByText('To mark')).toBeInTheDocument();
    expect(day('January 9, 2027')).toHaveAccessibleName('Saturday, January 9, 2027, 2 lessons: 1 completed. 1 to mark. Open this day');
    // No words in the day; how full it is stands in its bar (below).
    await quiet();
    expect(await table()).not.toHaveTextContent('open');
  });

  it('the key: three bars when there is one, and the dot when something is to mark', async () => {
    school.slots = [slot('i-dana', FRIDAY, '08:00', '10:00')];
    school.lessons = [lessonOn('2027-01-09', 'A B', '08:00', '10:00', { instructorId: 'i-luis' })];
    await month();
    expect(key()).toEqual(['Open', 'Nearly full', 'Full', 'To mark']);
    expect([...screen.getByTestId('month-key').querySelectorAll<HTMLElement>('[data-level]')].map((b) => b.dataset.level)).toEqual(['open', 'nearly', 'full']);
    filterBy('i-dana');
    expect(key()).toEqual(['Open', 'Nearly full', 'Full']);
    filterBy('i-luis');
    expect(key()).toEqual(['To mark']);
    press('Previous month');
    await table('December 2026');
    press('Previous month');
    await table('November 2026');
    expect(key()).toEqual([]);
  });

  it('asks for open times in the month, not in the days or the list', async () => {
    school.slots = [slot('i-dana', FRIDAY, '08:00', '10:00')];
    sessionStorage.setItem('lessons-view-mode', 'day');
    renderLessons(<LessonsPage />);
    await screen.findByRole('group', { name: 'Day' });
    await quiet();
    press('List');
    await quiet();
    expect(sent(FIND)).toEqual([]);
    press('Month');
    await table();
    await waitFor(() => expect(bars()).toBe(1));
    expect(sent(FIND)).toHaveLength(1);
    press('Days');
    await screen.findByRole('group', { name: 'Day' });
    press('Next week');
    await quiet();
    expect(sent(FIND)).toHaveLength(1);
  });

  it('no dot, no line about the dot', async () => {
    school.lessons = [lessonOn('2027-01-09', 'A B', '08:00', '10:00', { instructorId: 'i-luis' })];
    await month();
    expect(screen.getByText('To mark')).toBeInTheDocument();
    filterBy('i-dana');
    expect(screen.queryByText('To mark')).not.toBeInTheDocument();
    expect(screen.queryByTestId('to-mark-dot')).not.toBeInTheDocument();
  });

  it('opens a day of the month after, comes back, and still has Today and the filter', async () => {
    await month();
    press('Next month');
    await table('February 2027');
    fireEvent.click(day('March 2, 2027'));
    expect(await screen.findByRole('group', { name: 'Day' })).toBeInTheDocument();
    press('Month');
    expect(await table('February 2027')).toBeInTheDocument();
    press('Today');
    expect(await table('January 2027')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Instructor' })).toBeInTheDocument();
  });
});
