// A swipe in the middle of the screen never goes back a page (docs/ARCHITECTURE.md §114).
// The real pages in the real frame, over a fake server.
import type React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/components/layout/AppLayout';
import { FollowHistory } from '@/test/FollowHistory';
import { installSchool, removeSchool, row, school, setWidth } from '@/test/studentsPage';
import { InstructorsPage } from './Instructors';
import { LessonsPage } from './Lessons';
import NotificationHistory from './NotificationHistory';
import { PaymentsPage } from './Payments';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';
import TreasuryPage from './Treasury';
import { VehiclesPage } from './Vehicles';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => undefined }) }));

interface Case {
  path: string;
  Page: React.ComponentType;
  /** Its pills, tabs or buttons that filter; Vehicles and Treasury have none. */
  filters?: () => HTMLElement;
  /** The tables of Students and Lessons are for 1024px and up: a tablet on its side. */
  tableFrom1024?: boolean;
  /** False: its lists are no tables. */
  table?: boolean;
  /** Has "Back" of its own on a phone; the others have the menu only. */
  backButton: boolean;
}
const PAGES: Record<string, Case> = {
  Students: { path: '/students', Page: StudentsPage, filters: () => screen.getByRole('group', { name: 'Show' }), tableFrom1024: true, backButton: false },
  Lessons: { path: '/lessons', Page: LessonsPage, filters: () => screen.getByRole('combobox'), tableFrom1024: true, backButton: false },
  Payments: { path: '/payments', Page: PaymentsPage, filters: () => screen.getByRole('button', { name: 'How they paid' }), table: false, backButton: false },
  Instructors: { path: '/instructors', Page: InstructorsPage, filters: () => screen.getByRole('button', { name: /^On Leave/ }), backButton: true },
  Vehicles: { path: '/vehicles', Page: VehiclesPage, backButton: true },
  Treasury: { path: '/treasury', Page: TreasuryPage, backButton: true },
  NotificationHistory: { path: '/notification-history', Page: NotificationHistory, filters: () => screen.getByRole('group', { name: 'Status' }), backButton: true },
};
const NAMES = Object.keys(PAGES);

/** 160px to the right in well under 300ms, from the middle of a phone. */
function swipeRight(on: Element) {
  const at = (clientX: number) => ({ identifier: 1, target: on, clientX, clientY: 300 });
  act(() => {
    fireEvent.touchStart(on, { touches: [at(120)], changedTouches: [at(120)] });
    fireEvent.touchMove(on, { touches: [at(200)], changedTouches: [at(200)] });
    fireEvent.touchEnd(on, { touches: [], changedTouches: [at(280)] });
  });
}

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const where = () => screen.getByTestId('where').textContent;

const routes = (
  <>
    <FollowHistory />
    <Where />
    <Routes>
      {Object.values(PAGES).map(({ path, Page }) => <Route key={path} path={path} element={<AppLayout><Page /></AppLayout>} />)}
      <Route path="/students/:id" element={<AppLayout><StudentPage /></AppLayout>} />
      <Route path="*" element={<p>Before</p>} />
    </Routes>
  </>
);
const withData = (children: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);

const loaded = async () => {
  await screen.findByRole('heading', { level: 1 });
  await waitFor(() => expect(document.querySelector('main .animate-pulse, main .animate-spin, main [aria-busy="true"]')).toBeNull());
};
async function open(name: string, wide = false) {
  setWidth(wide);
  render(withData(<MemoryRouter initialEntries={['/before', PAGES[name].path]} initialIndex={1}>{routes}</MemoryRouter>));
  await loaded();
  expect(where()).toBe(PAGES[name].path);
}

