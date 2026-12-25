import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installSchool, lessonOn, quiet, removeSchool, renderLessons, school, schoolNow, sent, THURSDAY } from '@/test/lessonsPage';
import type { HomeRole } from '@/test/homePage';
import { LessonsPage } from './Lessons';

// List: search every lesson (docs/ARCHITECTURE.md §105).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);

const SEARCH = 'GET /lessons/search';
const REAL_TZ = process.env.TZ;

beforeEach(() => {
  installSchool();
  sessionStorage.setItem('lessons-view-mode', 'list');
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.env.TZ = REAL_TZ;
});

const list = () => screen.findByRole('region', { name: 'Lessons' });
const open = async () => {
  renderLessons(<LessonsPage />);
  await list();
  await quiet();
};
const press = (name: string | RegExp, where: HTMLElement = document.body) => fireEvent.click(within(where).getByRole('button', { name }));
const box = () => screen.getByRole('textbox', { name: 'Search lessons' });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const pick = (label: string, value: string) => fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });
const lastSearch = () => sent(SEARCH)[sent(SEARCH).length - 1]?.query;
const sheet = () => screen.findByRole('dialog', { name: 'Lesson details' });
const rowOf = (name: string) => screen.getByRole('button', { name }).closest('tr')!;
/** Student names, with the group headings between them. */
const lines = () =>
  within(screen.getByRole('table', { name: 'Lessons' })).getAllByRole('row').slice(1).map((r) => (r.querySelector('h2') ?? r.querySelector('td:nth-child(2)'))?.textContent);
const many = (n: number, name = 'Pupil', date = '2027-01-20') => {
  for (let i = 0; i < n; i += 1) school.lessons.push(lessonOn(date, `${name} ${i}`, '08:00', '10:00'));
};

