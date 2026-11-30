import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AcceptInvitePage } from './AcceptInvite';
import { authApi } from '@/api/auth';

vi.mock('@/api/auth', () => ({
  authApi: {
    getInviteInfo: vi.fn(),
    acceptInvite: vi.fn(),
  },
}));

function renderPage(path = '/accept-invite?token=abc123') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AcceptInvitePage />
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
  vi.mocked(authApi.getInviteInfo).mockResolvedValue({ success: true, data: { email: 'new@example.com', fullName: null } });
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
      data: { email: 'pat@example.com', fullName: 'Pat Established' },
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
    resolveLookup({ success: true, data: { email: 'pat@example.com', fullName: 'From Server' } });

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
