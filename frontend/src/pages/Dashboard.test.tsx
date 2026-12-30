import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { book, home, installHome, lessonAt, place, removeHome, renderHome, type HomeRole } from '@/test/homePage';
import { DashboardPage } from './Dashboard';

// Home (docs/ARCHITECTURE.md §104). Its warnings are in Dashboard.needsYou,
// marking in Dashboard.marking, the clock in Dashboard.hostileClock, and Home
// below 1024px in Dashboard.phone and Dashboard.phoneMarking.
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/homePage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/homePage')).tenantContext);

beforeEach(() => installHome());
afterEach(() => {
  cleanup();
  removeHome();
});
const ready = () => screen.findByRole('heading', { level: 1, name: 'Monday' });
const headings = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

const aDay = () =>
  book(
    lessonAt('Ava Mitchell', '08:00', '10:00', { status: 'completed' }),
    lessonAt('Priya Shah', '10:15', '11:45', { instructorId: 'i2' }),
    lessonAt('Mia Torres', '11:30', '13:30'),
    lessonAt('Jordan Vance', '14:45', '16:45'),
    lessonAt('Cal Out', '15:00', '16:00', { status: 'cancelled' }),
    lessonAt('Nat Gone', '09:00', '10:00', { status: 'no_show', instructorId: 'i2' })
  );

describe('Home on a laptop', () => {
  it('is named after the day, and counts the lessons; cancelled and no-show ones are not lessons done', async () => {
    aDay();
    renderHome(<DashboardPage />);
    await ready();
    expect(await screen.findByText('4 lessons, 1 done, 1 to mark')).toBeInTheDocument();
    expect(headings()).toEqual(['Today', 'To mark', 'Needs you']);
  });

  // The old Home once took "completed" from the clock; it is only ever the status.
  it('a lesson that is over but not marked is never done', async () => {
    book(lessonAt('Ava Mitchell', '08:00', '10:00'));
    renderHome(<DashboardPage />);
    expect(await screen.findByText('1 lesson, 0 done, 1 to mark')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Ava Mitchell, .*, mark this$/ })).toBeInTheDocument();
  });

  it('has no money total and no counting boxes, and does not ask for them', async () => {
    aDay();
    home.payments = [{ id: 'p', status: 'completed', amount: '500.00' }];
    renderHome(<DashboardPage />);
    await ready();
    await screen.findByText('Nothing needs you right now');
    for (const gone of [/Revenue/i, /Active Students/i, /Lessons This Week/i, /Active Instructors/i, /\$/]) {
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
    }
    expect(home.calls.filter((c) => c.startsWith('GET /payments/'))).toEqual([]);
  });

  it.each(['owner', 'admin', 'staff', 'viewer'] as HomeRole[])('%s: the buttons the role can use, one of them solid', async (role) => {
    home.role = role;
    aDay();
    renderHome(<DashboardPage />);
    await ready();
    await screen.findByText(/to mark$/);
    const writes = ['Add a student', 'Take a payment', 'Book a lesson'].map((name) => screen.queryByRole('button', { name }));
    if (role === 'viewer') {
      expect(writes).toEqual([null, null, null]);
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Completed|No-show:|Cancel|Mark|Dismiss|Correct/ })).not.toBeInTheDocument();
      // What a viewer could see before: the lessons left to mark.
      expect(within(screen.getByRole('list', { name: 'Lessons to mark' })).getByText('Priya Shah')).toBeInTheDocument();
      expect(home.refused).toEqual([]);
    } else {
      writes.forEach((button) => expect(button).toBeInTheDocument());
      expect(screen.getByRole('combobox', { name: 'Find a student' })).toBeInTheDocument();
    }
  });

  it('Book a lesson opens the booking form in place', async () => {
    // A school that has just begun: no instructors yet either.
    home.instructors = [];
    renderHome(<DashboardPage />);
    await ready();
    const [top, inTheEmptyDay] = await screen.findAllByRole('button', { name: 'Book a lesson' });
    await userEvent.click(top);
    expect(await screen.findByText('Who is the lesson for?')).toBeInTheDocument();
    expect(place.path).toBe('/');
    cleanup();

    renderHome(<DashboardPage />);
    await ready();
    expect(inTheEmptyDay).toBeDefined();
    await userEvent.click((await screen.findAllByRole('button', { name: 'Book a lesson' }))[1]);
    expect(await screen.findByText('Who is the lesson for?')).toBeInTheDocument();
  });

  it('Add a student and Take a payment open the dialogs they always did', async () => {
    renderHome(<DashboardPage />);
    await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Take a payment' }));
    expect(await screen.findByRole('heading', { name: /payment/i })).toBeInTheDocument();
    cleanup();
    renderHome(<DashboardPage />);
    await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Add a student' }));
    expect(await screen.findByRole('heading', { name: /student/i })).toBeInTheDocument();
  });

  it('a day with none, and no instructors either, says so, with the next day that has some', async () => {
    home.instructors = [];
    book(
      lessonAt('Cal Out', '09:00', '10:00', { date: '2026-08-18', status: 'cancelled' }),
      lessonAt('Mia Torres', '09:00', '10:00', { date: '2026-08-20' }),
      lessonAt('Jo', '11:00', '12:00', { date: '2026-08-20' })
    );
    renderHome(<DashboardPage />);
    expect(await screen.findByText('No lessons today')).toBeInTheDocument();
    expect(screen.getByText('Next: Thu, Aug 20, 2 lessons')).toBeInTheDocument();
  });

  it('a viewer\'s empty day has no Book a lesson', async () => {
    home.role = 'viewer';
    home.instructors = [];
    renderHome(<DashboardPage />);
    expect(await screen.findByText('No lessons today')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book a lesson' })).not.toBeInTheDocument();
  });

  it('lessons that did not load are never called an empty day', async () => {
    home.fail['GET /lessons/date-range'] = 500;
    renderHome(<DashboardPage />);
    expect(await screen.findByText("The lessons didn't load.")).toBeInTheDocument();
    expect(screen.queryByText(/No lessons/)).not.toBeInTheDocument();
  });

  it('a viewer opening a lesson gets what Home already says, and nothing to change', async () => {
    home.role = 'viewer';
    aDay();
    renderHome(<DashboardPage />);
    await userEvent.click(await screen.findByRole('button', { name: /^Priya Shah, .*, to mark$/ }));
    const dialog = screen.getByRole('dialog', { name: 'Lesson' });
    expect(dialog).toHaveTextContent('Priya Shah10:15 AM to 11:45 AMDevon AshbyTo mark');
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Close']);
    expect(home.refused).toEqual([]);
  });
});

