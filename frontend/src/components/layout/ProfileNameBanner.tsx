import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Info, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useSessionState } from '@/hooks/useSessionState';
import { hasFullName } from '@/utils/userDisplay';

/**
 * Gentle nudge for a signed-in user with no name on their account (an invite
 * accepted from an older link, for example). Disappears for good once a name
 * exists; "dismiss" hides it for the rest of this browser session only, so it
 * comes back at the next sign-in until they actually add a name. Not shown on
 * the profile page itself, where they are already doing exactly that.
 */
export const ProfileNameBanner: React.FC = () => {
  const { user } = useAuth();
  const location = useLocation();
  const [dismissed, setDismissed] = useSessionState<'yes' | 'no'>(
    `profile-name-banner-dismissed:${user?.id ?? 'anonymous'}`,
    'no',
    (value): value is 'yes' | 'no' => value === 'yes' || value === 'no'
  );

  if (!user || hasFullName(user) || dismissed === 'yes' || location.pathname === '/profile') {
    return null;
  }

  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-3 rounded-lg border max-lg:mr-16 border-status-info-border bg-status-info-bg px-4 py-3 text-sm text-status-info-text"
    >
      <Info className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
      <p className="flex-1">
        Add your name so your team can recognize you.{' '}
        {/* An instructor's profile has the name in a window, which this opens. */}
        <Link to={user.role === 'instructor' ? '/my/profile#name-and-password' : '/profile'} className="font-medium underline underline-offset-2">
          Go to My profile
        </Link>
      </p>
      <button
        type="button"
        onClick={() => setDismissed('yes')}
        className="-m-3.5 grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-black/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-label="Dismiss"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};
