import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { usersApi } from '@/api/users';
import { UserPlus, MoreVertical, Shield, Clock, CheckCircle2, Copy, Check, KeyRound, UserMinus, Mail, ArrowLeftRight } from 'lucide-react';
import { Ask } from '@/components/common/Ask';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { useAuth } from '@/contexts/AuthContext';
import { useSendOnce } from '@/hooks/useSendOnce';
import { getInitials } from '@/utils/userDisplay';

// What to print for a team member in the User column. A member with a name
// shows name over email. One without shows their email over an accurate note
// about why there is no name: they were invited and have not signed up yet,
// or they are active but never entered a name.
function getMemberLabels(member: { fullName?: string | null; email: string; membershipStatus?: string }): {
  primary: string;
  secondary: string;
} {
  const name = (member.fullName ?? '').trim();
  if (name) return { primary: name, secondary: member.email };
  return {
    primary: member.email,
    secondary: member.membershipStatus === 'invited' ? 'Invited, not signed up yet' : 'Name not set',
  };
}

export const TeamSettings: React.FC = () => {
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [resetPasswordTarget, setResetPasswordTarget] = useState<{ id: string; label: string } | null>(null);
  const [changeRoleTarget, setChangeRoleTarget] = useState<{ id: string; label: string; role: string } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{ id: string; label: string } | null>(null);
  const [resendInviteTarget, setResendInviteTarget] = useState<{ id: string; label: string } | null>(null);
  const { user: currentUser } = useAuth();
  // Reset Password is an owner/admin-only action (matches requireRole on
  // the backend route exactly - this is a UI convenience, not the real
  // authorization boundary) and can never target the caller's own
  // account (that's the existing authenticated "change my password"
  // flow, which needs the current password; this admin action doesn't).
  const canResetPasswords = currentUser?.role === 'owner' || currentUser?.role === 'admin';
  // Same role check backs every "More actions" menu item - reused as-is
  // rather than inventing a second gate, matching the backend's own
  // requireRole('owner','admin') on every mutating route this menu calls.
  const canManageTeam = canResetPasswords;

  const { data: response, isLoading } = useQuery({
    queryKey: ['team-members'],
    queryFn: () => usersApi.getAll(),
  });

  const team = response?.data || [];

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-lg font-semibold text-tx-primary">Team Management</h2>
          <p className="mt-1 text-sm text-tx-muted">
            Manage staff and instructor access to your school's dashboard.
          </p>
        </div>
        <Button onClick={() => setIsInviteModalOpen(true)}>
          <UserPlus className="h-4 w-4" />
          Invite User
        </Button>
      </div>

      {isLoading ? (
        <div className="animate-pulse space-y-4">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-16 bg-surface2 rounded-lg"></div>
          ))}
        </div>
      ) : (
        <div className="page-card overflow-hidden">
          <table className="min-w-full divide-y divide-edge">
            <thead className="bg-surface2">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-tx-muted uppercase tracking-wider">User</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-tx-muted uppercase tracking-wider">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-tx-muted uppercase tracking-wider">Role</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-tx-muted uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-surface divide-y divide-edge">
              {team.map((user: any) => (
                <tr key={user.id}>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center">
                      <div className="flex-shrink-0 h-10 w-10 bg-primary/10 rounded-full flex items-center justify-center">
                        <span className="text-primary font-medium text-sm">
                          {getInitials(user)}
                        </span>
                      </div>
                      <div className="ml-4">
                        <div className="text-sm font-medium text-tx-primary">{getMemberLabels(user).primary}</div>
                        <div className="text-sm text-tx-muted">{getMemberLabels(user).secondary}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                      user.membershipStatus === 'active' ? 'bg-status-success-bg text-status-success-text' :
                      user.membershipStatus === 'invited' ? 'bg-status-warning-bg text-status-warning-text' :
                      'bg-surface2 text-tx-primary'
                    }`}>
                      {user.membershipStatus === 'active' && <CheckCircle2 className="w-3 h-3 mr-1" />}
                      {user.membershipStatus === 'invited' && <Clock className="w-3 h-3 mr-1" />}
                      {user.membershipStatus || 'Unknown'}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-tx-muted">
                    <div className="flex items-center capitalize">
                      {user.role === 'admin' || user.role === 'owner' ? <Shield className="w-3 h-3 mr-1 text-purple-500" /> : null}
                      {user.role}
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    <div className="flex items-center justify-end gap-1">
                      {canManageTeam && (
                        <MoreActionsMenu
                          user={user}
                          currentUser={currentUser}
                          onResetPassword={() => setResetPasswordTarget({ id: user.id, label: user.fullName || user.email })}
                          onChangeRole={() => setChangeRoleTarget({ id: user.id, label: user.fullName || user.email, role: user.role })}
                          onRemove={() => setRemoveTarget({ id: user.id, label: user.fullName || user.email })}
                          onResendInvite={() => setResendInviteTarget({ id: user.id, label: user.fullName || user.email })}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {team.length === 0 && (
            <div className="p-8 text-center text-tx-muted">No team members found.</div>
          )}
        </div>
      )}

      {isInviteModalOpen && (
        <InviteModal onClose={() => setIsInviteModalOpen(false)} />
      )}

      {resetPasswordTarget && (
        <ResetPasswordModal
          userId={resetPasswordTarget.id}
          userLabel={resetPasswordTarget.label}
          onClose={() => setResetPasswordTarget(null)}
        />
      )}

      {changeRoleTarget && (
        <ChangeRoleModal
          userId={changeRoleTarget.id}
          userLabel={changeRoleTarget.label}
          currentRole={changeRoleTarget.role}
          onClose={() => setChangeRoleTarget(null)}
        />
      )}

      {removeTarget && (
        <RemoveUserModal
          userId={removeTarget.id}
          userLabel={removeTarget.label}
          onClose={() => setRemoveTarget(null)}
        />
      )}

      {resendInviteTarget && (
        <ResendInviteModal
          userId={resendInviteTarget.id}
          userLabel={resendInviteTarget.label}
          onClose={() => setResendInviteTarget(null)}
        />
      )}
    </div>
  );
};

/**
 * "More actions" dropdown for a team member row. The menu is rendered via
 * a portal into document.body, positioned from the trigger button's own
 * getBoundingClientRect() - NOT as an `absolute` child of the table's row,
 * because the table's outer container uses `overflow-hidden` (needed for
 * its own rounded-corner clipping), which cut off the dropdown for any row
 * near the bottom of the table before it could fully open. Rendering
 * outside that DOM/overflow context via a portal is the fix; the
 * open/close/outside-click mechanics otherwise still follow
 * StatusMenu.tsx's pattern (there is no shared dropdown primitive in this
 * codebase). Each item's visibility follows the task's stated rules:
 * Resend invite only for 'invited' users; Remove and Change role never for
 * the caller's own row or for the tenant's owner (an admin viewing an
 * owner's row shouldn't see options they'd be blocked from using anyway,
 * the same "don't show what you can't do" pattern already used for Reset
 * Password).
 *
 * The menu closes (rather than repositions) on scroll - it's a short-lived
 * transient control, not something a user scrolls while keeping open, so
 * closing on scroll avoids the jank/complexity of tracking the trigger's
 * position on every scroll event for no real benefit.
 */
const MENU_WIDTH = 208; // w-52

const MoreActionsMenu = ({
  user,
  currentUser,
  onResetPassword,
  onChangeRole,
  onRemove,
  onResendInvite,
}: {
  user: any;
  currentUser: { id: string; role: string } | null | undefined;
  onResetPassword: () => void;
  onChangeRole: () => void;
  onRemove: () => void;
  onResendInvite: () => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      // Right-aligned under the button, matching the old `right-0 top-full`
      // placement, but computed from real viewport coordinates (`fixed`
      // positioning) instead of an `absolute` offset inside a clipped
      // ancestor.
      setMenuPosition({ top: rect.bottom + 4, left: rect.right - MENU_WIDTH });
    }
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        menuRef.current && !menuRef.current.contains(target) &&
        triggerRef.current && !triggerRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    // Closes on scroll anywhere (capture phase catches scrolling inside the
    // table's own overflow container, not just window-level scroll).
    const handleScroll = () => setIsOpen(false);

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
    };
  }, [isOpen]);

  const runAndClose = (action: () => void) => {
    // First, so that a window it opens gives the focus back there.
    triggerRef.current?.focus({ preventScroll: true });
    action();
    setIsOpen(false);
  };

  const isSelf = user.id === currentUser?.id;
  const isOwner = user.role === 'owner';
  const isInvited = user.membershipStatus === 'invited';

  // Only the owner manages owners and admins (§72): an admin gets no
  // actions at all on an owner's or another admin's row - the server
  // refuses every one of them.
  const outranksCaller = currentUser?.role === 'admin' && (user.role === 'admin' || user.role === 'owner');

  const showResetPassword = !isSelf && !outranksCaller;
  // Change role only moves between staff and admin, and only the owner
  // makes or unmakes an admin - so an admin never gets this item.
  const showChangeRole = !isSelf && !isOwner && currentUser?.role === 'owner';
  const showRemove = !isSelf && !isOwner && !outranksCaller;
  const showResendInvite = isInvited && !outranksCaller;

  if (!showResetPassword && !showChangeRole && !showRemove && !showResendInvite) {
    return null;
  }

  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="sm"
        aria-label="More actions"
        title="More actions"
        onClick={(e) => {
          e.stopPropagation();
          if (isOpen) {
            setIsOpen(false);
          } else {
            openMenu();
          }
        }}
      >
        <MoreVertical className="h-5 w-5" />
      </Button>

      {isOpen && menuPosition && createPortal(
        <div
          ref={menuRef}
          style={{ position: 'fixed', top: menuPosition.top, left: menuPosition.left, width: MENU_WIDTH }}
          className="bg-surface rounded-lg shadow-2xl border border-edge overflow-hidden z-50"
        >
          {showResetPassword && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); runAndClose(onResetPassword); }}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm text-tx-primary hover:bg-surface2 transition-colors"
            >
              <KeyRound className="h-4 w-4" />
              Reset password
            </button>
          )}
          {showChangeRole && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); runAndClose(onChangeRole); }}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm text-tx-primary hover:bg-surface2 transition-colors"
            >
              <ArrowLeftRight className="h-4 w-4" />
              Change role
            </button>
          )}
          {showResendInvite && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); runAndClose(onResendInvite); }}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm text-tx-primary hover:bg-surface2 transition-colors"
            >
              <Mail className="h-4 w-4" />
              Resend invite
            </button>
          )}
          {showRemove && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); runAndClose(onRemove); }}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm text-status-danger-text hover:bg-status-danger-bg transition-colors"
            >
              <UserMinus className="h-4 w-4" />
              Remove from team
            </button>
          )}
        </div>,
        document.body
      )}
    </>
  );
};

/** What the server has just made, to copy and give to somebody. */
const ToShare: React.FC<{ id: string; label: string; value: string; copied: boolean; onCopy: () => void; copyTitle: string; children: React.ReactNode }> = ({ id, label, value, copied, onCopy, copyTitle, children }) => (
  <WindowCard>
    <div className="mb-4 flex items-start gap-3">
      <div className="flex-shrink-0 rounded-md border border-status-success-border bg-status-success-bg p-1.5">
        <CheckCircle2 className="h-4 w-4 text-status-success-text" aria-hidden="true" />
      </div>
      <p className="min-w-0">{children}</p>
    </div>
    <label htmlFor={id} className={WINDOW_LABEL}>{label}</label>
    <div className="flex flex-wrap gap-2">
      <input
        id={id}
        type="text"
        readOnly
        value={value}
        title={label}
        className={`${WINDOW_FIELD} !w-auto min-w-0 flex-1 basis-40 truncate !bg-surface2 font-mono`}
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button
        onClick={onCopy}
        title={copyTitle}
        className={`!min-h-[48px] ${copied ? 'bg-status-success-strong text-on-status-success-strong hover:brightness-100' : ''}`}
      >
        {copied ? <><Check className="h-4 w-4" />Copied!</> : <><Copy className="h-4 w-4" />Copy</>}
      </Button>
    </div>
  </WindowCard>
);

const serverSaid = (error: unknown, otherwise: string) =>
  (error as Error & { response?: { data?: { error?: string } } })?.response?.data?.error || otherwise;

export const ResetPasswordModal = ({
  userId,
  userLabel,
  onClose,
}: {
  userId: string;
  userLabel: string;
  onClose: () => void;
}) => {
  const [copied, setCopied] = useState(false);

  // INTERIM measure until a real self-service "forgot password" flow (with
  // email delivery) is built - see resetUserPassword's doc comment in
  // userService.ts. No confirmation prompt is needed before the request
  // itself since nothing destructive happens until the admin actually
  // shares this password - opening the modal already required an
  // explicit click on a clearly-labeled action.
  const resetMutation = useMutation({
    mutationFn: () => usersApi.resetPassword(userId),
  });

  React.useEffect(() => {
    resetMutation.mutate();
    // Fire exactly once when the modal opens - not on every re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const temporaryPassword = resetMutation.data?.data?.temporaryPassword;

  const copyPassword = async () => {
    if (!temporaryPassword) return;
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  return (
    <GlassWindow
      title={temporaryPassword ? 'Password reset' : resetMutation.isError ? "Couldn't reset password" : 'Reset password'}
      onClose={onClose}
      // It starts by itself: until there is an answer nothing closes it.
      saving={!temporaryPassword && !resetMutation.isError}
      footer={(temporaryPassword || resetMutation.isError) && <Button variant="secondary" onClick={onClose}>{temporaryPassword ? 'Done' : 'Close'}</Button>}
    >
      {temporaryPassword ? (
        <ToShare id="temp-password" label="Temporary password" value={temporaryPassword} copied={copied} onCopy={copyPassword} copyTitle="Copy temporary password to clipboard">
          Share this temporary password with {userLabel} - email sending isn't set up yet, so send it
          yourself (text, call, in person). It won't be shown again after you close this.
        </ToShare>
      ) : resetMutation.isError ? (
        <WindowProblem>{serverSaid(resetMutation.error, 'Something went wrong. Please try again.')}</WindowProblem>
      ) : (
        <WindowCard>Generating a new temporary password for {userLabel}...</WindowCard>
      )}
    </GlassWindow>
  );
};

/**
 * Change role: promote/demote between 'staff' and 'admin' (the task's
 * explicit scope - the owner role is never offered here, since this menu
 * item is hidden entirely for owner rows and updateUserMembership itself
 * refuses to assign/revoke 'owner' unless the caller is already an
 * owner). Backed by the existing PATCH /users/:id endpoint via
 * usersApi.update - no new backend call needed for this action.
 */
export const ChangeRoleModal = ({
  userId,
  userLabel,
  currentRole,
  onClose,
}: {
  userId: string;
  userLabel: string;
  currentRole: string;
  onClose: () => void;
}) => {
  const opensWith = currentRole === 'admin' ? 'admin' : 'staff';
  const [role, setRole] = useState(opensWith);
  const sendOnce = useSendOnce();
  const queryClient = useQueryClient();

  const updateMutation = useMutation({
    mutationFn: () => usersApi.update(userId, { role: role as any }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team-members'] });
      onClose();
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendOnce(() => updateMutation.mutateAsync());
  };

  return (
    <GlassWindow
      title={`Change role for ${userLabel}`}
      onClose={onClose}
      saving={updateMutation.isPending}
      dirty={role !== opensWith}
      onSubmit={handleSubmit}
      footer={
        <>
          <Button variant="secondary" disabled={updateMutation.isPending} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={updateMutation.isPending} disabled={role === currentRole}>
            {updateMutation.isPending ? 'Saving...' : 'Save'}
          </Button>
        </>
      }
    >
      <WindowCard>
        <label htmlFor="change-role" className={WINDOW_LABEL}>Role</label>
        <select id="change-role" value={role} onChange={e => setRole(e.target.value)} className={WINDOW_FIELD} title="Select a role">
          <option value="staff">Office Staff</option>
          <option value="admin">Admin</option>
        </select>
      </WindowCard>
      {updateMutation.isError && <WindowProblem>{serverSaid(updateMutation.error, 'Failed to change role. Please try again.')}</WindowProblem>}
    </GlassWindow>
  );
};

/**
 * Remove from team: revokes access entirely (deletes the
 * user_tenant_memberships row for this tenant only - the users row itself
 * always persists, since the same user may belong to other tenants, and
 * their row must remain for audit purposes even if not). Destructive and
 * hard to reverse (the removed user loses access on their very next
 * request that touches a requireRole-gated route - see
 * requireRole.ts), so this requires an explicit confirm step, unlike
 * Reset Password which needs no extra confirmation.
 */
export const RemoveUserModal = ({
  userId,
  userLabel,
  onClose,
}: {
  userId: string;
  userLabel: string;
  onClose: () => void;
}) => {
  const sendOnce = useSendOnce();
  const queryClient = useQueryClient();

  const removeMutation = useMutation({
    mutationFn: () => usersApi.remove(userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team-members'] });
      onClose();
    },
  });

  return (
    <Ask
      question={`Remove ${userLabel} from the team?`}
      no="Cancel"
      yes={removeMutation.isPending ? 'Removing...' : 'Remove'}
      loading={removeMutation.isPending}
      problem={removeMutation.isError ? serverSaid(removeMutation.error, 'Failed to remove this team member. Please try again.') : null}
      onNo={onClose}
      onYes={() => sendOnce(() => removeMutation.mutateAsync())}
    >
      They will immediately lose access to this school's data. Their user account itself is not deleted -
      only their access to this school - so they can be re-invited later if needed.
    </Ask>
  );
};

/**
 * Resend invite: for a user still in 'invited' status, regenerates and
 * shows a new invite link - same copy-link UI pattern as InviteModal's
 * success state below. Backed by usersApi.resendInvite, which UPDATEs the
 * existing membership row rather than attempting a fresh INSERT (see
 * resendInvite's doc comment in userService.ts) - this is also the fix
 * for the previously-reported bug where re-inviting an already-invited
 * email 500s on the user_tenant_memberships unique constraint.
 */
export const ResendInviteModal = ({
  userId,
  userLabel,
  onClose,
}: {
  userId: string;
  userLabel: string;
  onClose: () => void;
}) => {
  const [copied, setCopied] = useState(false);

  const resendMutation = useMutation({
    mutationFn: () => usersApi.resendInvite(userId),
  });

  React.useEffect(() => {
    resendMutation.mutate();
    // Fire exactly once when the modal opens - not on every re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const inviteLink = resendMutation.data?.data?.inviteLink;

  const copyLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  return (
    <GlassWindow
      title={inviteLink ? 'Invite resent' : resendMutation.isError ? "Couldn't resend invite" : 'Resend invite'}
      onClose={onClose}
      // It starts by itself: until there is an answer nothing closes it.
      saving={!inviteLink && !resendMutation.isError}
      footer={(inviteLink || resendMutation.isError) && <Button variant="secondary" onClick={onClose}>{inviteLink ? 'Done' : 'Close'}</Button>}
    >
      {inviteLink ? (
        <ToShare id="resend-invite-link" label="Invite link" value={inviteLink} copied={copied} onCopy={copyLink} copyTitle="Copy invite link to clipboard">
          Share this new link with {userLabel} - their previous invite link no longer works.
        </ToShare>
      ) : resendMutation.isError ? (
        <WindowProblem>{serverSaid(resendMutation.error, 'Something went wrong. Please try again.')}</WindowProblem>
      ) : (
        <WindowCard>Generating a new invite link for {userLabel}...</WindowCard>
      )}
    </GlassWindow>
  );
};

export const InviteModal = ({ onClose }: { onClose: () => void }) => {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('staff');
  const sendOnce = useSendOnce();
  // Only the owner adds admins (§72) - an admin can invite staff,
  // instructors and viewers.
  const { user: currentUser } = useAuth();
  const canInviteAdmin = currentUser?.role === 'owner';
  const queryClient = useQueryClient();
  // Automated email isn't built yet - the backend creates the invite (a
  // user row + token) and returns a real inviteLink, but nothing ever
  // sends it anywhere. Without showing it here, an admin has no way to
  // actually get the link to their teammate, so a successful invite must
  // keep the modal open and show it, not just close - see inviteLink below.
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const inviteMutation = useMutation({
    mutationFn: usersApi.invite,
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['team-members'] });
      // Reuse the backend's own inviteLink verbatim - never recomputed
      // here, so this always matches whatever FRONTEND_URL the backend
      // was actually configured with (see userController.ts's
      // inviteTeamMember).
      setInviteLink(response.data?.inviteLink ?? null);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    sendOnce(() => inviteMutation.mutateAsync({ email, role: role as any }));
  };

  const copyLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  return (
    <GlassWindow
      title={inviteLink ? 'Invite created' : 'Invite Team Member'}
      onClose={onClose}
      saving={inviteMutation.isPending}
      dirty={!inviteLink && (email !== '' || role !== 'staff')}
      onSubmit={handleSubmit}
      footer={
        inviteLink ? (
          <Button variant="secondary" onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={inviteMutation.isPending} onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={inviteMutation.isPending}>{inviteMutation.isPending ? 'Sending...' : 'Send Invite'}</Button>
          </>
        )
      }
    >
      {inviteLink ? (
        <ToShare id="invite-link" label="Invite link" value={inviteLink} copied={copied} onCopy={copyLink} copyTitle="Copy invite link to clipboard">
          Share this link with {email} - email sending isn't set up yet, so send it yourself
          (text, email, however you'd reach them).
        </ToShare>
      ) : (
        <WindowCard className="space-y-4">
          <div>
            <label htmlFor="invite-email" className={WINDOW_LABEL}>Email Address</label>
            <input
              id="invite-email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              className={WINDOW_FIELD}
              required
              placeholder="Enter email address"
              title="Email Address"
            />
          </div>
          <div>
            <label htmlFor="invite-role" className={WINDOW_LABEL}>Role</label>
            {/* 'owner' is intentionally NOT offered here. Ownership is the
                highest-privilege role (can grant/revoke other owners, is the
                only role that can never be fully removed from a tenant), so
                it's assigned only via an explicit role change made by an
                existing owner - never through the invite flow. Don't add it
                to this dropdown without reconsidering that boundary. */}
            <select
              id="invite-role"
              value={role}
              onChange={e => setRole(e.target.value)}
              className={WINDOW_FIELD}
              title="Select a role"
            >
              {canInviteAdmin && <option value="admin">Admin</option>}
              <option value="staff">Office Staff</option>
              <option value="instructor">Instructor</option>
              <option value="viewer">Viewer</option>
            </select>
            <p className="mt-1 text-sm">
              {role === 'instructor' && "Instructors can only view their own students and lessons."}
              {role === 'staff' && "Staff manage students, lessons and payments taken, but not users, settings, instructor pay, refunds or waivers."}
              {role === 'admin' && "Admins can do everything except change school settings and billing, or manage owners and admins."}
              {role === 'viewer' && "Viewers have read-only access to the school's data."}
            </p>
          </div>
        </WindowCard>
      )}
      {inviteMutation.isError && <WindowProblem>{serverSaid(inviteMutation.error, 'Failed to create the invite. Please try again.')}</WindowProblem>}
    </GlassWindow>
  );
};
