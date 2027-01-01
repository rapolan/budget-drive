import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TeamSettings } from './TeamSettings';
import { usersApi } from '@/api/users';

vi.mock('@/api/users', () => ({
  usersApi: {
    getAll: vi.fn(),
    invite: vi.fn(),
    resetPassword: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    resendInvite: vi.fn(),
  },
}));

// Mutable per-test so the "staff can't see Reset Password" test can swap
// in a staff-role user without a separate mock setup per test file.
let mockCurrentUser: { id: string; role: string } = { id: 'admin-1', role: 'admin' };
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockCurrentUser }),
}));

function renderTeamSettings() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamSettings />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [] });
  mockCurrentUser = { id: 'admin-1', role: 'admin' };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TeamSettings invite flow', () => {
  it('shows the real inviteLink from the backend response after a successful invite, and keeps the modal open', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.invite).mockResolvedValue({
      success: true,
      data: {
        id: 'user-1',
        email: 'newteammate@example.com',
        inviteLink: 'https://budget-drive-production.up.railway.app/accept-invite?token=abc123',
      },
    });

    renderTeamSettings();

    await user.click(screen.getByRole('button', { name: /invite user/i }));
    await user.type(screen.getByLabelText(/email address/i), 'newteammate@example.com');
    await user.click(screen.getByRole('button', { name: /send invite/i }));

    // The link shown is EXACTLY the backend's own inviteLink field - never
    // a frontend-recomputed value - and the modal stays open to show it
    // rather than closing immediately (the bug this fixes).
    const linkField = await screen.findByLabelText<HTMLInputElement>(/invite link/i);
    expect(linkField.value).toBe('https://budget-drive-production.up.railway.app/accept-invite?token=abc123');
    expect(screen.getByText(/invite created/i)).toBeInTheDocument();
    expect(screen.getByText(/newteammate@example.com/)).toBeInTheDocument();
  });

  it('only the owner can invite an admin: an admin\'s role list has no Admin (§72)', async () => {
    const user = userEvent.setup();

    renderTeamSettings();
    await user.click(screen.getByRole('button', { name: /invite user/i }));
    const adminOptions = within(screen.getByLabelText(/^role$/i)).getAllByRole('option').map((o) => o.textContent);
    expect(adminOptions).toEqual(['Office Staff', 'Instructor', 'Viewer']);
    cleanup();

    mockCurrentUser = { id: 'owner-1', role: 'owner' };
    renderTeamSettings();
    await user.click(screen.getByRole('button', { name: /invite user/i }));
    const ownerOptions = within(screen.getByLabelText(/^role$/i)).getAllByRole('option').map((o) => o.textContent);
    expect(ownerOptions).toEqual(['Admin', 'Office Staff', 'Instructor', 'Viewer']);
  });

  it('copies the invite link to the clipboard when Copy is clicked', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.invite).mockResolvedValue({
      success: true,
      data: { id: 'user-1', email: 'newteammate@example.com', inviteLink: 'https://example.com/accept-invite?token=xyz' },
    });

    renderTeamSettings();

    await user.click(screen.getByRole('button', { name: /invite user/i }));
    await user.type(screen.getByLabelText(/email address/i), 'newteammate@example.com');
    await user.click(screen.getByRole('button', { name: /send invite/i }));

    await screen.findByLabelText(/invite link/i);
    await user.click(screen.getByRole('button', { name: /copy/i }));

    // jsdom's own built-in Clipboard implementation (not a mock this test
    // controls) backs navigator.clipboard here - it resolves without
    // throwing, so copyLink's try block runs to completion and flips the
    // button to its "Copied!" state, which is the actual user-visible
    // behavior this test exists to lock in.
    expect(await screen.findByText(/copied!/i)).toBeInTheDocument();
  });

  it('shows an error message instead of silently doing nothing when the invite request fails', async () => {
    const user = userEvent.setup();
    const error = Object.assign(new Error('request failed'), {
      response: { data: { error: 'A user with this email already exists' } },
    });
    vi.mocked(usersApi.invite).mockRejectedValue(error);

    renderTeamSettings();

    await user.click(screen.getByRole('button', { name: /invite user/i }));
    await user.type(screen.getByLabelText(/email address/i), 'taken@example.com');
    await user.click(screen.getByRole('button', { name: /send invite/i }));

    expect(await screen.findByText(/a user with this email already exists/i)).toBeInTheDocument();
    // Still the form, not the success view - no inviteLink field rendered.
    expect(screen.queryByLabelText(/invite link/i)).not.toBeInTheDocument();
  });

  it('closes the modal via Done after showing the link, without reopening the plain form', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.invite).mockResolvedValue({
      success: true,
      data: { id: 'user-1', email: 'newteammate@example.com', inviteLink: 'https://example.com/accept-invite?token=xyz' },
    });

    renderTeamSettings();

    await user.click(screen.getByRole('button', { name: /invite user/i }));
    await user.type(screen.getByLabelText(/email address/i), 'newteammate@example.com');
    await user.click(screen.getByRole('button', { name: /send invite/i }));

    await screen.findByLabelText(/invite link/i);
    await user.click(screen.getByRole('button', { name: /done/i }));

    await waitFor(() => {
      expect(screen.queryByText(/invite created/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /send invite/i })).not.toBeInTheDocument();
    });
  });
});

