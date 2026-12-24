import React from 'react';
import { useKeyboardOpen } from '@/hooks/useKeyboardOpen';
import type { FrameNav } from './nav';
import { TileLinks, type Waiting } from './NavLinks';

interface BottomBarProps {
  nav: FrameNav;
  waiting: Waiting;
  /** Absent for the roles that can't book. */
  onBook?: () => void;
  bookRef: React.Ref<HTMLButtonElement>;
}

/**
 * The floating glass bar below 1024px (docs/ARCHITECTURE.md section 103).
 * Below z-50, so every dialog, sheet and toast lies over it.
 */
export const BottomBar: React.FC<BottomBarProps> = ({ nav, waiting, onBook, bookRef }) => {
  if (useKeyboardOpen()) return null;
  return (
    <div className="frame-bar glass absolute z-30 flex h-[68px] items-center gap-1 rounded-[34px] p-1.5 print:hidden">
      <nav aria-label="Main" className="flex min-w-0 flex-1">
        <TileLinks items={nav.main} place="bar" waiting={waiting} />
      </nav>
      {onBook && (
        <button
          ref={bookRef}
          type="button"
          onClick={onBook}
          className="h-[54px] w-[77px] shrink-0 rounded-[27px] bg-action text-[15px] font-semibold text-on-action transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        >
          Book
        </button>
      )}
    </div>
  );
};
