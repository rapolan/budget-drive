import React, { useId, useRef, useState } from 'react';
import { useInRouterContext } from 'react-router-dom';
import { BackPlaces } from '@/components/common/BackPlaces';
import { FloatingCard, FloatingCardClose, OverThePage } from '@/components/common/FloatingCard';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { arrowsGoThrough } from '@/utils/arrowKeys';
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
        className="frame-avatar glass absolute z-[1] flex h-[46px] w-[46px] items-center justify-center rounded-full text-sm font-semibold text-tx-primary !shadow-[var(--card-shadow)] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary print:hidden"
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
          buttonRef={buttonRef}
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
  /** The avatar: the focus goes back to it. */
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onChoose: (returnFocus: boolean) => void;
}

/** The glass menu of a phone (docs/ARCHITECTURE.md §126), with the same rows as the rail's menus. */
const Sheet: React.FC<SheetProps> = ({ nav, waiting, buttonRef, onClose, onChoose }) => {
  const { settings, tenant, tenantType } = useTenant();
  const panelId = useId();
  const never = useRef(false);
  const back = useRef(onClose);
  back.current = onClose;
  const inRouter = useInRouterContext();

  return (
    <OverThePage>
      {inRouter && <BackPlaces places={1} held={never} back={back} />}
      <FloatingCard
        label="Account and more pages"
        panelId={panelId}
        fallbackRef={buttonRef}
        close={onClose}
        onArrows={arrowsGoThrough('a[href], button')}
        header={
          <div className="flex shrink-0 items-start justify-between gap-2 p-3">
            <AccountName>
              <p className="truncate text-sm text-tx-secondary">{schoolName(settings, tenant, tenantType)}</p>
            </AccountName>
            <FloatingCardClose onClick={onClose} />
          </div>
        }
      >
        <div className={CARD}>
          <ProfileLinks onChoose={onChoose} />
          <ThemeSwitch />
        </div>
        <GroupedLinks card={CARD} groups={nav.rest} waiting={waiting} onChoose={(e) => opensElsewhere(e) || onChoose(true)} />
        <div className={CARD}>
          <LogOutButton onChoose={onChoose} />
        </div>
      </FloatingCard>
    </OverThePage>
  );
};

const CARD = 'menu-card rounded-[20px] p-1 shadow-sm';