// Who a team row is labelled as. An invited-but-not-yet-accepted teammate has
// fullName: null (they choose a name when they accept the invite); an active
// member can also lack one (an old invite link, before the accept page asked
// for a name). Each case gets an accurate note, never a literal "null" and
// never the old catch-all "Pending User".
describe('TeamSettings member list labels', () => {
  const member = (overrides: Record<string, unknown>) => ({
    id: 'user-2',
    email: 'pending@example.com',
    fullName: null,
    role: 'staff',
    membershipStatus: 'invited',
    ...overrides,
  });

  async function renderWith(members: unknown[]) {
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: members });
    renderTeamSettings();
  }

  it('an invited member with no name shows their email and "Invited, not signed up yet"', async () => {
    await renderWith([member({})]);

    expect(await screen.findByText('pending@example.com')).toBeInTheDocument();
    expect(screen.getByText('Invited, not signed up yet')).toBeInTheDocument();
    expect(screen.queryByText('Pending User')).not.toBeInTheDocument();
    expect(screen.getByText('invited')).toBeInTheDocument(); // the existing status badge is kept
    expect(screen.getByText('P')).toBeInTheDocument(); // avatar falls back to the email's first letter
  });

  it('an active member with no name shows their email and "Name not set"', async () => {
    await renderWith([member({ membershipStatus: 'active' })]);

    expect(await screen.findByText('pending@example.com')).toBeInTheDocument();
    expect(screen.getByText('Name not set')).toBeInTheDocument();
    expect(screen.queryByText('Invited, not signed up yet')).not.toBeInTheDocument();
    expect(screen.queryByText('Pending User')).not.toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
  });

  it('treats a whitespace-only name as no name', async () => {
    await renderWith([member({ fullName: '   ', membershipStatus: 'active' })]);

    expect(await screen.findByText('Name not set')).toBeInTheDocument();
  });

  it('a member with a name shows name over email, with initials in the avatar and no note', async () => {
    await renderWith([member({ fullName: "Siobhán O'Neil", email: 'siobhan@example.com', membershipStatus: 'active' })]);

    expect(await screen.findByText("Siobhán O'Neil")).toBeInTheDocument();
    expect(screen.getByText('siobhan@example.com')).toBeInTheDocument();
    expect(screen.getByText('SO')).toBeInTheDocument();
    expect(screen.queryByText('Name not set')).not.toBeInTheDocument();
  });
});

