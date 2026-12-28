import React, { useId, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Building2, Menu, User } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { getDisplayName, getInitials } from '@/utils/userDisplay';
import { schoolName, type FrameNav } from './nav';
import { GroupedLinks, TileLinks, type Waiting } from './NavLinks';
import { tileClasses } from './navStyles';
import { AccountName, LogOutButton, ProfileLinks, ThemeSwitch } from './AccountItems';
import { opensElsewhere, useReturnFocus } from './useReturnFocus';
import { usePopover } from './usePopover';

/** The floating glass menu at 1024px and up (docs/ARCHITECTURE.md section 103). */
export const NavRail: React.FC<{ nav: FrameNav; waiting: Waiting }> = ({ nav, waiting }) => {
  const { pathname } = useLocation();
  const [open, setOpen] = useState<'more' | 'account' | null>(null);
  const moreId = useId();
  const moreButton = useReturnFocus('more');
  const morePanel = usePopover<HTMLElement>(open === 'more', () => setOpen(null), moreButton.buttonRef);
  const inMore = nav.rest.some((group) => group.items.some((item) => item.href === pathname));

  return (
    // The glass is a layer of its own: a blurred element can't hold the panels
    // that open beside it (they would be placed and blurred inside it).
    <div className="absolute bottom-4 left-4 top-[calc(16px+var(--page-safe-top,0px))] z-30 w-[104px] print:hidden">
      <div className="glass absolute inset-0 rounded-[26px]" aria-hidden="true" />
      <div className="relative flex h-full flex-col items-center gap-2 px-[9px] py-[11px]">
        {/* Only this list scrolls on a short screen; the avatar stays. */}
        <nav aria-label="Main" className="scrollbar-none flex min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto overscroll-contain rounded-[18px]">
          <TileLinks items={nav.main} place="rail" waiting={waiting} />
          {nav.rest.length > 0 && (
            <button
              ref={moreButton.buttonRef}
              type="button"
              onClick={() => setOpen(open === 'more' ? null : 'more')}
              aria-expanded={open === 'more'}
              aria-controls={open === 'more' ? moreId : undefined}
              aria-current={inMore ? 'true' : undefined}
              className={tileClasses('rail', inMore || open === 'more')}
            >
              <Menu className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
              More
            </button>
          )}
        </nav>
        <AccountMenu open={open === 'account'} setOpen={(next) => setOpen(next ? 'account' : null)} />
      </div>

      {open === 'more' && (
        <nav
          ref={morePanel}
          id={moreId}
          aria-label="More pages"
          className="glass absolute left-full top-0 ml-3 max-h-full w-[300px] overflow-y-auto overscroll-contain rounded-[26px] p-3"
        >
          <School />
          <GroupedLinks
            groups={nav.rest}
            waiting={waiting}
            onChoose={(e) => {
              if (opensElsewhere(e)) return;
              setOpen(null);
              moreButton.focusAfterPageChange();
            }}
          />
        </nav>
      )}
    </div>
  );
};

const School: React.FC = () => {
  const { settings, tenant, tenantType } = useTenant();
  const Icon = tenantType === 'school' ? Building2 : User;
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-accent-soft">
        {settings?.logoUrl ? (
          <img src={settings.logoUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
        )}
      </span>
      <div className="min-w-0">
        <p className="truncate text-[15px] font-semibold text-tx-primary">{schoolName(settings, tenant, tenantType)}</p>
        <p className="text-[13px] text-tx-secondary">{tenantType === 'independent' ? 'Independent Instructor' : 'Driving School'}</p>
      </div>
    </div>
  );
};

const AccountMenu: React.FC<{ open: boolean; setOpen: (open: boolean) => void }> = ({ open, setOpen }) => {
  const { user } = useAuth();
  const { buttonRef, focusAfterPageChange } = useReturnFocus('account');
  const menuRef = usePopover<HTMLDivElement>(open, () => setOpen(false), buttonRef);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  };
  const onChoose = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) focusAfterPageChange();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-primary transition hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-label="Account menu"
        title={getDisplayName(user)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span aria-hidden="true">{getInitials(user)}</span>
      </button>
      {open && (
        // Beside the avatar, growing upward from the bottom of the rail.
        <div className="glass absolute bottom-0 left-full ml-3 max-h-full w-72 overflow-y-auto overscroll-contain rounded-[26px] p-3">
          <AccountName />
          <div ref={menuRef} role="menu" tabIndex={-1} aria-label="Account" onKeyDown={onKeyDown} className="mt-1">
            <ProfileLinks role="menuitem" onChoose={onChoose} />
            <ThemeSwitch role="menuitem" />
            <LogOutButton role="menuitem" onChoose={onChoose} />
          </div>
        </div>
      )}
    </>
  );
};
