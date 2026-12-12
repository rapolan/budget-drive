import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Header } from './Header';
import { InstructorLayout } from './InstructorLayout';

const logout = vi.fn();
let mockUser: Record<string, unknown> | null = null;

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, logout }),
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }),
}));
// InstructorLayout reads the school's settings (§74: the My Certificates link).
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ settings: { enableCertificates: true } }),
}));

const fullUser = {
  id: 'user-1',
  email: 'sam@example.com',
  fullName: 'Sam Rivera',
  role: 'admin',
};

function renderHeader() {
  return render(
    <MemoryRouter initialEntries={['/students']}>
      <Header />
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockUser = fullUser;
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Header user identity', () => {
  it("shows the signed-in user's real name and email", () => {
    renderHeader();

    expect(screen.getAllByText('Sam Rivera').length).toBeGreaterThan(0);
    expect(screen.getAllByText('sam@example.com').length).toBeGreaterThan(0);
  });

  it('never shows "Admin User", and ignores the old localStorage keys', () => {
    window.localStorage.setItem('user_name', 'Stale Name');
    window.localStorage.setItem('user_email', 'stale@example.com');
    mockUser = { ...fullUser, fullName: null };

    renderHeader();

    expect(screen.queryByText('Admin User')).not.toBeInTheDocument();
    expect(screen.queryByText('Stale Name')).not.toBeInTheDocument();
    expect(screen.queryByText('stale@example.com')).not.toBeInTheDocument();
  });

  it('falls back to the email as the name when the full name is empty (and does not repeat it)', () => {
    mockUser = { ...fullUser, fullName: '   ' };

    renderHeader();

    // Only the name line shows the email: the avatar shows its first letter.
    expect(screen.getAllByText('sam@example.com')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveTextContent('S');
  });

  it('shows the initials in a round avatar button instead of the old dead icon', () => {
    renderHeader();

    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveTextContent('SR');
    expect(screen.queryByRole('button', { name: 'User profile' })).not.toBeInTheDocument();
  });

  it.each([
    ["Siobhán O'Neil", 'SO'],
    ['Madonna', 'M'],
    ['A'.repeat(300), 'A'],
  ])('renders without crashing for the name %s', (fullName, initials) => {
    mockUser = { ...fullUser, fullName };

    renderHeader();

    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveTextContent(initials);
  });

  it('does not crash with no user at all', () => {
    mockUser = null;

    renderHeader();

    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveTextContent('?');
  });
});

describe('Header account menu', () => {
  it('opens on click with "My profile" linking to /profile and "Log out"', async () => {
    const user = userEvent.setup();
    renderHeader();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Account menu' }));

    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'My profile' })).toHaveAttribute('href', '/profile');
    expect(within(menu).getByRole('menuitem', { name: 'Log out' })).toBeInTheDocument();
    // The menu repeats name and email so they are visible at phone width too.
    expect(within(menu).getByText('Sam Rivera')).toBeInTheDocument();
    expect(within(menu).getByText('sam@example.com')).toBeInTheDocument();
  });

  it('"Log out" signs out and closes the menu', async () => {
    const user = userEvent.setup();
    renderHeader();

    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));

    expect(logout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes on Escape, on an outside click, and when My profile is chosen', async () => {
    const user = userEvent.setup();
    renderHeader();
    const avatar = screen.getByRole('button', { name: 'Account menu' });

    await user.click(avatar);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    await user.click(avatar);
    await user.click(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    await user.click(avatar);
    await user.click(screen.getByRole('menuitem', { name: 'My profile' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('reports its open state to assistive tech', async () => {
    const user = userEvent.setup();
    renderHeader();
    const avatar = screen.getByRole('button', { name: 'Account menu' });

    expect(avatar).toHaveAttribute('aria-expanded', 'false');
    await user.click(avatar);
    expect(avatar).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('instructor layout', () => {
  it('shows the same real identity, avatar menu and name banner (no hard-coded fallback)', async () => {
    const user = userEvent.setup();
    mockUser = { id: 'user-9', email: 'pat@example.com', fullName: null, role: 'instructor' };

    render(
      <MemoryRouter initialEntries={['/my/today']}>
        <InstructorLayout>
          <div>page body</div>
        </InstructorLayout>
      </MemoryRouter>
    );

    expect(screen.queryByText('Admin User')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveTextContent('P');
    expect(screen.getByText(/add your name so your team can recognize you/i)).toBeInTheDocument();
    expect(screen.getByText('page body')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByRole('menuitem', { name: 'My profile' })).toHaveAttribute('href', '/profile');
  });
});
