import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { apiClient } from '@/api/client';
import { home, installHome, place, removeHome, renderHome } from '@/test/homePage';
import { StudentSearch } from './StudentSearch';

const PEOPLE = [
  { type: 'guardian', id: 'g1', name: 'Pat Mitchell', email: 'pat@example.com', phone: null, archivedAt: null },
  { type: 'student', id: 's1', name: 'Ava Mitchell', email: 'ava@example.com', phone: '310-555-0101', archivedAt: null },
  { type: 'student', id: 's2', name: 'Avery Mitchell', email: null, phone: null, archivedAt: '2026-01-01' },
];
const urls: string[] = [];
let spy: number;

beforeEach(() => {
  installHome();
  home.people = PEOPLE;
  urls.length = 0;
  spy = apiClient.interceptors.request.use((config) => {
    urls.push(config.url ?? '');
    return config;
  });
  renderHome(<StudentSearch />);
});
afterEach(() => {
  cleanup();
  apiClient.interceptors.request.eject(spy);
  removeHome();
});

const box = () => screen.getByRole('combobox', { name: 'Find a student' });

describe('Find a student', () => {
  it.each([
    ['a name', 'mitch'],
    ['a phone number', '310-555'],
    ['an email address', 'ava@ex'],
  ])('sends %s to the search the app already has, once typing stops', async (_, term) => {
    await userEvent.type(box(), term);
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    expect(urls).toEqual([`/search/people?q=${encodeURIComponent(term)}`]);
  });

  it('offers students only, with what tells them apart', async () => {
    await userEvent.type(box(), 'mitch');
    const [ava, avery] = await screen.findAllByRole('option');
    expect(ava).toHaveTextContent('Ava Mitchell310-555-0101, ava@example.com');
    expect(avery).toHaveTextContent('Avery Mitchell (archived)No phone or email');
    expect(screen.getByRole('status')).toHaveTextContent('2 students found');
  });

  it('a click opens that student the way every other page does', async () => {
    await userEvent.type(box(), 'mitch');
    await userEvent.click((await screen.findAllByRole('option'))[1]);
    expect(place).toEqual({ path: '/students', state: { openStudentId: 's2' } });
  });

  it('works from the keyboard: arrows go round, Enter opens, Escape closes then clears', async () => {
    await userEvent.type(box(), 'mitch');
    const options = await screen.findAllByRole('option');
    const active = () => screen.getAllByRole('option').findIndex((o) => o.id === box().getAttribute('aria-activedescendant'));
    expect(active()).toBe(0);
    await userEvent.keyboard('{ArrowDown}');
    expect(active()).toBe(1);
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}');
    expect(active()).toBe(0);
    await userEvent.keyboard('{ArrowUp}');
    expect(active()).toBe(1);

    await userEvent.keyboard('{Escape}');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(box()).toHaveValue('mitch');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(place.state).toEqual({ openStudentId: 's2' });
    await userEvent.keyboard('{Escape}');
    expect(box()).toHaveValue('');
  });

  it('says when nobody matches, and when the search fails', async () => {
    home.people = [PEOPLE[0]]; // only a guardian
    await userEvent.type(box(), 'pat');
    expect(await screen.findByRole('status')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('No student matches'));
    await userEvent.keyboard('{Enter}');
    expect(place.path).toBe('/');

    home.fail['GET /search/people'] = 500;
    await userEvent.type(box(), 'x');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("The search didn't work"));
  });

  it('asks nothing for one letter, and Enter never opens a result of what was typed before', async () => {
    await userEvent.type(box(), 'm');
    await new Promise((r) => setTimeout(r, 450));
    expect(urls).toEqual([]);
    await userEvent.type(box(), 'itch');
    await screen.findAllByRole('option');
    fireEvent.change(box(), { target: { value: 'someone else' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(place.path).toBe('/');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });
});
