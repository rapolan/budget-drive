import React from 'react';
import { Link } from 'react-router-dom';
import { LogOut, Moon, Palette, Sun, UserCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { getDisplayName, hasFullName } from '@/utils/userDisplay';
import { profilePathForRole } from '@/utils/roleRouting';
import { opensElsewhere } from './useReturnFocus';
import { rowClasses } from './navStyles';

/**
 * Who is signed in. Everything comes from the auth context, never localStorage
 * and never a hard-coded name.
 */
export const AccountName: React.FC<{ id?: string; children?: React.ReactNode }> = ({ id, children }) => {
  const { user } = useAuth();
  return (
    <div className="min-w-0 px-3 py-2">
      <p id={id} className="truncate text-[15px] font-semibold text-tx-primary">
        {getDisplayName(user)}
      </p>
      {hasFullName(user) && user?.email && <p className="truncate text-[13px] text-tx-secondary">{user.email}</p>}
      {children}
    </div>
  );
};

interface ItemsProps {
  /** 'menuitem' in the rail's account menu; plain links and buttons in the sheet. */
  role?: 'menuitem';
  /** Closes the menu. `returnFocus` is false where the page moves the focus itself. */
  onChoose: (returnFocus: boolean) => void;
}

const icon = { className: 'h-5 w-5 shrink-0', strokeWidth: 1.9, 'aria-hidden': true } as const;

export const ProfileLinks: React.FC<ItemsProps> = ({ role, onChoose }) => {
  const profile = profilePathForRole(useAuth().user?.role);
  return (
  <>
    <Link to={profile} role={role} onClick={(e) => opensElsewhere(e) || onChoose(true)} className={rowClasses()}>
      <UserCircle {...icon} />
      My profile
    </Link>
    {/* /profile puts the focus on the My look card (ProfileRoute in App.tsx); an instructor's opens its window. */}
    <Link to={`${profile}#my-look`} role={role} onClick={(e) => opensElsewhere(e) || onChoose(false)} className={rowClasses()}>
      <Palette {...icon} />
      My look
    </Link>
  </>
  );
};

/** The same setting as Light and Dark in My look. The menu stays open, so it can be put back. */
export const ThemeSwitch: React.FC<Pick<ItemsProps, 'role'>> = ({ role }) => {
  const { theme, toggleTheme } = useTheme();
  const Icon = theme === 'dark' ? Sun : Moon;
  return (
    <button type="button" role={role} onClick={toggleTheme} className={rowClasses()}>
      <Icon {...icon} />
      {theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
    </button>
  );
};

export const LogOutButton: React.FC<ItemsProps> = ({ role, onChoose }) => {
  const { logout } = useAuth();
  return (
    <button
      type="button"
      role={role}
      onClick={() => {
        onChoose(false);
        logout();
      }}
      className={`${rowClasses()} hover:!bg-status-danger-bg hover:!text-status-danger-text`}
    >
      <LogOut {...icon} />
      Log out
    </button>
  );
};
