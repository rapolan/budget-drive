import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation, useParams } from 'react-router-dom';
import { AppRoutes } from './App';

// The real route table (App.tsx AppRoutes): ProtectedRoute's bounce to
// /login carrying location.state.from, the post-login return through
// LoginPage + safeReturnPath, role gates, :id params on the bare print pages,
// and the catch-all. Written before the react-router 6 -> 7 upgrade
// (chore/react-router-7, docs/TESTING.md section 2.118) and run on both.
// Only auth, tenant settings, the layout shell and three page bodies are
// stubbed; the router, routes and LoginPage are real.

const auth = vi.hoisted(() => ({
  isAuthenticated: false,
  role: 'admin' as string,
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    login: vi.fn(),
    isAuthenticated: auth.isAuthenticated,
    isLoading: false,
    error: null,
    user: auth.isAuthenticated ? { role: auth.role } : null,
  }),
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    settings: { onboardingCompletedAt: '2026-12-16T00:00:00Z', enableDriverEducation: true },
    loading: false,
  }),
}));

vi.mock('@/components/layout/AppLayout', () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="app-layout">{children}</div>,
}));
vi.mock('@/components/layout/InstructorLayout', () => ({
  InstructorLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="instructor-layout">{children}</div>,
}));
vi.mock('@/pages/instructor/MyToday', () => ({ InstructorMyTodayPage: () => <div data-testid="page">my today</div> }));
vi.mock('@/pages/instructor/MyProfile', () => ({ InstructorMyProfilePage: () => <div data-testid="page">my own profile</div> }));
vi.mock('@/pages/Profile', () => ({ ProfilePage: () => <div data-testid="page">profile</div> }));
vi.mock('@/pages/Dashboard', () => ({ DashboardPage: () => <div data-testid="page">dashboard</div> }));
vi.mock('@/pages/Settings', () => ({ SettingsPage: () => <div data-testid="page">settings</div> }));
vi.mock('@/pages/Student', () => ({
  StudentPage: () => {
    const { id } = useParams();
    return <div data-testid="page">{`student ${id}`}</div>;
  },
}));
vi.mock('@/pages/PaymentReceiptPrint', () => ({
  PaymentReceiptPrintPage: () => {
    const { id } = useParams();
    return <div data-testid="page">{`receipt ${id}`}</div>;
  },
}));

const LocationProbe = () => {
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string; search: string } } | null)?.from;
  return (
    <div data-testid="location">
      {location.pathname}
      {location.search}
      {location.hash}
      {from ? ` from=${from.pathname}${from.search}` : ''}
    </div>
  );
};

function renderAt(entry: string | { pathname: string; state?: unknown }) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AppRoutes />
      <LocationProbe />
    </MemoryRouter>
  );
}

async function settledLocation(expected: string) {
  // findBy* retries until the redirects have run.
  await screen.findByText(expected, { selector: '[data-testid="location"]' });
  return screen.getByTestId('location').textContent;
}

beforeEach(() => {
  auth.isAuthenticated = false;
  auth.role = 'admin';
});
afterEach(cleanup);

describe('App routes: signed out', () => {
  it('a deep link to /settings bounces to /login and remembers /settings', async () => {
    renderAt('/settings');
    expect(await settledLocation('/login from=/settings')).toBe('/login from=/settings');
  });

  it('a deep link to a receipt bounces to /login and remembers the path and query', async () => {
    renderAt('/payments/p-1/receipt?print=1');
    expect(await settledLocation('/login from=/payments/p-1/receipt?print=1')).toBeTruthy();
  });

  it('an unknown URL goes through the catch-all to "/" and then to /login', async () => {
    renderAt('/no-such-page');
    expect(await settledLocation('/login from=/')).toBeTruthy();
  });
});

describe('App routes: signed in', () => {
  beforeEach(() => {
    auth.isAuthenticated = true;
  });

  it('after sign-in, /login returns to the remembered /settings', async () => {
    renderAt({ pathname: '/login', state: { from: { pathname: '/settings', search: '' } } });
    expect(await settledLocation('/settings')).toBe('/settings');
    expect(screen.getByTestId('page').textContent).toBe('settings');
  });

  it('a deep link to /payments/:id/receipt renders the receipt with its id, without the app shell', async () => {
    renderAt('/payments/p-1/receipt');
    expect((await screen.findByTestId('page')).textContent).toBe('receipt p-1');
    expect(screen.queryByTestId('app-layout')).toBeNull();
  });

  it('an unknown URL lands on the dashboard at "/"', async () => {
    renderAt('/no-such-page');
    expect(await settledLocation('/')).toBe('/');
    expect(screen.getByTestId('page').textContent).toBe('dashboard');
  });

  it('staff opening admin-only /settings is sent to "/"', async () => {
    auth.role = 'staff';
    renderAt('/settings');
    expect(await settledLocation('/')).toBe('/');
    expect(screen.getByTestId('page').textContent).toBe('dashboard');
  });

  // §111: the same roles and frame as /students.
  it.each(['owner', 'admin', 'staff'])('%s opens a student at their own address, in the app shell', async (role) => {
    auth.role = role;
    renderAt('/students/s-1');
    expect((await screen.findByTestId('page')).textContent).toBe('student s-1');
    expect(screen.getByTestId('app-layout')).toBeInTheDocument();
  });

  it.each([['viewer', '/'], ['instructor', '/my/today']])('%s is sent away from a student, as from /students', async (role, to) => {
    auth.role = role;
    renderAt('/students/s-1');
    expect(await settledLocation(to)).toBe(to);
    expect(screen.getByTestId('page').textContent).not.toContain('student');
  });

  it('an instructor at "/" is sent to their own landing page', async () => {
    auth.role = 'instructor';
    renderAt('/no-such-page');
    expect(await settledLocation('/my/today')).toBe('/my/today');
    expect(screen.getByTestId('page').textContent).toBe('my today');
  });

  // docs/ARCHITECTURE.md section 28: one profile for an instructor.
  it.each(['', '#my-look', '?googleCalendar=denied', '?googleCalendar=error#my-look'])('an instructor at "/profile%s" is sent to their own, with the rest of the address', async (rest) => {
    auth.role = 'instructor';
    renderAt(`/profile${rest}`);
    expect(await settledLocation(`/my/profile${rest}`)).toBe(`/my/profile${rest}`);
    expect(screen.getByTestId('page').textContent).toBe('my own profile');
  });

  it.each(['owner', 'admin', 'staff', 'viewer'])('/profile stays as it is for the %s, and /my/profile isn\'t theirs', async (role) => {
    auth.role = role;
    renderAt('/profile#my-look');
    expect(await settledLocation('/profile#my-look')).toBeTruthy();
    expect(screen.getByTestId('page').textContent).toBe('profile');
    cleanup();
    renderAt('/my/profile');
    expect(await settledLocation('/')).toBe('/');
  });
});
