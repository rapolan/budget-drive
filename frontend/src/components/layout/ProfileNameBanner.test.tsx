import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ProfileNameBanner } from './ProfileNameBanner';

let mockUser: Record<string, unknown> | null = null;
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser }),
}));

function renderBanner(path = '/students') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ProfileNameBanner />
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockUser = { id: 'user-1', email: 'pat@example.com', fullName: null, role: 'staff' };
  window.sessionStorage.clear();
});

afterEach(cleanup);

describe('ProfileNameBanner', () => {
  it('shows a gentle prompt linking to /profile when the user has no name', () => {
    renderBanner();

    expect(screen.getByText(/add your name so your team can recognize you/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /my profile/i })).toHaveAttribute('href', '/profile');
  });

  it('leads an instructor to the window with the name, also from their profile (section 28)', () => {
    mockUser = { ...mockUser, role: 'instructor' };
    renderBanner('/my/profile');

    expect(screen.getByRole('link', { name: /my profile/i })).toHaveAttribute('href', '/my/profile#name-and-password');
  });

  it.each([null, '', '   '])('shows for an empty name (%j)', (fullName) => {
    mockUser = { ...mockUser, fullName };

    renderBanner();

    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('is gone once a name exists', () => {
    mockUser = { ...mockUser, fullName: 'Pat Doe' };

    renderBanner();

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('can be dismissed, and stays dismissed for the rest of the session', async () => {
    const user = userEvent.setup();
    const { unmount } = renderBanner();

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    unmount();
    renderBanner('/lessons');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('is not shown on the profile page itself, nor when signed out', () => {
    renderBanner('/profile');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    cleanup();

    mockUser = null;
    renderBanner();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