describe('Getting Started', () => {
  it('stands above the phone page too', async () => {
    removeHome();
    installHome({ wide: false });
    const counts = vi.spyOn((await import('@/api')).dashboardApi, 'getGettingStartedCounts');
    counts.mockResolvedValue({ success: true, data: { instructorCount: 1, vehicleCount: 0, studentCount: 0, lessonCount: 0 } });
    renderHome(<DashboardPage />);
    const list = await screen.findByTestId(/getting-started/);
    expect(list.compareDocumentPosition(screen.getByRole('button', { name: 'Find a student' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    counts.mockRestore();
  });

  it('stays at the top until it is done, and a viewer never asks for it', async () => {
    const counts = vi.spyOn((await import('@/api')).dashboardApi, 'getGettingStartedCounts');
    counts.mockResolvedValue({ success: true, data: { instructorCount: 1, vehicleCount: 0, studentCount: 0, lessonCount: 0 } });
    renderHome(<DashboardPage />);
    const list = await screen.findByTestId(/getting-started/);
    expect(list.compareDocumentPosition(screen.getByRole('region', { name: 'Today' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
    counts.mockClear();
    home.role = 'viewer';
    renderHome(<DashboardPage />);
    await ready();
    expect(counts).not.toHaveBeenCalled();
    counts.mockRestore();
  });
});
