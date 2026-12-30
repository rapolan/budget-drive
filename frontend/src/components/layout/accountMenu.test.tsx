import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppLayout } from './AppLayout';
import { InstructorLayout } from './InstructorLayout';

// Who is signed in, on the avatar and in its menu (moved here from the old
// Header.test.tsx): once for the rail, once for the phone and tablet sheet.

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
  useTenant: () => ({ settings: { enableCertificates: true }, tenant: null, tenantType: 'school' }),
}));
vi.mock('@/api', () => ({ approvalsApi: { summary: async () => ({ waiting: 0, myPending: 0 }) } }));

const fullUser = {
  id: 'user-1',
  email: 'sam@example.com',
  fullName: 'Sam Rivera',
  role: 'admin',
};

let wide = true;
const realMatchMedia = window.matchMedia;

function renderFrame(Layout: typeof AppLayout = AppLayout, path = '/students') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Layout><div>page body</div></Layout>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  mockUser = fullUser;
  window.matchMedia = ((media: string) => ({
    matches: wide && media.includes('1024px'),
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.matchMedia = realMatchMedia;
});

const avatar = () => screen.getByRole('button', { name: 'Account menu' });

describe.each([['rail', true], ['phone and tablet', false]] as const)('%s', (_place, isWide) => {
  beforeEach(() => {
    wide = isWide;
  });
  const panel = () => screen.queryByRole(isWide ? 'menu' : 'dialog');
  // On the rail the items are menu items, in the sheet plain links and buttons.
  const item = (name: string, role: 'link' | 'button') =>
    within(panel()!).getByRole(isWide ? 'menuitem' : role, { name });

  describe('user identity', () => {
    it("shows the signed-in user's real name and email", async () => {
      renderFrame();
      expect(avatar()).toHaveAttribute('title', 'Sam Rivera');
      await userEvent.click(avatar());

      expect(screen.getByText('Sam Rivera')).toBeInTheDocument();
      expect(screen.getByText('sam@example.com')).toBeInTheDocument();
    });

    it('never shows "Admin User", and ignores the old localStorage keys', async () => {
      window.localStorage.setItem('user_name', 'Stale Name');
      window.localStorage.setItem('user_email', 'stale@example.com');
      mockUser = { ...fullUser, fullName: null };

      renderFrame();
      await userEvent.click(avatar());

      expect(screen.queryByText('Admin User')).not.toBeInTheDocument();
      expect(screen.queryByText('Stale Name')).not.toBeInTheDocument();
      expect(screen.queryByText('stale@example.com')).not.toBeInTheDocument();
    });

    it('falls back to the email as the name when the full name is empty (and does not repeat it)', async () => {
      mockUser = { ...fullUser, fullName: '   ' };

      renderFrame();
      await userEvent.click(avatar());

      // Only the name line shows the email: the avatar shows its first letter.
      expect(screen.getAllByText('sam@example.com')).toHaveLength(1);
      expect(avatar()).toHaveTextContent('S');
    });

    it('shows the initials in a round avatar button instead of the old dead icon', () => {
      renderFrame();

      expect(avatar()).toHaveTextContent('SR');
      expect(screen.queryByRole('button', { name: 'User profile' })).not.toBeInTheDocument();
    });

    it.each([
      ["Siobhán O'Neil", 'SO'],
      ['Madonna', 'M'],
      ['A'.repeat(300), 'A'],
    ])('renders without crashing for the name %s', (fullName, initials) => {
      mockUser = { ...fullUser, fullName };

      renderFrame();

      expect(avatar()).toHaveTextContent(initials);
    });

    it('does not crash with no user at all', () => {
      mockUser = null;

      renderFrame();

      expect(avatar()).toHaveTextContent('?');
    });
  });

  describe('account menu', () => {
    it('opens on click with "My profile" linking to /profile and "Log out"', async () => {
      renderFrame();
      expect(panel()).not.toBeInTheDocument();

      await userEvent.click(avatar());

      expect(item('My profile', 'link')).toHaveAttribute('href', '/profile');
      expect(item('Log out', 'button')).toBeInTheDocument();
    });

    it('"Log out" signs out and closes the menu', async () => {
      renderFrame();

      await userEvent.click(avatar());
      await userEvent.click(item('Log out', 'button'));

      expect(logout).toHaveBeenCalledTimes(1);
      expect(panel()).not.toBeInTheDocument();
    });

    it('closes on Escape, on an outside click, and when My profile is chosen', async () => {
      renderFrame();

      await userEvent.click(avatar());
      await userEvent.keyboard('{Escape}');
      expect(panel()).not.toBeInTheDocument();

      await userEvent.click(avatar());
      await userEvent.click(isWide ? document.body : screen.getByTestId('sheet-backdrop'));
      expect(panel()).not.toBeInTheDocument();

      await userEvent.click(avatar());
      await userEvent.click(item('My profile', 'link'));
      expect(panel()).not.toBeInTheDocument();
    });

    it('reports its open state to assistive tech', async () => {
      renderFrame();

      expect(avatar()).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(avatar());
      expect(avatar()).toHaveAttribute('aria-expanded', 'true');
    });
  });

  it('instructor layout: the same real identity, menu and name banner (no hard-coded fallback)', async () => {
    mockUser = { id: 'user-9', email: 'pat@example.com', fullName: null, role: 'instructor' };

    renderFrame(InstructorLayout, '/my/today');

    expect(screen.queryByText('Admin User')).not.toBeInTheDocument();
    expect(avatar()).toHaveTextContent('P');
    expect(screen.getByText(/add your name so your team can recognize you/i)).toBeInTheDocument();
    expect(screen.getByText('page body')).toBeInTheDocument();

    // Their one profile (section 28); the note about the name opens its window there.
    expect(screen.getByRole('link', { name: 'Go to My profile' })).toHaveAttribute('href', '/my/profile#name-and-password');
    await userEvent.click(avatar());
    expect(item('My profile', 'link')).toHaveAttribute('href', '/my/profile');
    expect(item('My look', 'link')).toHaveAttribute('href', '/my/profile#my-look');
  });
});
