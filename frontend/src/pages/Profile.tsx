import React from 'react';
import { PageHeader } from '@/components/common';
import { DetailsForm, PasswordForm } from '@/components/profile/AccountForms';
import { MyLookCard } from '@/components/profile/MyLookCard';
import { useAuth } from '@/contexts/AuthContext';

/**
 * "My profile" - the signed-in user's own account, for every role but the
 * instructor, whose own page (/my/profile) has the same forms in a window.
 * Edits the user's name and phone and changes their password. Email, role and
 * school are shown read-only.
 */
export const ProfilePage: React.FC = () => {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="My profile" subtitle="Your sign-in account." />
      <DetailsForm />
      <MyLookCard />
      <PasswordForm />
    </div>
  );
};
