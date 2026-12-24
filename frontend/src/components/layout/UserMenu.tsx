import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LogOut, Palette, UserCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { getDisplayName, getInitials, hasFullName } from '@/utils/userDisplay';

/**
 * The round avatar in the header (the signed-in user's initials) and the
 * small menu it opens: My profile, My look, Log out. Shared by the admin/staff and
 * the instructor layouts via Header. Everything shown comes from the auth
 * context - never localStorage and never a hard-coded name.
 */
export const UserMenu: React.FC = () => {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const displayName = getDisplayName(user);
  const named = hasFullName(user);

  return (
    <div ref={containerRef} className="relative flex items-center gap-2 sm:gap-3">
      {/* Name + email beside the avatar on wider screens (the menu repeats
          them for phone width, where this block is hidden). */}
      <div className="hidden sm:block text-right max-w-[14rem]">
        <p className="truncate text-sm font-medium text-tx-primary">{displayName}</p>
        {named && user?.email && <p className="truncate text-xs text-tx-muted">{user.email}</p>}
      </div>

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary hover:bg-primary/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors"
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span aria-hidden="true">{getInitials(user)}</span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Account"
          className="absolute right-0 top-full z-30 mt-2 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-edge bg-surface shadow-lg"
        >
          <div className="border-b border-edge px-4 py-3">
            <p className="truncate text-sm font-medium text-tx-primary">{displayName}</p>
            {named && user?.email && <p className="truncate text-xs text-tx-muted">{user.email}</p>}
          </div>
          <Link
            to="/profile"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 px-4 py-2.5 text-sm text-tx-secondary hover:bg-surface2 hover:text-tx-primary transition-colors"
          >
            <UserCircle className="h-4 w-4" />
            My profile
          </Link>
          <Link
            to="/profile#my-look"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 px-4 py-2.5 text-sm text-tx-secondary hover:bg-surface2 hover:text-tx-primary transition-colors"
          >
            <Palette className="h-4 w-4" />
            My look
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              logout();
            }}
            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-tx-secondary hover:bg-red-500/10 hover:text-red-500 transition-colors"
          >
            <LogOut className="h-4 w-4" />
            Log out
          </button>
        </div>
      )}
    </div>
  );
};
