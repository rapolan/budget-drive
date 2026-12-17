import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { LoginPage } from './Login';

// After signing in, Login sends the visitor back to the page they were
// bounced from (location.state.from, set by ProtectedRoute in App.tsx). That
// path comes from the URL the visitor opened, so a crafted link controls it.
// react-router's GHSA-wrjc-x8rr-h8h6 (no 6.x fix) lets odd paths - a
// backslash, a double slash - navigate off-site. Only a plain same-site path
// may be returned to; anything else falls back to the role's landing page.

const auth = vi.hoisted(() => ({
  isAuthenticated: true,
  role: 'staff' as string,
  login: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    login: auth.login,
    isAuthenticated: auth.isAuthenticated,
    isLoading: false,
    error: null,
    user: { role: auth.role },
  }),
}));

const Landed = () => {
  const location = useLocation();
  return <div data-testid="landed">{`${location.pathname}${location.search}`}</div>;
};

/** location.state.from as ProtectedRoute would build it from the opened URL. */
function fromState(path: string) {
  const q = path.indexOf('?');
  return q === -1
    ? { from: { pathname: path, search: '' } }
    : { from: { pathname: path.slice(0, q), search: path.slice(q) } };
}

function renderLogin(path: string) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/login', state: fromState(path) }]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Landed />} />
      </Routes>
    </MemoryRouter>
  );
}

const UNSAFE = [
  '/\\evil.com',
  '/%5Cevil.com',
  '/%5cevil.com',
  '//evil.com',
  'https://evil.com',
  '/\tevil',
  'javascript:alert(1)',
  '/login',
];

const SAFE = ['/payments/123/receipt?x=1', '/settings', '/accept-invite?token=abc123'];

beforeEach(() => {
  auth.isAuthenticated = true;
  auth.role = 'staff';
  auth.login = vi.fn();
});
afterEach(cleanup);

describe('Login return path: already signed in (redirect on load)', () => {
  it.each(UNSAFE)('%j falls back to the landing page', async (path) => {
    renderLogin(path);
    expect((await screen.findByTestId('landed')).textContent).toBe('/');
  });

  it.each(SAFE)('%j passes through unchanged', async (path) => {
    renderLogin(path);
    expect((await screen.findByTestId('landed')).textContent).toBe(path);
  });

  it("an instructor's fallback is their own landing page", async () => {
    auth.role = 'instructor';
    renderLogin('/\\evil.com');
    expect((await screen.findByTestId('landed')).textContent).toBe('/my/today');
  });
});

describe('Login return path: after submitting the form', () => {
  async function submit(path: string) {
    auth.isAuthenticated = false;
    auth.login = vi.fn().mockResolvedValue(true);
    renderLogin(path);
    fireEvent.change(document.querySelector('#email')!, { target: { value: 'owner@example.com' } });
    fireEvent.change(document.querySelector('#password')!, { target: { value: 'whatever-pass' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    return (await screen.findByTestId('landed')).textContent;
  }

  it.each(UNSAFE)('%j falls back to /', async (path) => {
    expect(await submit(path)).toBe('/');
  });

  it.each(SAFE)('%j passes through unchanged', async (path) => {
    expect(await submit(path)).toBe(path);
  });
});
