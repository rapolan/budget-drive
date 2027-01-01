import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { Car, Lock, Eye, EyeOff, AlertCircle, CheckCircle2, User } from 'lucide-react';
import { authApi } from '@/api/auth';
import { useAuth } from '@/contexts/AuthContext';
import { AppName } from '@/components/common/AppName';
import { AuthPageShell, GlassInput } from '@/components/common';
import { Button } from '@/components/common/Button';

const NAME_MAX_LENGTH = 100;

export const AcceptInvitePage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const { user, isLoading: authLoading, logout } = useAuth();

  const [fullName, setFullName] = useState('');
  const [inviteEmail, setInviteEmail] = useState<string | null>(null);
  // true: this invite is for an account that already exists (sign in to join);
  // false/null: a brand-new invitee who sets a password here.
  const [existingAccount, setExistingAccount] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Look up what this invite is for. For a brand-new invitee also pre-fill a
  // name already on file. A failed lookup is not an error here - the form
  // still works and submitting reports an invalid/expired link itself.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    authApi
      .getInviteInfo(token)
      .then((response) => {
        if (cancelled || !response.success || !response.data) return;
        setInviteEmail(response.data.email);
        setExistingAccount(response.data.existingAccount);
        const existingName = response.data.fullName;
        if (existingName) setFullName((current) => current || existingName);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Existing account: the password is never used. The signed-in session
  // proves it is really that account (the server checks it matches).
  const handleJoin = async () => {
    if (!token) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await authApi.acceptInvite(token);
      setSuccess(true);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to accept invite. The link may be invalid or expired.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError('This invite link is missing its token. Ask for a new invite.');
      return;
    }
    if (!fullName.trim()) {
      setError('Please enter your full name');
      return;
    }
    if (!password) {
      setError('Please enter a password');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setIsSubmitting(true);
    try {
      await authApi.acceptInvite(token, password, fullName.trim());
      setSuccess(true);
      setTimeout(() => navigate('/login'), 2000);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to accept invite. The link may be invalid or expired.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthPageShell>
      <div className="text-center mb-7">
        <div className="inline-flex items-center justify-center w-14 h-14 bg-accent-soft rounded-2xl shadow-lg mb-4">
          <Car className="h-7 w-7 text-primary" />
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-tx-primary">Accept Invite</h1>
        <p className="text-tx-secondary mt-1 text-sm">
          {existingAccount
            ? 'You already have an account'
            : 'Tell us your name and set a password to activate your account'}
        </p>
      </div>

      {success && existingAccount ? (
        <div className="bg-status-success-bg border border-status-success-border rounded-xl p-4 flex items-start gap-3">
          <CheckCircle2 className="h-5 w-5 text-status-success-text flex-shrink-0 mt-0.5" />
          <p className="text-sm text-status-success-text">
            You've joined this school.{' '}
            <Link to="/" className="font-medium underline">
              Go to your dashboard
            </Link>
          </p>
        </div>
      ) : existingAccount ? (
        <div className="space-y-4">
          {error && (
            <div className="bg-status-danger-bg border border-status-danger-border rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-status-danger-text flex-shrink-0 mt-0.5" />
              <p className="text-sm text-status-danger-text">{error}</p>
            </div>
          )}

          {inviteEmail && (
            <p className="text-sm text-tx-secondary">
              This invite is for <span className="font-medium text-tx-primary break-all">{inviteEmail}</span>
            </p>
          )}

          {authLoading ? null : !user ? (
            <>
              <p className="text-sm text-tx-secondary">You already have an account. Sign in to join this school.</p>
              <Button
                type="button"
                onClick={() => navigate('/login', { state: { from: location } })}
                className="w-full"
              >
                Sign in to join
              </Button>
            </>
          ) : inviteEmail && user.email.toLowerCase() !== inviteEmail.toLowerCase() ? (
            <>
              <p className="text-sm text-tx-secondary">
                You're signed in as <span className="font-medium text-tx-primary break-all">{user.email}</span>, but this
                invite was sent to a different account. Sign out, then sign in with the invited email.
              </p>
              <Button variant="secondary" onClick={() => logout()} className="w-full">
                Sign out
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm text-tx-secondary">
                You're signed in as <span className="font-medium text-tx-primary break-all">{user.email}</span>. Join this
                school with this account.
              </p>
              <Button
                type="button"
                onClick={handleJoin}
                disabled={isSubmitting}
                className="w-full"
              >
                {isSubmitting ? 'Joining...' : 'Join this school'}
              </Button>
            </>
          )}
        </div>
      ) : success ? (
        <div className="bg-status-success-bg border border-status-success-border rounded-xl p-4 flex items-start gap-3">
          <CheckCircle2 className="h-5 w-5 text-status-success-text flex-shrink-0 mt-0.5" />
          <p className="text-sm text-status-success-text">Invite accepted. Redirecting to login...</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="bg-status-danger-bg border border-status-danger-border rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-status-danger-text flex-shrink-0 mt-0.5" />
              <p className="text-sm text-status-danger-text">{error}</p>
            </div>
          )}

          {!token && (
            <div className="bg-status-warning-bg border border-status-warning-border rounded-xl p-4 flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-status-warning-text flex-shrink-0 mt-0.5" />
              <p className="text-sm text-status-warning-text">
                No invite token found in this link. Make sure you used the exact link from your invite.
              </p>
            </div>
          )}

          {inviteEmail && (
            <p className="text-sm text-tx-secondary">
              Joining as <span className="font-medium text-tx-primary break-all">{inviteEmail}</span>
            </p>
          )}

          <GlassInput
            label="Your full name"
            id="fullName"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="First and last name"
            autoComplete="name"
            maxLength={NAME_MAX_LENGTH}
            required
            icon={<User className="h-5 w-5" />}
            disabled={isSubmitting}
          />

          <GlassInput
            label="Password"
            id="password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Choose a password"
            autoComplete="new-password"
            icon={<Lock className="h-5 w-5" />}
            disabled={isSubmitting}
            trailing={
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="-mr-3 flex h-11 w-11 items-center justify-center rounded-full text-tx-secondary hover:text-tx-primary"
                tabIndex={-1}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            }
          />

          <GlassInput
            label="Confirm Password"
            id="confirmPassword"
            type={showPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your password"
            autoComplete="new-password"
            icon={<Lock className="h-5 w-5" />}
            disabled={isSubmitting}
          />

          <Button
            type="submit"
            disabled={isSubmitting || !token}
            className="w-full"
          >
            {isSubmitting ? 'Activating...' : 'Activate Account'}
          </Button>
        </form>
      )}

      <div className="mt-6 text-center">
        <p className="text-sm text-tx-muted">
          Already have an account?{' '}
          <Link to="/login" className="text-primary hover:text-primary font-medium">
            Sign in
          </Link>
        </p>
      </div>

      <AppName />
    </AuthPageShell>
  );
};
