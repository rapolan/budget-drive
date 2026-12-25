import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installSchool, lessonOn, quiet, removeSchool, renderLessons, school, sent } from '@/test/lessonsPage';
import { LessonsPage } from './Lessons';

// List after a booking is saved (docs/ARCHITECTURE.md §105). The form has its
// own tests; here it is one button that says "saved".
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);
vi.mock('@/components/scheduling/SmartBookingForm', () => ({
  SmartBookingForm: ({ onBookingComplete }: { onBookingComplete: () => void }) => <button onClick={onBookingComplete}>Saved</button>,
}));

beforeEach(() => {
  installSchool();
  sessionStorage.setItem('lessons-view-mode', 'list');
});
afterEach(() => {
  cleanup();
  removeSchool();
});

const press = (name: string, where: HTMLElement = document.body) => fireEvent.click(within(where).getByRole('button', { name }));

it('a new booking and a reschedule both refresh the list, with the filters kept', async () => {
  const ava = lessonOn('2027-01-20', 'Ava Mitchell', '08:00', '10:00');
  school.lessons = [ava];
  renderLessons(<LessonsPage />);
  await screen.findByRole('button', { name: 'Ava Mitchell' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'scheduled' } });
  await quiet();

  press('Book a lesson');
  await screen.findByRole('button', { name: 'Saved' });
  school.lessons = [ava, lessonOn('2027-01-21', 'Zoe Adams', '08:00', '10:00')];
  press('Saved');
  expect(await screen.findByRole('button', { name: 'Zoe Adams' })).toBeInTheDocument();

  press('Ava Mitchell');
  press('Reschedule', await screen.findByRole('dialog', { name: 'Lesson details' }));
  await screen.findByRole('button', { name: 'Saved' });
  school.lessons = [{ ...ava, date: '2027-01-25' as unknown as Date }];
  press('Saved');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ava Mitchell' }).closest('tr')).toHaveTextContent('Mon, Jan 25'));
  const searches = sent('GET /lessons/search');
  expect(searches[searches.length - 1].query).toEqual({ status: 'scheduled', page: '1', limit: '50' });
});
