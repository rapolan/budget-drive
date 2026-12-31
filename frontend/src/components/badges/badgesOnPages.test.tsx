// Where the card "Badges" stands (docs/ARCHITECTURE.md §122): the office's student page and the instructor's.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StudentPage } from '@/pages/Student';
import { InstructorMyStudentsPage } from '@/pages/instructor/MyStudents';
import { btw, classroom, installSchool, minor, removeSchool, row, school, setWidth } from '@/test/studentsPage';

const who = { id: 'u', role: 'owner', instructorId: 'i-dana', fullName: 'Dana Kim' };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: who }) }));
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const BADGES = [
  { badge: 'mile_one', earned: true, earnedOn: '2026-12-09', toGo: null },
  { badge: 'cali_cruiser', earned: false, earnedOn: null, toGo: 1 },
  { badge: 'golden_ticket', earned: false, earnedOn: null, toGo: 'later' },
];
const ASKS = 'GET /students/s-ava/badges';
const mia = {
  id: 's-ava', fullName: 'Ava Mitchell', firstName: 'Ava', lastName: 'Mitchell', phone: '5556071111', pickupAddress: null, permitStatus: 'none', permitExpiration: null, isMinor: true,
  primaryGuardian: null, progress: btw(1, 3).progress, lastLessonNote: null, activeEnrollment: { id: 'btw-1', programType: 'driver_training', status: 'active' }, enrollments: [],
};

beforeEach(() => {
  installSchool();
  school.rows = [row('Ava Mitchell', { id: 's-ava', ...minor, ...btw(1, 3) })];
  school.answers[ASKS] = BADGES;
  school.answers['GET /students/instructor/i-dana'] = [mia];
});
afterEach(() => {
  cleanup();
  removeSchool();
});

function show(role: string, path = '/students/s-ava') {
  school.role = role as typeof school.role;
  who.role = role;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/students/:id" element={<StudentPage />} />
          <Route path="/my/students/:id?" element={<InstructorMyStudentsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const card = () => screen.findByRole('region', { name: 'Badges' });
const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

it.each(['owner', 'admin', 'staff', 'viewer'])('%s on a laptop: first in the right column, above Contact and address', async (role) => {
  show(role);
  const badges = await card();
  expect(badges).toHaveClass('page-card');
  await waitFor(() => expect(within(badges).getAllByRole('listitem')).toHaveLength(3));
  const contact = screen.getByRole('region', { name: 'Contact and address' });
  expect(badges.parentElement!.firstElementChild).toBe(badges);
  expect(contact.parentElement).toBe(badges.parentElement);
  expect(screen.getAllByRole('region', { name: 'Badges' })).toHaveLength(1);
});

it('on a phone: after the answers and before Lessons', async () => {
  setWidth(false);
  show('owner');
  const badges = await card();
  expect(follows(screen.getByText('Next lesson'), badges)).toBe(true);
  expect(follows(badges, screen.getByRole('button', { name: /^Lessons/ }))).toBe(true);
});

it.each([false, true])('the instructor, under the progress; laptop: %s', async (laptop) => {
  setWidth(laptop);
  show('instructor', '/my/students/s-ava');
  const badges = await card();
  await waitFor(() => expect(within(badges).getAllByRole('listitem')).toHaveLength(3));
  expect(badges.previousElementSibling).toHaveTextContent('1 lesson done, 2 to go');
  expect(badges.nextElementSibling!.tagName).toBe('DL');
});

it('they can\'t load, or there are none: the page is as it was, without the card', async () => {
  school.fail[ASKS] = 500;
  show('owner');
  await screen.findByRole('region', { name: 'Contact and address' });
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Badges' })).toBeNull());
  expect(screen.queryByRole('alert')).toBeNull();
  cleanup();
  school.fail = {};
  // Driver education only: not even asked for.
  school.rows = [row('Ava Mitchell', { id: 's-ava', ...minor, ...classroom(1) })];
  school.calls = [];
  show('owner');
  await screen.findByRole('region', { name: 'Contact and address' });
  expect(screen.queryByRole('region', { name: 'Badges' })).toBeNull();
  expect(school.calls.filter((c) => c.call === ASKS)).toEqual([]);
});
