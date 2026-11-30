import React from 'react';
import { Bell, Menu, Sun, Moon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTheme } from '@/contexts/ThemeContext';
import { UserMenu } from './UserMenu';

interface HeaderProps {
  onMenuClick?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ onMenuClick }) => {
  const { theme, toggleTheme } = useTheme();

  return (
    <header className="flex h-14 sm:h-16 items-center justify-between border-b border-edge bg-surface px-4 sm:px-6 sticky top-0 z-20 transition-colors">
      {/* Left — hamburger (mobile only) */}
      <button
        type="button"
        onClick={onMenuClick}
        className="rounded-md p-2 text-tx-secondary hover:bg-surface2 hover:text-tx-primary lg:hidden transition-colors"
        aria-label="Open menu"
      >
        <Menu className="h-6 w-6" />
      </button>

      {/* Right — theme toggle, notifications, user */}
      <div className="flex items-center gap-2 sm:gap-3 ml-auto">
        {/* Theme toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          className="rounded-full p-2 text-tx-secondary hover:bg-surface2 hover:text-tx-primary transition-colors"
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </button>

        {/* Notifications */}
        <Link
          to="/notifications"
          className="rounded-full p-2 text-tx-secondary hover:bg-surface2 hover:text-tx-primary transition-colors"
          aria-label="Notifications"
        >
          <Bell className="h-5 w-5" />
        </Link>

        {/* Signed-in user: avatar + menu (My profile, Log out) */}
        <UserMenu />
      </div>
    </header>
  );
};