// Reset Password now lives inside the "More actions" menu (the standalone
// key-icon button was removed - this is the only way to reset a
// password). requireRole('owner','admin') at the route layer is the real
// authorization boundary; these tests confirm the UI's own gating matches
// it exactly (menu never shown to staff, Reset Password never offered for
// the caller's own row), and that a successful reset shows the returned
// password clearly.
describe('TeamSettings admin-initiated password reset', () => {
  const teammate = { id: 'user-2', email: 'teammate@example.com', fullName: 'Teammate Person', role: 'staff', membershipStatus: 'active' };

  async function openMenuForRow(row: HTMLElement, user: ReturnType<typeof userEvent.setup>) {
    await user.click(within(row).getByRole('button', { name: /more actions/i }));
  }

  it('an admin can use Reset Password from the More actions menu, and it shows the returned temporary password', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [teammate] });
    vi.mocked(usersApi.resetPassword).mockResolvedValue({ success: true, data: { temporaryPassword: 'aB3dE5fG7h' } });

    renderTeamSettings();

    const row = (await screen.findByText('teammate@example.com')).closest('tr')!;
    await openMenuForRow(row, user);
    await user.click(screen.getByRole('menuitem', { name: /^reset password$/i }));

    expect(usersApi.resetPassword).toHaveBeenCalledWith('user-2');
    const passwordField = await screen.findByLabelText<HTMLInputElement>(/temporary password/i);
    expect(passwordField.value).toBe('aB3dE5fG7h');
    expect(screen.getByText(/password reset/i)).toBeInTheDocument();
  });

  it('a staff (non-admin) user never sees a More actions menu for anyone', async () => {
    mockCurrentUser = { id: 'staff-viewer-1', role: 'staff' };
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [teammate] });

    renderTeamSettings();

    await screen.findByText('teammate@example.com');
    expect(screen.queryByRole('button', { name: /more actions/i })).not.toBeInTheDocument();
  });

  it('an admin never sees Reset Password (or any action) on their OWN row', async () => {
    mockCurrentUser = { id: 'admin-1', role: 'admin' };
    vi.mocked(usersApi.getAll).mockResolvedValue({
      success: true,
      data: [
        { id: 'admin-1', email: 'admin@example.com', fullName: 'Current Admin', role: 'admin', membershipStatus: 'active' },
        teammate,
      ],
    });

    renderTeamSettings();

    await screen.findByText('admin@example.com');
    // The caller's own row has no menu at all - every action is either
    // self-targeting (reset password, change role, remove) or requires an
    // 'invited' status this active admin row doesn't have.
    const ownRow = screen.getByText('admin@example.com').closest('tr')!;
    expect(within(ownRow).queryByRole('button', { name: /more actions/i })).not.toBeInTheDocument();

    // The teammate's row still has a working menu with Reset Password.
    const teammateRow = screen.getByText('teammate@example.com').closest('tr')!;
    await openMenuForRow(teammateRow, userEvent.setup());
    expect(screen.getByRole('menuitem', { name: /^reset password$/i })).toBeInTheDocument();
  });
});

describe('TeamSettings change role', () => {
  const teammate = { id: 'user-2', email: 'teammate@example.com', fullName: 'Teammate Person', role: 'staff', membershipStatus: 'active' };

  it('the owner can promote a staff member to admin via the More actions menu', async () => {
    mockCurrentUser = { id: 'owner-1', role: 'owner' };
    const user = userEvent.setup();
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [teammate] });
    vi.mocked(usersApi.update).mockResolvedValue({ success: true, data: { role: 'admin' } });

    renderTeamSettings();

    const row = (await screen.findByText('teammate@example.com')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: /more actions/i }));
    await user.click(screen.getByRole('menuitem', { name: /change role/i }));

    await screen.findByText(/change role for teammate person/i);
    await user.selectOptions(screen.getByLabelText('Role'), 'admin');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(usersApi.update).toHaveBeenCalledWith('user-2', { role: 'admin' });
  });

  it('an admin gets no Change role at all - only the owner makes or unmakes an admin (§72)', async () => {
    mockCurrentUser = { id: 'admin-1', role: 'admin' };
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [teammate] });

    renderTeamSettings();

    const row = (await screen.findByText('teammate@example.com')).closest('tr')!;
    await userEvent.setup().click(within(row).getByRole('button', { name: /more actions/i }));
    expect(screen.queryByRole('menuitem', { name: /change role/i })).not.toBeInTheDocument();
    // The rest of the staff member's menu is still there.
    expect(screen.getByRole('menuitem', { name: /^reset password$/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /remove from team/i })).toBeInTheDocument();
  });

  it('an admin sees no actions at all on an owner\'s or another admin\'s row (§72)', async () => {
    mockCurrentUser = { id: 'admin-1', role: 'admin' };
    const owner = { id: 'owner-1', email: 'owner@example.com', fullName: 'The Owner', role: 'owner', membershipStatus: 'active' };
    const otherAdmin = { id: 'admin-2', email: 'admin2@example.com', fullName: 'Other Admin', role: 'admin', membershipStatus: 'invited' };
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [owner, otherAdmin] });

    renderTeamSettings();

    for (const email of ['owner@example.com', 'admin2@example.com']) {
      const row = (await screen.findByText(email)).closest('tr')!;
      expect(within(row).queryByRole('button', { name: /more actions/i }), email).not.toBeInTheDocument();
    }
  });

  it('the owner can still act on an admin\'s row, but Change role is never offered for an owner\'s row', async () => {
    mockCurrentUser = { id: 'owner-1', role: 'owner' };
    const otherOwner = { id: 'owner-2', email: 'owner2@example.com', fullName: 'Co Owner', role: 'owner', membershipStatus: 'active' };
    const admin = { id: 'admin-2', email: 'admin2@example.com', fullName: 'An Admin', role: 'admin', membershipStatus: 'active' };
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [otherOwner, admin] });
    const user = userEvent.setup();

    renderTeamSettings();

    const adminRow = (await screen.findByText('admin2@example.com')).closest('tr')!;
    await user.click(within(adminRow).getByRole('button', { name: /more actions/i }));
    expect(screen.getByRole('menuitem', { name: /change role/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    const ownerRow = screen.getByText('owner2@example.com').closest('tr')!;
    await user.click(within(ownerRow).getByRole('button', { name: /more actions/i }));
    expect(screen.queryByRole('menuitem', { name: /change role/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /remove from team/i })).not.toBeInTheDocument();
  });

  it('Change role is never offered for the caller\'s own row', async () => {
    mockCurrentUser = { id: 'admin-1', role: 'admin' };
    vi.mocked(usersApi.getAll).mockResolvedValue({
      success: true,
      data: [
        { id: 'admin-1', email: 'admin@example.com', fullName: 'Current Admin', role: 'admin', membershipStatus: 'active' },
        teammate,
      ],
    });

    renderTeamSettings();

    await screen.findByText('admin@example.com');
    // The own row has no menu at all (confirmed in the previous describe
    // block); nothing further to open here.
    const ownRow = screen.getByText('admin@example.com').closest('tr')!;
    expect(within(ownRow).queryByRole('button', { name: /more actions/i })).not.toBeInTheDocument();
  });
});

