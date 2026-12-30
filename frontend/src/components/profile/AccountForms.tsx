import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import { authApi } from '@/api/auth';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { Button } from '@/components/common/Button';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { useFormPart } from '@/hooks/useFormDialog';
import { apiErrorMessage } from '@/utils/apiErrorMessage';

const NAME_MAX_LENGTH = 100;
const PHONE_MAX_LENGTH = 20;
const MIN_PASSWORD_LENGTH = 8;

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  staff: 'Staff',
  instructor: 'Instructor',
  viewer: 'Viewer',
};

interface Dress {
  form: string;
  heading: 'h2' | 'h3';
  headingClass: string;
  label: string;
  input: string;
  term: string;
  small: string;
}
/** On the page /profile, and in a window over the instructor's Profile. The forms are the same. */
const ON_PAGE: Dress = {
  form: 'page-card space-y-4 p-4 sm:p-6',
  heading: 'h2',
  headingClass: 'text-sm font-semibold text-tx-primary',
  label: 'mb-1 block text-sm font-medium text-tx-secondary',
  input:
    'block w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-sm text-tx-primary placeholder-tx-muted focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60',
  term: 'text-xs font-medium uppercase tracking-wide text-tx-muted',
  small: 'text-xs text-tx-muted',
};
const IN_WINDOW: Dress = {
  form: 'window-card space-y-4 rounded-[22px] p-4',
  heading: 'h3',
  headingClass: 'text-base font-semibold text-tx-primary',
  label: WINDOW_LABEL,
  input: WINDOW_FIELD,
  term: 'text-[0.9375rem] leading-5 text-tx-secondary',
  small: 'text-[0.9375rem] leading-5 text-tx-secondary',
};

interface FormProps {
  inWindow?: boolean;
}