describe('searching', () => {
  it('finds a lesson that is not among the first 50', async () => {
    many(70);
    school.lessons.push(lessonOn('2024-03-05', 'Old Friend', '08:00', '10:00', { status: 'completed' }));
    await open();
    expect(screen.queryByText('Old Friend')).not.toBeInTheDocument();
    type('old fri');
    expect(await screen.findByRole('button', { name: 'Old Friend' })).toBeInTheDocument();
    // Another year says so.
    expect(rowOf('Old Friend')).toHaveTextContent('Tue, Mar 5, 2024, 8:00 AM');
    expect(screen.getByText('1 lesson')).toBeInTheDocument();
  });

  it('asks once after fast typing', async () => {
    many(3);
    await open();
    const before = sent(SEARCH).length;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    for (const text of ['p', 'pu', 'pup', 'pupi', 'pupil', 'pupil 1']) {
      type(text);
      await act(() => vi.advanceTimersByTimeAsync(100));
    }
    expect(sent(SEARCH)).toHaveLength(before);
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(sent(SEARCH).slice(before).map((c) => c.query.q)).toEqual(['pupil 1']);
  });

  it('asks only once more from page 2, for page 1 of the new search', async () => {
    many(70);
    await open();
    press('Next page');
    await screen.findByText('51 to 70 of 70');
    await quiet();
    const before = sent(SEARCH).length;
    type('pupil 6');
    await screen.findByText('16 lessons');
    expect(sent(SEARCH).slice(before).map((c) => c.query)).toEqual([{ q: 'pupil 6', page: '1', limit: '50' }]);
  });

  it('keeps the old rows while it loads, and a slow old answer does not win', async () => {
    school.lessons = [lessonOn('2027-01-20', 'Ava Mitchell', '08:00', '10:00'), lessonOn('2027-01-21', 'Zoe Adams', '08:00', '10:00')];
    await open();
    let answerOld = () => {};
    school.holdWhen = (_call, query) => (query.q === 'ava' ? new Promise((resolve) => (answerOld = resolve)) : undefined);
    type('ava');
    await waitFor(() => expect(lastSearch()?.q).toBe('ava'));
    expect(await list()).toHaveAttribute('aria-busy', 'true');
    expect(lines()).toEqual(['Today and later2', 'Ava Mitchell', 'Zoe Adams']);
    type('zoe');
    await waitFor(() => expect(lines()).toEqual(['Today and later1', 'Zoe Adams']));
    await act(async () => answerOld());
    await quiet();
    expect(lines()).toEqual(['Today and later1', 'Zoe Adams']);
    expect(await list()).not.toHaveAttribute('aria-busy');
  });

  it('typing is kept when the view changes, and keys do nothing in the box', async () => {
    many(2);
    await open();
    type('pupil 1');
    fireEvent.keyDown(box(), { key: '1' });
    fireEvent.keyDown(box(), { key: 'n' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    press('Month');
    press('List');
    expect(box()).toHaveValue('pupil 1');
    await waitFor(() => expect(lines()).toEqual(['Today and later1', 'Pupil 1']));
  });
});

describe('the filters', () => {
  it('open on any date and any status, and offer what was agreed', async () => {
    await open();
    expect(lastSearch()).toEqual({ page: '1', limit: '50' });
    const options = (label: string) => within(screen.getByRole('combobox', { name: label })).getAllByRole('option').map((o) => o.textContent);
    expect(options('Date')).toEqual(['Any date', 'Today', 'This week', 'This month', 'Custom']);
    expect(options('Status')).toEqual(['Any status', 'Scheduled', 'Completed', 'Cancelled', 'No-show']);
    expect(box()).toHaveAttribute('placeholder', 'Student or instructor');
  });

  it.each(['America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'])("days are the school's with the browser in %s", async (zone) => {
    process.env.TZ = zone;
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2031-07-04T05:00:00Z') });
    many(1, 'Pupil', THURSDAY);
    await open();
    for (const [value, from, to] of [['today', '2027-01-14', '2027-01-14'], ['week', '2027-01-10', '2027-01-16'], ['month', '2027-01-01', '2027-01-31']]) {
      pick('Date', value);
      await waitFor(() => expect(lastSearch()).toEqual({ from, to, page: '1', limit: '50' }));
    }
    expect(rowOf('Pupil 0')).toHaveTextContent('Thu, Jan 14, 8:00 AM');
    expect(lines()[0]).toBe('Today and later1');
  });

  it('Custom shows two dates, starting from what was shown, and either can be empty', async () => {
    await open();
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
    pick('Date', 'week');
    pick('Date', 'custom');
    expect(screen.getByLabelText('From')).toHaveValue('2027-01-10');
    expect(screen.getByLabelText('To')).toHaveValue('2027-01-16');
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '' } });
    await waitFor(() => expect(lastSearch()).toEqual({ from: '2027-01-10', page: '1', limit: '50' }));
  });

  it('a date still being typed, or a first day after the last, is not sent', async () => {
    await open();
    pick('Date', 'custom');
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2027-01-10' } });
    await waitFor(() => expect(lastSearch()).toEqual({ to: '2027-01-10', page: '1', limit: '50' }));
    const before = sent(SEARCH).length;
    // What a browser gives after the first digit of the year.
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '0002-01-01' } });
    await new Promise((r) => setTimeout(r, 400));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2027-02-01' } });
    expect(await screen.findByText(/first day is after the last/i)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 400));
    expect(sent(SEARCH)).toHaveLength(before);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2027-01-02' } });
    await waitFor(() => expect(lastSearch()).toEqual({ from: '2027-01-02', to: '2027-01-10', page: '1', limit: '50' }));
    expect(screen.queryByText(/first day is after the last/i)).not.toBeInTheDocument();
  });

  it('a half-typed date is forgotten with Custom, and never holds up the search', async () => {
    many(2);
    await open();
    pick('Date', 'custom');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '0002-01-01' } });
    pick('Date', 'any');
    type('pupil 1');
    await waitFor(() => expect(lines()).toEqual(['Today and later1', 'Pupil 1']));
    expect(lastSearch()).toEqual({ q: 'pupil 1', page: '1', limit: '50' });
  });

  it('the header instructor filter is sent to the server', async () => {
    school.lessons = [lessonOn('2027-01-20', 'Ava Mitchell', '08:00', '10:00'), lessonOn('2027-01-20', 'Zoe Adams', '08:00', '10:00', { instructorId: 'i-luis' })];
    await open();
    pick('Instructor', 'i-luis');
    await waitFor(() => expect(lines()).toEqual(['Today and later1', 'Zoe Adams']));
    expect(lastSearch()).toEqual({ instructorId: 'i-luis', page: '1', limit: '50' });
  });

  it.each([
    ['the date', () => pick('Date', 'month'), { from: '2027-01-01', to: '2027-01-31' }],
    ['the status', () => pick('Status', 'scheduled'), { status: 'scheduled' }],
    ['the instructor', () => pick('Instructor', 'i-dana'), { instructorId: 'i-dana' }],
    ['the search', () => type('pupil'), { q: 'pupil' }],
  ])('a change of %s goes back to page 1', async (_what, change, query) => {
    many(120);
    await open();
    press('Next page');
    await screen.findByText('51 to 100 of 120');
    change();
    await waitFor(() => expect(lastSearch()).toEqual({ ...query, page: '1', limit: '50' }));
    expect(await screen.findByText('1 to 50 of 120')).toBeInTheDocument();
  });

  it('stay when a lesson is opened and closed', async () => {
    many(70);
    await open();
    pick('Status', 'scheduled');
    type('pupil');
    await waitFor(() => expect(lastSearch()).toMatchObject({ q: 'pupil', status: 'scheduled' }));
    press('Next page');
    await screen.findByText('51 to 70 of 70');
    const name = lines()[1]!;
    press(name);
    press('Close panel', await sheet());
    await quiet();
    expect(box()).toHaveValue('pupil');
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('scheduled');
    expect(screen.getByText('51 to 70 of 70')).toBeInTheDocument();
    expect(lines()).toContain(name);
  });
});

