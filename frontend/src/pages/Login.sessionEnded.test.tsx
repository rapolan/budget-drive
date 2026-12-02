import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LoginPage } from './Login';
import { markSessionEnded, hasSessionEndedNotice, clearSessionEndedNotice } from '@/api/sessionEnd';

// fix/session-tokens (docs/ARCHITECTURE.md section 64): after the app signs a
// tab out because the server refused its token, the login page says so once.

const login = vi.fn();
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ login, isAuthenticated: false, isLoading: false, error: null, user: null }),
}));

const MESSAGE = 'Your session ended. Please sign in again.';

const renderLogin = () =>
  render(
    <MemoryRouter initialEntries={['/login']}>
      <LoginPage />
    </MemoryRouter>
  );

beforeEach(() => {
  clearSessionEndedNotice();
  login.mockReset();
});
afterEach(cleanup);

describe('LoginPage "session ended" notice', () => {
  it('shows the notice after a 401 sign-out, once', () => {
    markSessionEnded();

    renderLogin();

    expect(screen.getByRole('status')).toHaveTextContent(MESSAGE);
    expect(hasSessionEndedNotice()).toBe(false); // used up

    cleanup();
    renderLogin(); // e.g. a reload
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
  });

  it('is not shown on an ordinary visit to the login page', () => {
    renderLogin();
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
  });

  it('goes away once the user tries to sign in', async () => {
    login.mockResolvedValue(false);
    markSessionEnded();
    renderLogin();
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'staff@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw-123456' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
  });
});
