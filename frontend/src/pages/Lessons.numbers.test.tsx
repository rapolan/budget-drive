import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installSchool, lessonOn, quiet, removeSchool, renderLessons, school, sent, THURSDAY } from '@/test/lessonsPage';
import { LessonsPage } from './Lessons';

// The three numbers at the top of Lessons (docs/ARCHITECTURE.md §132).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);

const lessons = () => [
  lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '10:00', { status: 'completed' }),
  lessonOn(THURSDAY, 'Leo Grant', '10:15', '12:15'),
  lessonOn(THURSDAY, 'Max Hill', '08:00', '10:00', { status: 'cancelled' }),
  lessonOn('2027-01-16', 'Zoe Adams', '08:00', '10:00', { instructorId: 'i-luis' }),
  lessonOn('2027-01-04', 'Mia Stone', '08:00', '09:45', { instructorId: 'i-luis', status: 'completed' }),
];
beforeEach(() => {
  installSchool();
  school.lessons = lessons();
});
afterEach(() => {
  cleanup();
  removeSchool();
});

const list = () => screen.queryByRole('list', { name: /^Lessons in numbers/ });
const items = () => within(list()!).getAllByRole('listitem');
const seen = () => items().map((li) => li.querySelector('[aria-hidden="true"]')!.textContent);
const heard = () => items().map((li) => li.querySelector('.sr-only')!.textContent);
const shown = (words: string[]) => waitFor(() => expect(seen()).toEqual(words));
const asked = () => sent('GET /lessons/numbers').map((c) => c.query);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const ALL = ['2Today', '3This week', '2Done this month3.8 hrs'];

it('on a laptop: today, this week, and done this month with the hours', async () => {
  renderLessons(<LessonsPage />);
  await shown(ALL);
  expect(heard()).toEqual(['2 lessons today', '3 lessons this week', '2 lessons done this month, 3.8 hours']);
  expect(asked()).toEqual([{}]);
});

it('on a phone: shorter words, under the title and above the views', async () => {
  installSchool({ width: 390 });
  school.lessons = lessons();
  renderLessons(<LessonsPage />);
  await shown(['Today2', 'This week3', 'Done23.8 hrs']);
  const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(after(screen.getByRole('heading', { level: 1 }), list()!)).toBe(true);
  expect(after(list()!, screen.getByRole('group', { name: 'View' }))).toBe(true);
});

it('one hour is "1 hr", and none is a 0', async () => {
  school.lessons = [lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '09:00', { status: 'completed' })];
  const first = renderLessons(<LessonsPage />);
  await shown(['1Today', '1This week', '1Done this month1 hr']);
  expect(heard()).toEqual(['1 lesson today', '1 lesson this week', '1 lesson done this month, 1 hour']);
  first.unmount();
  school.lessons = [];
  renderLessons(<LessonsPage />);
  await shown(['0Today', '0This week', '0Done this month0 hrs']);
  expect(heard()[0]).toBe('0 lessons today');
});

it('from 100 hours on, a phone has whole ones; the laptop and the sentence have the decimal', async () => {
  const many = () => Array.from({ length: 60 }, (_, i) => lessonOn('2027-01-04', `Test Student${i}`, '08:00', i ? '10:00' : '09:30', { status: 'completed' }));
  school.lessons = many();
  const laptop = renderLessons(<LessonsPage />);
  await shown(['0Today', '0This week', '60Done this month119.5 hrs']);
  laptop.unmount();
  installSchool({ width: 390 });
  school.lessons = many();
  renderLessons(<LessonsPage />);
  await shown(['Today0', 'This week0', 'Done60120 hrs']);
  expect(heard()[2]).toBe('60 lessons done this month, 119.5 hours');
});

it('they are about today, this week and this month, whatever the calendar shows', async () => {
  renderLessons(<LessonsPage />);
  await shown(ALL);
  press('Next week');
  await quiet();
  expect(screen.getByTestId('shown-dates')).toHaveTextContent('Jan 17 to 23');
  expect(seen()).toEqual(ALL);
  press('Day');
  press('Next day');
  await quiet();
  expect(seen()).toEqual(ALL);
  expect(asked().every((q) => Object.keys(q).length === 0)).toBe(true);
});

it('they follow the instructor that is chosen, never the last one under the new name', async () => {
  renderLessons(<LessonsPage />);
  await shown(ALL);
  let release = () => {};
  school.holdWhen = (call, query) => (call === 'GET /lessons/numbers' && query.instructorId ? new Promise<void>((done) => (release = done)) : undefined);
  fireEvent.change(screen.getByRole('combobox', { name: 'Instructor' }), { target: { value: 'i-luis' } });
  expect(seen()).toEqual(['Today', 'This week', 'Done this month']);
  await waitFor(() => expect(asked().slice(-1)[0]).toEqual({ instructorId: 'i-luis' }));
  await act(async () => release());
  await shown(['0Today', '1This week', '1Done this month1.8 hrs']);
  expect(list()).toHaveAccessibleName('Lessons in numbers, Luis Ortega');
  // The same choice in the list.
  press('List');
  expect(seen()[1]).toBe('1This week');
});

it('a saved instructor who is no longer there is never asked for', async () => {
  sessionStorage.setItem('lessons-calendar-instructor-filter', 'i-gone');
  renderLessons(<LessonsPage />);
  await shown(ALL);
  expect(asked()).toEqual([{}]);
});

describe('where they are', () => {
  it.each([['a laptop', 1366, ['Day', 'Week', 'List']], ['a phone', 390, ['Days', 'List']]])('on %s: in every view but Month', async (_name, width, views) => {
    installSchool({ width });
    school.lessons = lessons();
    renderLessons(<LessonsPage />);
    for (const view of views) {
      press(view);
      await waitFor(() => expect(seen()[0]).toMatch(/2/));
      press('Month');
      expect(list()).toBeNull();
    }
  });

  it('a page that opens on Month asks for none', async () => {
    sessionStorage.setItem('lessons-view-mode', 'month');
    renderLessons(<LessonsPage />);
    await screen.findByRole('table', { name: 'January 2027' });
    await quiet();
    expect(asked()).toEqual([]);
  });

  it('a viewer, who the server refuses, has none and asks nothing', async () => {
    school.role = 'viewer';
    renderLessons(<LessonsPage />);
    await screen.findByText('Ava M.');
    expect(list()).toBeNull();
    expect(school.refused).toEqual([]);
  });
});

it('failed: dashes, never a 0, and the calendar works', async () => {
  school.fail['GET /lessons/numbers'] = 500;
  renderLessons(<LessonsPage />);
  await shown(['–Today', '–This week', '–Done this month']);
  expect(await screen.findByText('Ava M.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('after a lesson is marked the numbers are right without a reload', async () => {
  installSchool({ width: 390 });
  school.lessons = lessons();
  renderLessons(<LessonsPage />);
  await shown(['Today2', 'This week3', 'Done23.8 hrs']);
  fireEvent.click(await screen.findByRole('button', { name: /^Mark/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Completed' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Mark completed' }));
  await waitFor(() => expect(school.lessons[1].status).toBe('completed'));
  await shown(['Today2', 'This week3', 'Done35.8 hrs']);
});
