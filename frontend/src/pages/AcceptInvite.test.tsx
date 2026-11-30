import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { AcceptInvitePage } from './AcceptInvite';
import { authApi } from '@/api/auth';

vi.mock('@/api/auth', () => ({
  authApi: {
    getInviteInfo: vi.fn(),
    acceptInvite: vi.fn(),
  },
}));

// The page reads who is signed in (public route, but inside AuthProvider).
const logout = vi.fn();
let mockAuth: { user: { email: string } | null; isLoading: boolean } = { user: null, isLoading: false };
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ ...mockAuth, logout }),
}));

// Stands in for /login and shows what the invite page handed it.
const LoginProbe = () => {
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string; search: string } } | null)?.from;
  return <div>login page - return to {from ? `${from.pathname}${from.search}` : 'nowhere'}</div>;
};

function renderPage(path = '/accept-invite?token=abc123') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
        <Route path="/login" element={<LoginProbe />} />
      </Routes>
    </MemoryRouter>
  );
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>, name: string | null, password = 'a-good-password') {
  if (name !== null) {
    await user.clear(screen.getByLabelText('Your full name'));
    if (name) await user.type(screen.getByLabelText('Your full name'), name);
  }
  await user.type(screen.getByLabelText('Password'), password);
  await user.type(screen.getByLabelText('Confirm Password'), password);
  await user.click(screen.getByRole('button', { name: 'Activate Account' }));
}

beforeEach(() => {
  mockAuth = { user: null, isLoading: false };
  vi.mocked(authApi.getInviteInfo).mockResolvedValue({ success: true, data: { email: 'new@example.com', fullName: null, existingAccount: false } });
  vi.mocked(authApi.acceptInvite).mockResolvedValue({ success: true });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AcceptInvitePage name field', () => {
  it('asks for a required full name along with the password', () => {
    renderPage();

    const name = screen.getByLabelText('Your full name');
    expect(name).toBeRequired();
    expect(name).toHaveAttribute('maxlength', '100');
    expect(name).toHaveValue('');
  });

  it('sends the trimmed name together with the password', async () => {
    const user = userEvent.setup();
    renderPage();

    await fillAndSubmit(user, "  Siobhán O'Neil ");

    await waitFor(() => expect(authApi.acceptInvite).toHaveBeenCalledWith('abc123', 'a-good-password', "Siobhán O'Neil"));
    expect(await screen.findByText(/invite accepted/i)).toBeInTheDocument();
  });

  it('does not submit without a name', async () => {
    const user = userEvent.setup();
    renderPage();

    await fillAndSubmit(user, '   ');

    expect(await screen.findByText('Please enter your full name')).toBeInTheDocument();
    expect(authApi.acceptInvite).not.toHaveBeenCalled();
  });

  it('pre-fills a name already on file and shows which email is joining', async () => {
    vi.mocked(authApi.getInviteInfo).mockResolvedValue({
      success: true,
      data: { email: 'pat@example.com', fullName: 'Pat Established', existingAccount: false },
    });
    renderPage();

    await waitFor(() => expect(screen.getByLabelText('Your full name')).toHaveValue('Pat Established'));
    expect(screen.getByText('pat@example.com')).toBeInTheDocument();
    expect(authApi.getInviteInfo).toHaveBeenCalledWith('abc123');
  });

  it('does not overwrite what the person already typed when the lookup finishes late', async () => {
    const user = userEvent.setup();
    let resolveLookup: (value: Awaited<ReturnType<typeof authApi.getInviteInfo>>) => void = () => undefined;
    vi.mocked(authApi.getInviteInfo).mockReturnValue(new Promise((resolve) => (resolveLookup = resolve)));
    renderPage();

    await user.type(screen.getByLabelText('Your full name'), 'Typed First');
    resolveLookup({ success: true, data: { email: 'pat@example.com', fullName: 'From Server', existingAccount: false } });

    await waitFor(() => expect(screen.getByText('pat@example.com')).toBeInTheDocument());
    expect(screen.getByLabelText('Your full name')).toHaveValue('Typed First');
  });

  it('still works when the invite lookup fails (the form stays usable)', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.getInviteInfo).mockRejectedValue({ response: { status: 400 } });
    renderPage();

    await fillAndSubmit(user, 'Pat Doe');

    await waitFor(() => expect(authApi.acceptInvite).toHaveBeenCalledWith('abc123', 'a-good-password', 'Pat Doe'));
  });

  it('shows the server error for an expired or used link', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.acceptInvite).mockRejectedValue({ response: { data: { error: 'This invite has expired' } } });
    renderPage();

    await fillAndSubmit(user, 'Pat Doe');

    expect(await screen.findByText('This invite has expired')).toBeInTheDocument();
  });

  it('makes no lookup when the link has no token', () => {
    renderPage('/accept-invite');

    expect(authApi.getInviteInfo).not.toHaveBeenCalled();
    expect(screen.getByText(/no invite token found/i)).toBeInTheDocument();
  });
});

// An invite for an email that already has an account never asks for a
// password (and the server never uses one): the person signs in as that
// account, then joins.
describe('AcceptInvitePage for an existing account', () => {
  beforeEach(() => {
    vi.mocked(authApi.getInviteInfo).mockResolvedValue({
      success: true,
      data: { email: 'pat@example.com', fullName: null, existingAccount: true },
    });
  });

  it('shows "You already have an account. Sign in to join this school." instead of the password fields', async () => {
    renderPage();

    expect(await screen.findByText('You already have an account. Sign in to join this school.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in to join' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Confirm Password')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Your full name')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Activate Account' })).not.toBeInTheDocument();
    expect(screen.getByText('pat@example.com')).toBeInTheDocument();
  });

  it('the button goes to the login page and asks it to return to this exact invite link, token included', async () => {
    const user = userEvent.setup();
    renderPage('/accept-invite?token=abc123');

    await user.click(await screen.findByRole('button', { name: 'Sign in to join' }));

    expect(await screen.findByText('login page - return to /accept-invite?token=abc123')).toBeInTheDocument();
    expect(authApi.acceptInvite).not.toHaveBeenCalled();
  });

  it('signed in as the invited account: "Join this school" accepts with the token only - no password, no name', async () => {
    const user = userEvent.setup();
    mockAuth = { user: { email: 'Pat@Example.com' }, isLoading: false }; // email case does not matter
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Join this school' }));

    await waitFor(() => expect(authApi.acceptInvite).toHaveBeenCalledWith('abc123'));
    expect(await screen.findByText(/you've joined this school/i)).toBeInTheDocument();
  });

  it('signed in as a DIFFERENT account: explains the mismatch and offers sign out, never a join button', async () => {
    const user = userEvent.setup();
    mockAuth = { user: { email: 'someone.else@example.com' }, isLoading: false };
    renderPage();

    expect(await screen.findByText(/invite was sent to a different account/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join this school' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('shows nothing actionable while the session is still being checked', async () => {
    mockAuth = { user: null, isLoading: true };
    renderPage();

    await screen.findByText('pat@example.com');
    expect(screen.queryByRole('button', { name: 'Sign in to join' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join this school' })).not.toBeInTheDocument();
  });

  it('shows the server\'s refusal (e.g. a different account) when joining fails', async () => {
    const user = userEvent.setup();
    mockAuth = { user: { email: 'pat@example.com' }, isLoading: false };
    vi.mocked(authApi.acceptInvite).mockRejectedValue({
      response: { data: { error: 'This invite was sent to a different account. Sign in with the email the invite was sent to.' } },
    });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Join this school' }));

    expect(await screen.findByText(/sent to a different account/i)).toBeInTheDocument();
  });
});
