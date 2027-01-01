import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { findCard, finish, installSchool, openStudents, removeSchool, row, school, sent, setWidth } from '@/test/studentsPage';
import { StudentsPage } from './Students';

// The three numbers at the top of Students (docs/ARCHITECTURE.md §132).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

beforeEach(() => {
  installSchool();
  school.rows = [row('Ava Mitchell')];
});
afterEach(() => {
  cleanup();
  removeSchool();
});

const list = () => screen.queryByRole('list', { name: 'Students in numbers' });
const items = () => within(list()!).getAllByRole('listitem');
const seen = () => items().map((li) => li.querySelector('[aria-hidden="true"]')!.textContent);
const heard = () => items().map((li) => li.querySelector('.sr-only')!.textContent);
const shown = (words: string[]) => waitFor(() => expect(seen()).toEqual(words));
const asks = () => sent('GET /students/numbers').length;

it('on a laptop: new, booked and finished, with the difference with last month', async () => {
  openStudents(StudentsPage);
  await shown(['14New this month+5 on last month', '9Lesson booked', '6Finished this month+2 on last month']);
  expect(heard()).toEqual([
    '14 new students this month, 5 more than by this day last month',
    '9 students have a lesson booked',
    '6 students finished this month, 2 more than by this day last month',
  ]);
  // Counted by the server, for the whole school: the page has one student.
  expect(asks()).toBe(1);
});

it('on a phone: shorter words, under the title and above everything else', async () => {
  setWidth(false);
  openStudents(StudentsPage);
  await shown(['New14+5', 'Booked9', 'Finished6+2']);
  expect(heard()[0]).toBe('14 new students this month, 5 more than by this day last month');
  const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(after(screen.getByRole('heading', { level: 1 }), list()!)).toBe(true);
  expect(after(list()!, screen.getByRole('searchbox', { name: 'Search students and guardians' }))).toBe(true);
});

it.each([
  ['less than last month', { newThisMonth: 1, newLastMonth: 4 }, '1New this month−3 on last month', '1 new student this month, 3 fewer than by this day last month'],
  ['the same', { newThisMonth: 4, newLastMonth: 4 }, '4New this month', '4 new students this month, as many as by this day last month'],
  ['nobody', { newThisMonth: 0, newLastMonth: 0 }, '0New this month', '0 new students this month, as many as by this day last month'],
  ['a big school, and numbers sent as text', { newThisMonth: '12345', newLastMonth: '1000' }, '12,345New this month+11,345 on last month', '12,345 new students this month, 11,345 more than by this day last month'],
])('%s', async (_name, numbers, words, sentence) => {
  Object.assign(school.numbers, numbers);
  openStudents(StudentsPage);
  await waitFor(() => expect(seen()[0]).toBe(words));
  expect(heard()[0]).toBe(sentence);
});

it('while loading the cards are there without a number, and the list does not wait', async () => {
  let release = () => {};
  school.holdWhen = (call) => (call === 'GET /students/numbers' ? new Promise<void>((done) => (release = done)) : undefined);
  openStudents(StudentsPage);
  await findCard('Ava Mitchell');
  expect(seen()).toEqual(['New this month', 'Lesson booked', 'Finished this month']);
  await act(async () => release());
  await waitFor(() => expect(seen()[1]).toBe('9Lesson booked'));
});

it.each([['refused', () => (school.fail['GET /students/numbers'] = 500)], ['without the numbers', () => (school.numbers = { newThisMonth: null })]])('an answer %s: dashes, never a 0, and the page works', async (_name, breakIt) => {
  breakIt();
  openStudents(StudentsPage);
  await shown(['–New this month', '–Lesson booked', '–Finished this month']);
  expect(await findCard('Ava Mitchell')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

describe('where they are', () => {
  it('Cards and List, not Side by side, and there nothing is asked', async () => {
    setWidth(1366);
    localStorage.setItem('students_view', 'side');
    openStudents(StudentsPage);
    await screen.findByTestId('side-list');
    expect(list()).toBeNull();
    expect(asks()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    await waitFor(() => expect(seen()[1]).toBe('9Lesson booked'));
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(seen()[1]).toBe('9Lesson booked');
    fireEvent.click(screen.getByRole('button', { name: 'Side by side' }));
    expect(list()).toBeNull();
  });

  it('they stay while somebody is searching or filtering, and count the same', async () => {
    openStudents(StudentsPage);
    await waitFor(() => expect(seen()[1]).toBe('9Lesson booked'));
    fireEvent.click(screen.getByRole('button', { name: /^To book/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search students and guardians' }), { target: { value: 'ava' } });
    await waitFor(() => expect(sent('GET /search/people')).toHaveLength(1));
    expect(seen()[1]).toBe('9Lesson booked');
    expect(asks()).toBe(1);
  });

  it('not on Guardians', async () => {
    openStudents(StudentsPage);
    await waitFor(() => expect(list()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Guardians' }));
    await screen.findByRole('heading', { level: 1, name: 'Guardians' });
    expect(list()).toBeNull();
  });

  it('a viewer, who the server refuses, has none and asks nothing', async () => {
    school.role = 'viewer';
    openStudents(StudentsPage);
    await findCard('Ava Mitchell');
    expect(list()).toBeNull();
    expect(school.refused).toEqual([]);
  });
});

it('after a student is finished the numbers are asked again', async () => {
  school.rows = [row('Ava Mitchell', finish())];
  const [path] = [`POST /enrollments/btw-1/complete`];
  school.after[path] = () => Object.assign(school.numbers, { finishedThisMonth: 7 });
  openStudents(StudentsPage);
  await waitFor(() => expect(seen()[2]).toBe('6Finished this month+2 on last month'));
  fireEvent.click(within(await findCard('Ava Mitchell')).getByRole('button', { name: /^Finish/ }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByTestId('follows');
  const buttons = within(dialog).getAllByRole('button').filter((b) => /complete|finish/i.test(b.textContent ?? ''));
  fireEvent.click(buttons[buttons.length - 1]);
  await waitFor(() => expect(sent(path)).toHaveLength(1));
  await waitFor(() => expect(seen()[2]).toBe('7Finished this month+3 on last month'));
});
