import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { feeOf } from '@/test/lessonsPage';
import { book, home, installHome, lessonAt, removeHome, renderHome, type HomeRole } from '@/test/homePage';
import { DashboardPage } from './Dashboard';

// Correcting a no-show from Home (docs/ARCHITECTURE.md §107); every case is in Lessons.corrections.test.tsx.
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/homePage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/homePage')).tenantContext);

beforeEach(() => installHome());
afterEach(() => {
  cleanup();
  removeHome();
});

it.each([
  ['owner', { allowCorrection: true, waiveFee: true }],
  ['admin', { allowCorrection: true, waiveFee: true }],
  ['staff', { allowCorrection: true }],
] as [HomeRole, object][])('%s corrects a no-show from Home', async (role, body) => {
  home.role = role;
  const lesson = lessonAt('Ava Mitchell', '08:00', '10:00', { id: 'x', status: 'no_show' });
  book(lesson);
  home.fees = [feeOf(lesson, 'outstanding')];
  renderHome(<DashboardPage />);
  await userEvent.click(await screen.findByRole('button', { name: /^Ava Mitchell, .*, no-show$/ }));
  await userEvent.click(await screen.findByRole('button', { name: 'Correct' }));
  const dialog = screen.getByRole('dialog', { name: 'Correct this lesson' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Completed' }));
  if (role === 'staff') expect(await within(dialog).findByText('The $50 no-show fee stays unpaid. An owner or admin can waive it.')).toBeInTheDocument();
  else expect(await within(dialog).findByRole('checkbox', { name: 'Also waive the unpaid $50 no-show fee' })).toBeChecked();
  const students = home.calls.filter((c) => c === 'GET /students').length;
  await userEvent.click(within(dialog).getByRole('button', { name: 'Mark completed' }));
  await waitFor(() => expect(home.bodies).toEqual([body]));
  // The balances on Home come with the students.
  await waitFor(() => expect(home.calls.filter((c) => c === 'GET /students').length).toBeGreaterThan(students));
});