describe('the rows', () => {
  it('are in two groups with the counts of the whole search', async () => {
    many(60);
    many(30, 'Former', '2027-01-05');
    await open();
    expect(screen.getAllByRole('columnheader').filter((h) => h.getAttribute('scope') === 'col').map((h) => h.textContent)).toEqual(['When', 'Student', 'Instructor', 'Pickup', 'Status']);
    // Only the first group is on this page.
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Today and later60']);
    press('Next page');
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Today and later60', 'Past30']));
    expect(lines().indexOf('Past30')).toBe(11);
  });

  it('say When, who, where and what state, in words', async () => {
    school.lessons = [
      lessonOn(THURSDAY, 'Zoe Adams', '08:00', '10:00', { instructorId: 'i-luis' }),
      lessonOn(THURSDAY, 'Omar Reed', '12:30', '14:30', { pickupAddress: null }),
      lessonOn(THURSDAY, 'Leo Grant', '14:45', '16:45', { pickupAddress: 'behind the gym' }),
      lessonOn('2027-01-13', 'Kai Reyes', '14:45', '16:45', { status: 'completed' }),
      lessonOn('2027-01-13', 'Joy Lin', '12:30', '14:30', { status: 'no_show' }),
      lessonOn('2027-01-12', 'Finn Cole', '14:45', '16:45', { status: 'cancelled' }),
      lessonOn('2027-01-11', 'Late Mark', '14:45', '16:45'),
    ];
    await open();
    const cells = (name: string) => [...rowOf(name).cells].map((c) => c.textContent);
    expect(cells('Zoe Adams')).toEqual(['Thu, Jan 14, 8:00 AM', 'Zoe Adams', 'Luis Ortega', 'Chula Vista', 'Mark this']);
    expect(cells('Omar Reed').slice(3)).toEqual(['Not set', 'Now']);
    expect(cells('Leo Grant').slice(3)).toEqual(['behind the gym', 'Scheduled']);
    expect(cells('Kai Reyes')[4]).toBe('Completed');
    expect(cells('Joy Lin')[4]).toBe('No-show');
    expect(cells('Finn Cole')[4]).toBe('Cancelled');
    expect(cells('Late Mark')[4]).toBe('Mark this');
    expect(within(rowOf('Zoe Adams')).getByText('Chula Vista')).toHaveAttribute('title', '512 Third Ave, Chula Vista, CA 91910');
    // The name and "Mark this" are all there is to press.
    expect(within(rowOf('Zoe Adams')).getAllByRole('button')).toHaveLength(2);
    expect(within(rowOf('Kai Reyes')).getAllByRole('button')).toHaveLength(1);
  });

  it('the row and the name open the lesson; "Mark this" asks what happened', async () => {
    const lesson = lessonOn(THURSDAY, 'Zoe Adams', '08:00', '10:00');
    school.lessons = [lesson];
    await open();
    fireEvent.click(rowOf('Zoe Adams').cells[0]);
    press('Close panel', await sheet());
    const name = screen.getByRole('button', { name: 'Zoe Adams' });
    name.focus();
    fireEvent.click(name);
    press('Close panel', await sheet());
    await waitFor(() => expect(name).toHaveFocus());

    press(/^Mark this/);
    const ask = await screen.findByRole('dialog', { name: 'What happened?' });
    expect(screen.queryByRole('dialog', { name: 'Lesson details' })).not.toBeInTheDocument();
    press('Completed', ask);
    press('Mark completed', ask);
    await waitFor(() => expect(rowOf('Zoe Adams')).toHaveTextContent('Completed'));
    expect(sent(`POST /lessons/${lesson.id}/complete`).map((c) => c.body)).toEqual([{ allowCorrection: false }]);
  });
});