describe('TeamSettings remove from team', () => {
  const teammate = { id: 'user-2', email: 'teammate@example.com', fullName: 'Teammate Person', role: 'staff', membershipStatus: 'active' };

  it('an admin can remove a team member after confirming', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [teammate] });
    vi.mocked(usersApi.remove).mockResolvedValue({ success: true, data: { message: 'User removed from team' } });

    renderTeamSettings();

    const row = (await screen.findByText('teammate@example.com')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: /more actions/i }));
    await user.click(screen.getByRole('menuitem', { name: /remove from team/i }));

    await screen.findByText(/remove teammate person from the team\?/i);
    await user.click(screen.getByRole('button', { name: /^remove$/i }));

    expect(usersApi.remove).toHaveBeenCalledWith('user-2');
  });

  it('Remove is never offered for the tenant owner, even to another owner', async () => {
    mockCurrentUser = { id: 'owner-1', role: 'owner' };
    const owner = { id: 'owner-2', email: 'owner@example.com', fullName: 'The Owner', role: 'owner', membershipStatus: 'active' };
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [owner] });

    renderTeamSettings();

    const row = (await screen.findByText('owner@example.com')).closest('tr')!;
    await userEvent.setup().click(within(row).getByRole('button', { name: /more actions/i }));
    expect(screen.queryByRole('menuitem', { name: /remove from team/i })).not.toBeInTheDocument();
  });
});

describe('TeamSettings resend invite', () => {
  it('shows Resend invite for an invited user and displays a fresh invite link', async () => {
    const user = userEvent.setup();
    const invitedUser = { id: 'user-3', email: 'pending@example.com', fullName: null, role: 'staff', membershipStatus: 'invited' };
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [invitedUser] });
    vi.mocked(usersApi.resendInvite).mockResolvedValue({
      success: true,
      data: { inviteLink: 'https://example.com/accept-invite?token=newtoken123' },
    });

    renderTeamSettings();

    const row = (await screen.findByText('pending@example.com')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: /more actions/i }));
    await user.click(screen.getByRole('menuitem', { name: /resend invite/i }));

    expect(usersApi.resendInvite).toHaveBeenCalledWith('user-3');
    const linkField = await screen.findByLabelText<HTMLInputElement>(/invite link/i);
    expect(linkField.value).toBe('https://example.com/accept-invite?token=newtoken123');
  });

  it('never shows Resend invite for an already-active user', async () => {
    const activeUser = { id: 'user-2', email: 'teammate@example.com', fullName: 'Teammate Person', role: 'staff', membershipStatus: 'active' };
    vi.mocked(usersApi.getAll).mockResolvedValue({ success: true, data: [activeUser] });

    renderTeamSettings();

    const row = (await screen.findByText('teammate@example.com')).closest('tr')!;
    await userEvent.setup().click(within(row).getByRole('button', { name: /more actions/i }));
    expect(screen.queryByRole('menuitem', { name: /resend invite/i })).not.toBeInTheDocument();
  });
});
