import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { getDisplayName, getInitials } from '@/utils/userDisplay';
import { schoolName, type FrameNav } from './nav';
import { GroupedLinks, type Waiting } from './NavLinks';
import { AccountName, LogOutButton, ProfileLinks, ThemeSwitch } from './AccountItems';
import { opensElsewhere, useReturnFocus } from './useReturnFocus';

/**
 * Below 1024px: the round avatar at the top right of the page. It scrolls away
 * with the title, so it never lies over what is being read.
 */
export const AccountButton: React.FC<{ nav: FrameNav; waiting: Waiting }> = ({ nav, waiting }) => {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const { buttonRef, focusButton, focusAfterPageChange } = useReturnFocus('account');

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(true)}
        className="frame-avatar glass absolute top-6 z-[1] flex h-[46px] w-[46px] items-center justify-center rounded-full text-sm font-semibold text-tx-primary !shadow-[var(--card-shadow)] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary print:hidden"
        aria-label={waiting.count ? `Account menu, ${waiting.count} ${waiting.label}` : 'Account menu'}
        title={getDisplayName(user)}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span aria-hidden="true">{getInitials(user)}</span>
        {waiting.count > 0 && (
          <span data-testid="waiting-dot" className="absolute right-0 top-0 h-3 w-3 rounded-full bg-primary ring-2 ring-surface" aria-hidden="true" />
        )}
      </button>
      {open && (
        <Sheet
          nav={nav}
          waiting={waiting}
          onClose={() => {
            setOpen(false);
            focusButton();
          }}
          onChoose={(returnFocus) => {
            setOpen(false);
            if (returnFocus) focusAfterPageChange();
          }}
        />
      )}
    </>
  );
};

interface SheetProps {
  nav: FrameNav;
  waiting: Waiting;
  onClose: () => void;
  onChoose: (returnFocus: boolean) => void;
}

const Sheet: React.FC<SheetProps> = ({ nav, waiting, onClose, onChoose }) => {
  const { settings, tenant, tenantType } = useTenant();
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => sheetRef.current?.focus(), []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    // Tab goes round inside the sheet.
    const stops = [...(sheetRef.current?.querySelectorAll<HTMLElement>('a, button') ?? [])];
    const [first, last] = [stops[0], stops[stops.length - 1]];
    const at = document.activeElement;
    if (event.shiftKey ? at === first || at === sheetRef.current : at === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center print:hidden" onKeyDown={onKeyDown}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} data-testid="sheet-backdrop" />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="Account and more pages"
        tabIndex={-1}
        className="frame-sheet relative max-h-[90vh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-[26px] bg-surface p-3 shadow-[0_-12px_32px_rgba(11,18,32,0.14)] focus:outline-none supports-[height:100dvh]:max-h-[90dvh]"
      >
        <div className="flex items-start justify-between gap-2">
          <AccountName>
            <p className="truncate text-[13px] text-tx-secondary">{schoolName(settings, tenant, tenantType)}</p>
          </AccountName>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-tx-secondary hover:bg-surface2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <ProfileLinks onChoose={onChoose} />
        <ThemeSwitch />
        <GroupedLinks groups={nav.rest} waiting={waiting} onChoose={(e) => opensElsewhere(e) || onChoose(true)} />
        <div className="mt-3 border-t border-edge pt-3">
          <LogOutButton onChoose={onChoose} />
        </div>
      </div>
    </div>
  );
};