describe('pages', () => {
  it('are offered only when there is more than one', async () => {
    many(50);
    await open();
    expect(screen.getByText('50 lessons')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /next page|previous page/i })).not.toBeInTheDocument();
  });

  it('turning one moves the focus to the list', async () => {
    many(1284);
    await open();
    expect(screen.getByText('1 to 50 of 1,284')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    press('Next page');
    expect(await screen.findByText('51 to 100 of 1,284')).toBeInTheDocument();
    expect(await list()).toHaveFocus();
    press('Previous page');
    expect(await screen.findByText('1 to 50 of 1,284')).toBeInTheDocument();
  });

  it('one that no longer exists becomes the last one that does', async () => {
    many(51);
    await open();
    pick('Status', 'scheduled');
    await quiet();
    press('Next page');
    await screen.findByText('51 to 51 of 51');
    // The only lesson on this page is no longer a scheduled one.
    press(lines()[1]!);
    press('Cancel lesson', await sheet());
    press('Cancel lesson', await screen.findByRole('dialog', { name: 'Cancel this lesson?' }));
    expect(await screen.findByText('50 lessons')).toBeInTheDocument();
    expect(lines()).toHaveLength(51);
    expect(screen.queryByText('No lessons match')).not.toBeInTheDocument();
  });
});

