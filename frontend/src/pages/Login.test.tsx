import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { LoginPage } from './Login';

// After signing in, Login returns the visitor to the page they were bounced
// from - query string included. An invite link is /accept-invite?token=...;
// dropping the token would strand an existing account right after it signs in
// to join a school.

const auth = { signedIn: true };
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    login: vi.fn(),
    isAuthenticated: auth.signedIn,
    isLoading: false,
    error: null,
    user: { role: 'staff' },
  }),
}));

const Landed = () => {
  const location = useLocation();
  return <div>landed on {location.pathname}{location.search}</div>;
};

afterEach(cleanup);

describe('LoginPage return path', () => {
  it('keeps the query string of the page the visitor came from', async () => {
    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/login', state: { from: { pathname: '/accept-invite', search: '?token=abc123' } } }]}
      >
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/accept-invite" element={<Landed />} />
          <Route path="/" element={<div>landed on /</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('landed on /accept-invite?token=abc123')).toBeInTheDocument();
  });

  it('still returns to a plain path, and falls back to the role landing page with no "from"', async () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: { pathname: '/students' } } }]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/students" element={<Landed />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText('landed on /students')).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<Landed />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText('landed on /')).toBeInTheDocument();
  });
});

it('a forgotten password: who to ask, and nothing to press that does nothing', () => {
  auth.signedIn = false;
  render(<MemoryRouter><LoginPage /></MemoryRouter>);
  auth.signedIn = true;
  expect(screen.getByText("Forgot your password? Ask your school's owner or admin to reset it.")).toBeInTheDocument();
  expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Show password', 'Sign In']);
});
