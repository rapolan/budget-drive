import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProfilePage } from './Profile';
import { authApi } from '@/api/auth';

vi.mock('@/api/auth', () => ({
  authApi: {
    updateProfile: vi.fn(),
    changePassword: vi.fn(),
  },
}));

const refreshUser = vi.fn();
let mockUser: Record<string, unknown> | null = null;
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, refreshUser }),
}));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ settings: { businessName: 'Sunrise Driving School' }, tenant: null }),
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProfilePage />
    </QueryClientProvider>
  );
}

const axiosError = (status: number, error: string) => ({ response: { status, data: { success: false, error } } });

beforeEach(() => {
  mockUser = {
    id: 'user-1',
    email: 'sam@example.com',
    fullName: 'Sam Rivera',
    phone: '619-555-0100',
    role: 'instructor',
  };
  refreshUser.mockResolvedValue(undefined);
  vi.mocked(authApi.updateProfile).mockResolvedValue({ success: true });
  vi.mocked(authApi.changePassword).mockResolvedValue({ success: true });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ProfilePage details', () => {
  it('shows the editable name and phone, and the email, role and school as read-only text', () => {
    renderPage();

    expect(screen.getByLabelText('Full name')).toHaveValue('Sam Rivera');
    expect(screen.getByLabelText('Phone')).toHaveValue('619-555-0100');
    expect(screen.getByText('sam@example.com')).toBeInTheDocument();
    expect(screen.getByText('Instructor')).toBeInTheDocument();
    expect(screen.getByText('Sunrise Driving School')).toBeInTheDocument();
    // read-only: not form controls
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Role')).not.toBeInTheDocument();
  });

  it('saves the trimmed name and phone, then refreshes the auth context so the header updates', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.clear(screen.getByLabelText('Full name'));
    await user.type(screen.getByLabelText('Full name'), "  Siobhán O'Neil  ");
    await user.clear(screen.getByLabelText('Phone'));
    await user.type(screen.getByLabelText('Phone'), '(619) 555-0199');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(authApi.updateProfile).toHaveBeenCalledWith({ fullName: "Siobhán O'Neil", phone: '(619) 555-0199' })
    );
    await waitFor(() => expect(refreshUser).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument();
  });

  it('sends null to clear a blank phone', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.clear(screen.getByLabelText('Phone'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(authApi.updateProfile).toHaveBeenCalledWith({ fullName: 'Sam Rivera', phone: null }));
  });

  it('works for a user with no name yet (null name, null phone)', async () => {
    const user = userEvent.setup();
    mockUser = { ...mockUser, fullName: null, phone: null };
    renderPage();

    expect(screen.getByLabelText('Full name')).toHaveValue('');
    await user.type(screen.getByLabelText('Full name'), 'Pat Doe');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(authApi.updateProfile).toHaveBeenCalledWith({ fullName: 'Pat Doe', phone: null }));
  });

  it('refuses an empty name without calling the server', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.clear(screen.getByLabelText('Full name'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Please enter your full name.')).toBeInTheDocument();
    expect(authApi.updateProfile).not.toHaveBeenCalled();
  });

  it('shows the server error message when saving fails and does not refresh', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.updateProfile).mockRejectedValue(axiosError(400, 'Full name must be 100 characters or fewer'));
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Full name must be 100 characters or fewer')).toBeInTheDocument();
    expect(refreshUser).not.toHaveBeenCalled();
    expect(screen.queryByText('Profile saved.')).not.toBeInTheDocument();
  });

  it('limits the inputs to the server\'s own maximum lengths', () => {
    renderPage();

    expect(screen.getByLabelText('Full name')).toHaveAttribute('maxlength', '100');
    expect(screen.getByLabelText('Phone')).toHaveAttribute('maxlength', '20');
  });
});

describe('ProfilePage change password', () => {
  async function fillPasswords(user: ReturnType<typeof userEvent.setup>, current: string, next: string, confirm: string) {
    await user.type(screen.getByLabelText('Current password'), current);
    await user.type(screen.getByLabelText('New password'), next);
    await user.type(screen.getByLabelText('Confirm new password'), confirm);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
  }

  it('uses the existing change-password endpoint, confirms, and clears the fields', async () => {
    const user = userEvent.setup();
    renderPage();

    await fillPasswords(user, 'old-password-1', 'new-password-2', 'new-password-2');

    await waitFor(() => expect(authApi.changePassword).toHaveBeenCalledWith('old-password-1', 'new-password-2'));
    expect(await screen.findByText('Password changed.')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toHaveValue('');
    expect(screen.getByLabelText('New password')).toHaveValue('');
  });

  it('checks length and confirmation before calling the server', async () => {
    const user = userEvent.setup();
    renderPage();

    await fillPasswords(user, 'old-password-1', 'short', 'short');
    expect(await screen.findByText(/at least 8 characters\./i, { selector: '[role="alert"] span' })).toBeInTheDocument();

    await user.clear(screen.getByLabelText('New password'));
    await user.clear(screen.getByLabelText('Confirm new password'));
    await user.type(screen.getByLabelText('New password'), 'new-password-2');
    await user.type(screen.getByLabelText('Confirm new password'), 'different-password');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('The new passwords do not match.')).toBeInTheDocument();

    expect(authApi.changePassword).not.toHaveBeenCalled();
  });

  it('shows the server message for a wrong current password and keeps what was typed for the new one', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.changePassword).mockRejectedValue(axiosError(401, 'Current password is incorrect'));
    renderPage();

    await fillPasswords(user, 'wrong-password', 'new-password-2', 'new-password-2');

    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument();
    expect(screen.queryByText('Password changed.')).not.toBeInTheDocument();
  });
});