describe.each(['owner', 'admin', 'staff'] as HomeRole[])('every action the row had, for %s', (role) => {
  beforeEach(() => {
    school.role = role;
  });
  const show = async (more: object = {}) => {
    const lesson = lessonOn('2027-01-20', 'Ava Mitchell', '08:00', '10:00', more);
    school.lessons = [lesson];
    await open();
    press('Ava Mitchell');
    return { lesson, panel: await sheet() };
  };

  it.each([
    ['Complete', 'Mark as completed?', 'Mark completed', 'complete', 'Completed'],
    ['No-show', 'Mark as a no-show?', 'Mark no-show', 'no-show', 'No-show'],
    ['Cancel lesson', 'Cancel this lesson?', 'Cancel lesson', 'cancel', 'Cancelled'],
  ])('%s', async (choice, question, confirm, path, word) => {
    const { lesson, panel } = await show();
    school.fail[`POST /lessons/${lesson.id}/${path}`] = 409;
    press(choice, panel);
    const ask = await screen.findByRole('dialog', { name: question });
    press(confirm, ask);
    expect(await within(ask).findByRole('alert')).toHaveTextContent('Refused 409');
    school.fail = {};
    press(confirm, ask);
    await waitFor(() => expect(rowOf('Ava Mitchell')).toHaveTextContent(word));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('edit', async () => {
    const { lesson, panel } = await show();
    fireEvent.change(within(panel).getByRole('textbox', { name: /note for the instructor/i }), { target: { value: 'New note' } });
    press('Save changes', panel);
    await waitFor(() => expect(sent(`PUT /lessons/${lesson.id}`)).toHaveLength(1));
  });

  it('reschedule', async () => {
    const { panel } = await show();
    press('Reschedule', panel);
    const form = await screen.findByRole('dialog', { name: 'Reschedule a lesson' });
    expect(await within(form).findByText('Ava Mitchell')).toBeInTheDocument();
  });

  it('book again', async () => {
    const { panel } = await show({ status: 'cancelled' });
    press('Book Again', panel);
    expect(await within(await screen.findByRole('dialog', { name: 'Book a lesson' })).findByText('Ava Mitchell')).toBeInTheDocument();
  });

  it.each([
    ['completed', ['No-show', 'Cancel lesson'], 'No-show', 'Mark no-show', 'no-show'],
    ['no_show', ['Completed', 'Cancel lesson'], 'Completed', 'Mark completed', 'complete'],
    ['cancelled', ['Completed', 'No-show'], 'Completed', 'Mark completed', 'complete'],
  ])('correct a %s lesson', async (status, choices, choice, confirm, path) => {
    const { lesson, panel } = await show({ status });
    press('Correct', panel);
    const ask = await screen.findByRole('dialog', { name: 'Correct this lesson' });
    expect(within(ask).getAllByRole('button').map((b) => b.textContent).filter(Boolean)).toEqual(choices);
    press(choice, ask);
    // First the lesson's fees are looked up (§107).
    await waitFor(() => expect(within(ask).getByRole('button', { name: confirm })).toBeEnabled());
    press(confirm, ask);
    await waitFor(() => expect(sent(`POST /lessons/${lesson.id}/${path}`).map((c) => c.body)).toEqual([{ allowCorrection: true }]));
  });
});

describe('a role that can only read', () => {
  beforeEach(() => {
    school.role = 'viewer';
  });

  it.each([1366, 390])('sees nothing that writes at %ipx, and is refused nothing', async (width) => {
    installSchool({ width });
    school.role = 'viewer';
    school.lessons = [lessonOn(THURSDAY, 'Zoe Adams', '08:00', '10:00'), lessonOn('2027-01-12', 'Finn Cole', '08:00', '10:00', { status: 'cancelled' })];
    await open();
    expect(screen.getByText('To mark')).toBeInTheDocument();
    const writes = screen.queryAllByRole('button').filter((b) => /^(mark|book|cancel|correct|reschedule|edit)/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''));
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Zoe Adams/ }));
    const seen = await screen.findByRole('dialog', { name: 'Lesson' });
    expect(within(seen).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
    expect(school.refused).toEqual([]);
  });

  it('is not offered a booking when there are no lessons', async () => {
    await open();
    expect(screen.getByText('No lessons yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /book/i })).not.toBeInTheDocument();
  });
});

describe('nothing to show', () => {
  it('no lessons at all: says so and offers a booking', async () => {
    await open();
    expect(screen.getByText('No lessons yet')).toBeInTheDocument();
    expect(screen.queryByText('No lessons match')).not.toBeInTheDocument();
    press('Book a lesson', await list());
    expect(await screen.findByRole('dialog', { name: 'Book a lesson' })).toBeInTheDocument();
  });

  it('nothing found: one button clears the search and every filter', async () => {
    many(3);
    await open();
    type('nobody');
    pick('Status', 'completed');
    pick('Date', 'today');
    pick('Instructor', 'i-luis');
    expect(await screen.findByText('No lessons match')).toBeInTheDocument();
    await quiet();
    press('Clear search and filters');
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(lastSearch()).toEqual({ page: '1', limit: '50' });
    expect(box()).toHaveValue('');
    expect(['Date', 'Status', 'Instructor'].map((l) => (screen.getByRole('combobox', { name: l }) as HTMLSelectElement).value)).toEqual(['any', 'any', 'all']);
  });

  it('a failed load says so, never "no lessons", and can be tried again', async () => {
    many(3);
    school.fail[SEARCH] = 500;
    renderLessons(<LessonsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent("didn't load");
    expect(screen.queryByText(/no lessons/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^\d+ lessons?$/)).not.toBeInTheDocument();
    school.fail = {};
    press('Try again');
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a search that fails does not leave the old rows as its answer', async () => {
    many(3);
    await open();
    school.fail[SEARCH] = 500;
    type('nobody');
    expect(await screen.findByRole('alert')).toHaveTextContent("didn't load");
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('with List left open', () => {
  it("the school's midnight asks again, and yesterday becomes past", async () => {
    school.tenantNow = schoolNow(THURSDAY, '23:59');
    school.lessons = [lessonOn(THURSDAY, 'Zoe Adams', '08:00', '10:00'), lessonOn('2027-01-15', 'Ava Mitchell', '08:00', '10:00')];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    expect(lines()).toEqual(['Today and later2', 'Zoe Adams', 'Ava Mitchell']);
    school.tenantNow.today = '2027-01-15';
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    await waitFor(() => expect(lines()).toEqual(['Today and later1', 'Ava Mitchell', 'Past1', 'Zoe Adams']));
  });
});

describe('who booked and who changed it', () => {
  const MADE = { createdBy: 'u1', createdByName: 'Sam Owner', createdAt: '2027-01-03T00:30:00Z', updatedAt: '2027-01-03T00:30:00Z' };
  const line = async (more: object) => {
    school.lessons = [lessonOn('2027-01-20', 'Ava Mitchell', '08:00', '10:00', { ...MADE, ...more })];
    await open();
    expect(screen.queryByText(/Sam Owner/)).not.toBeInTheDocument();
    press('Ava Mitchell');
    return sheet();
  };

  it("is a line in the panel, in the school's time", async () => {
    const panel = await line({ updatedBy: 'u2', updatedByName: 'Tia Staff', updatedAt: '2027-01-05T20:00:00Z' });
    expect(within(panel).getByText('Booked by Sam Owner, Jan 2, 2027, 4:30 PM')).toBeInTheDocument();
    expect(within(panel).getByText('Last changed by Tia Staff, Jan 5, 2027, 12:00 PM')).toBeInTheDocument();
  });

  it('says nothing of a change when there was none', async () => {
    expect(await line({})).not.toHaveTextContent('Last changed');
  });

  it('does not name the last editor for a marking someone else did', async () => {
    const when = '2027-01-06T20:00:00Z';
    const panel = await line({ updatedBy: 'u2', updatedByName: 'Tia Staff', updatedAt: when, reviewedAt: when, reviewedBy: 'u3', status: 'completed' });
    expect(within(panel).getByText('Last changed Jan 6, 2027, 12:00 PM')).toBeInTheDocument();
    expect(panel).not.toHaveTextContent('Tia Staff');
  });
});

describe('on a phone', () => {
  beforeEach(() => {
    installSchool({ width: 390 });
  });

  it('is a list with name, time, instructor, and a status or Mark', async () => {
    school.lessons = [
      lessonOn(THURSDAY, 'Zoe Adams', '08:00', '10:00', { instructorId: 'i-luis' }),
      lessonOn('2027-01-13', 'Kai Reyes', '14:45', '16:45', { status: 'completed' }),
    ];
    await open();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const rows = within(await list()).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^Zoe Adams.*Thu, Jan 14, 8:00 AM.*Luis Ortega.*Mark$/),
      expect.stringMatching(/^Kai Reyes.*Wed, Jan 13, 2:45 PM.*Dana Kim.*Completed$/),
    ]);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Today and later1', 'Past1']);
    press('Mark Zoe Adams');
    expect(await screen.findByRole('dialog', { name: 'What happened?' })).toBeInTheDocument();
  });

  it('has its pages too', async () => {
    many(70);
    await open();
    press('Next page');
    expect(await screen.findByText('51 to 70 of 70')).toBeInTheDocument();
  });
});