beforeEach(() => {
  installSchool();
  school.rows = [row('Ada Adult', { paymentSummary: { totalPaid: 50, outstandingBalance: 50, paymentStatus: 'partial', creditBalance: 0 } })];
  Object.assign(school.answers, {
    'GET /payments/period-summary': { start: '2026-12-01', end: '2026-12-31', collected: { amount: 0, count: 0 }, refunded: { amount: 0, count: 0 }, net: 0, outstanding: 0, paidNotYetScheduled: 0, collectedByMethod: [] },
    'GET /payments/lines': [],
    'GET /payments/students': [],
    'GET /vehicles': [{ id: 'v-1', make: 'Toyota', model: 'Corolla', year: 2022, licensePlate: 'TEST123', status: 'active', ownershipType: 'school_owned' }],
    'GET /treasury/transactions': [],
    'GET /treasury/statistics': { balance: null, statistics: null },
    'GET /notifications/history': [{ id: 'n-1', status: 'sent', notificationType: 'reminder_24h', recipientType: 'student', studentName: 'Ada Adult', instructorName: 'Dana Kim', recipientEmail: 'ada@example.com', attemptCount: 1 }],
  });
  const pagination = { page: 1, limit: 50, total: 0, totalPages: 0 };
  Object.assign(school.beside, { 'GET /payments/lines': { pagination }, 'GET /payments/students': { pagination, counts: { all: 0, owes: 0, ahead: 0 } } });
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe.each(NAMES)('%s: a fast swipe to the right goes nowhere', (name) => {
  const { path, filters, table = true, tableFrom1024, backButton } = PAGES[name];

  it('in the middle of the page', async () => {
    await open(name);
    swipeRight(screen.getByRole('heading', { level: 1 }));
    expect(where()).toBe(path);
    swipeRight(document.querySelector('main')!);
    expect(where()).toBe(path);
  });

  if (filters) it('on what filters it', async () => {
    await open(name);
    swipeRight(filters());
    expect(where()).toBe(path);
  });

  if (table) it('on its table', async () => {
    if (name === 'Students') localStorage.setItem('students_view', 'list');
    await open(name, tableFrom1024);
    swipeRight((await screen.findAllByRole('table'))[0].querySelector('th, td')!);
    expect(where()).toBe(path);
  });

  it('with a dialog open over it: still open, and what was typed still there', async () => {
    await open(name);
    fireEvent.click(screen.getByRole('button', { name: 'Book' }));
    const box = await screen.findByPlaceholderText('Find a student');
    fireEvent.change(box, { target: { value: 'Half a name' } });
    swipeRight(screen.getByRole('heading', { name: 'Book a lesson' }));
    expect(where()).toBe(path);
    expect(screen.getByRole('heading', { name: 'Book a lesson' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Find a student')).toHaveValue('Half a name');
  });

  it('on a phone there is still a visible way on: the menu, and Back where the page has one', async () => {
    await open(name);
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link').length).toBeGreaterThan(1);
    expect(screen.queryAllByRole('button', { name: 'Back' })).toHaveLength(backButton ? 1 : 0);
    if (!backButton) return;
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(where()).toBe('/before');
  });
});

describe('forms of the pages themselves keep what was typed', () => {
  it.each([
    ['Vehicles', 'Add vehicle', 'Add vehicle', 'make'],
    ['Instructors', 'Add instructor', 'Add instructor', 'instructor_firstname_input'],
  ])('%s', async (name, button, title, field) => {
    await open(name);
    fireEvent.click(screen.getByRole('button', { name: button }));
    const box = () => document.querySelector<HTMLInputElement>(`[name="${field}"]`)!;
    fireEvent.change(box(), { target: { value: 'Typed so far' } });
    swipeRight(screen.getByRole('heading', { level: 2, name: title }));
    expect(where()).toBe(PAGES[name].path);
    expect(box()).toHaveValue('Typed so far');
  });
});

describe("the browser's own Back, which the phone's edge swipe uses too", () => {
  /** Until the browser has gone back, which it does a moment later. */
  const goingBack = (by: () => void) => act(async () => {
    const done = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    by();
    await done;
  });
  const back = () => goingBack(() => window.history.back());
  const openPanel = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Edit notes' }));
    return screen.findByRole('dialog', { name: 'Edit notes' });
  };

  const notes = () => screen.getByRole('textbox', { name: 'Notes' });

  it('closes an open panel first, asks about unsaved changes, and then leaves the page', async () => {
    setWidth(true); // Student.edit.test.tsx has the phone's.
    window.history.pushState(null, '', '/before');
    window.history.pushState(null, '', '/students');
    render(withData(<BrowserRouter>{routes}</BrowserRouter>));
    await loaded();
    fireEvent.click(await screen.findByRole('button', { name: 'Ada Adult' }));
    await screen.findByRole('heading', { level: 1, name: 'Ada Adult' });
    await loaded();
    const student = where();
    expect(student).toBe('/students/s-ada-adult');

    await openPanel();
    await back();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(where()).toBe(student);

    const panel = await openPanel();
    fireEvent.change(notes(), { target: { value: 'Half a note' } });
    swipeRight(within(panel).getByRole('heading', { name: 'Notes' }));
    expect(screen.queryByText('Leave without saving?')).toBeNull();
    await back();
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
    expect(notes()).toHaveValue('Half a note');
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    // The question's place goes, and then the panel's.
    await waitFor(() => expect((window.history.state as { usr: unknown }).usr).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(where()).toBe(student);

    await back();
    expect(where()).toBe('/students');
    await back();
    expect(where()).toBe('/before');
  });
});