const Notice: React.FC<{ tone: 'success' | 'danger'; children: React.ReactNode }> = ({ tone, children }) => (
  <div
    role={tone === 'danger' ? 'alert' : 'status'}
    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
      tone === 'success'
        ? 'border-status-success-border bg-status-success-bg text-status-success-text'
        : 'border-status-danger-border bg-status-danger-bg text-status-danger-text'
    }`}
  >
    {tone === 'success' ? (
      <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
    ) : (
      <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
    )}
    <span>{children}</span>
  </div>
);

const ReadOnlyField: React.FC<{ label: string; value: string; dress: Dress }> = ({ label, value, dress }) => (
  <div>
    <dt className={dress.term}>{label}</dt>
    <dd className={`mt-1 break-words text-tx-primary ${dress === ON_PAGE ? 'text-sm' : 'text-base'}`}>{value || '-'}</dd>
  </div>
);

/** The name and phone of the sign-in (PATCH /auth/me). Email, role and school are changed by an admin, never by the user themselves. */
export const DetailsForm: React.FC<FormProps> = ({ inWindow }) => {
  const dress = inWindow ? IN_WINDOW : ON_PAGE;
  const { user, refreshUser } = useAuth();
  const { settings, tenant } = useTenant();

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);

  // Keep the form in step with the account once the auth context refreshes.
  useEffect(() => {
    setFullName(user?.fullName ?? '');
    setPhone(user?.phone ?? '');
  }, [user?.fullName, user?.phone]);

  const saveProfile = useMutation({
    mutationFn: () => authApi.updateProfile({ fullName: fullName.trim(), phone: phone.trim() || null }),
    onSuccess: async () => {
      setProfileError(null);
      setProfileSaved(true);
      // Refresh the shared auth state so the header avatar/name update at once.
      await refreshUser();
    },
    onError: (err) => {
      setProfileSaved(false);
      setProfileError(apiErrorMessage(err, 'Could not save your profile. Please try again.'));
    },
  });
  // Compared as it is saved: a space at the end is nothing to lose.
  useFormPart({
    dirty: fullName.trim() !== (user?.fullName ?? '').trim() || phone.trim() !== (user?.phone ?? '').trim(),
    saving: saveProfile.isPending,
  });

  const onSubmitProfile = (event: React.FormEvent) => {
    event.preventDefault();
    setProfileSaved(false);
    if (!fullName.trim()) {
      setProfileError('Please enter your full name.');
      return;
    }
    setProfileError(null);
    saveProfile.mutate();
  };

  if (!user) return null;
  const schoolName = settings?.businessName || tenant?.businessName || '';

  return (
    <form onSubmit={onSubmitProfile} className={dress.form} noValidate>
      <dress.heading className={dress.headingClass}>Your details</dress.heading>

      <div>
        <label htmlFor="profile-full-name" className={dress.label}>
          Full name
        </label>
        <input
          id="profile-full-name"
          type="text"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          maxLength={NAME_MAX_LENGTH}
          autoComplete="name"
          className={dress.input}
        />
      </div>

      <div>
        <label htmlFor="profile-phone" className={dress.label}>
          Phone
        </label>
        <input
          id="profile-phone"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          maxLength={PHONE_MAX_LENGTH}
          autoComplete="tel"
          className={dress.input}
        />
      </div>

      <dl className={`grid grid-cols-1 gap-4 border-t border-edge pt-4 ${inWindow ? '' : 'sm:grid-cols-3'}`}>
        <ReadOnlyField label="Email" value={user.email} dress={dress} />
        <ReadOnlyField label="Role" value={ROLE_LABELS[user.role] ?? user.role} dress={dress} />
        <ReadOnlyField label="School" value={schoolName} dress={dress} />
      </dl>
      <p className={dress.small}>Ask your school's owner or admin to change your email or role.</p>

      {profileError && <Notice tone="danger">{profileError}</Notice>}
      {profileSaved && <Notice tone="success">Profile saved.</Notice>}

      <Button type="submit" loading={saveProfile.isPending}>
        Save changes
      </Button>
    </form>
  );
};

/** A new password for the sign-in (POST /auth/change-password). Every other device is signed out; this one stays. */
export const PasswordForm: React.FC<FormProps> = ({ inWindow }) => {
  const dress = inWindow ? IN_WINDOW : ON_PAGE;
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordChanged, setPasswordChanged] = useState(false);

  const changePassword = useMutation({
    mutationFn: () => authApi.changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setPasswordError(null);
      setPasswordChanged(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    },
    onError: (err) => {
      setPasswordChanged(false);
      setPasswordError(apiErrorMessage(err, 'Could not change your password. Please try again.'));
    },
  });
  useFormPart({ dirty: Boolean(currentPassword || newPassword || confirmPassword), saving: changePassword.isPending });

  const onSubmitPassword = (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordChanged(false);
    if (!currentPassword || !newPassword) {
      setPasswordError('Please fill in your current and new password.');
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(`Your new password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('The new passwords do not match.');
      return;
    }
    setPasswordError(null);
    changePassword.mutate();
  };

  return (
    <form onSubmit={onSubmitPassword} className={dress.form} noValidate>
      <dress.heading className={dress.headingClass}>Change password</dress.heading>

      <div>
        <label htmlFor="profile-current-password" className={dress.label}>
          Current password
        </label>
        <input
          id="profile-current-password"
          type="password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          autoComplete="current-password"
          className={dress.input}
        />
      </div>

      <div>
        <label htmlFor="profile-new-password" className={dress.label}>
          New password
        </label>
        <input
          id="profile-new-password"
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          autoComplete="new-password"
          className={dress.input}
        />
        <p className={`mt-1 ${dress.small}`}>At least {MIN_PASSWORD_LENGTH} characters.</p>
      </div>

      <div>
        <label htmlFor="profile-confirm-password" className={dress.label}>
          Confirm new password
        </label>
        <input
          id="profile-confirm-password"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          autoComplete="new-password"
          className={dress.input}
        />
      </div>

      {passwordError && <Notice tone="danger">{passwordError}</Notice>}
      {passwordChanged && <Notice tone="success">Password changed.</Notice>}

      <Button type="submit" loading={changePassword.isPending}>
        Change password
      </Button>
    </form>
  );
};
