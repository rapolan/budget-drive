import React, { ReactNode, useRef, useState } from 'react';
import { ModalShell } from '@/components/common/ModalShell';
import { SmartBookingForm } from '@/components/scheduling/SmartBookingForm';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { useApprovalsCount } from '@/hooks/useApprovalsCount';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { AccountButton } from './AccountSheet';
import { BottomBar } from './BottomBar';
import { NavRail } from './NavRail';
import { PageGlow } from './PageGlow';
import { PageFrameProvider, usePageFrame } from './pageFrame';
import { ProfileNameBanner } from './ProfileNameBanner';
import { frameNav, isOffice } from './nav';

interface AppLayoutProps {
  children: ReactNode;
}

/**
 * The frame around every signed-in page (docs/ARCHITECTURE.md section 103): a
 * glass rail from 1024px (Tailwind's lg), a glass bar and an avatar below it.
 * Only one of the two is ever on the page, so nothing is there twice for a
 * keyboard or a screen reader. <main> keeps its place in both, so turning a
 * tablet doesn't restart the page.
 */
export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const { user } = useAuth();
  const { settings, tenantType } = useTenant();
  const wide = useMediaQuery('(min-width: 1024px)');
  const office = isOffice(user?.role);
  const waiting = useApprovalsCount(office);
  const nav = frameNav({ role: user?.role, tenantType, settings }, wide ? 'rail' : 'bar');

  const { frame, setSlot, ownBar, ownCorner } = usePageFrame();

  const [booking, setBooking] = useState(false);
  const bookRef = useRef<HTMLButtonElement>(null);
  const endBooking = () => {
    setBooking(false);
    bookRef.current?.focus();
  };

  return (
    // One scroll area: the shell is fixed to the visible screen (not
    // h-screen/100vh, which is taller than the screen on phones), so only
    // <main> scrolls. See docs/ARCHITECTURE.md section 63. The top offset
    // is the staging TEST banner's height (0 in production, section 88).
    <div className="fixed inset-0 top-[var(--env-banner-h,0px)] flex overflow-hidden bg-appbg">
      <PageGlow />
      {wide && <NavRail nav={nav} waiting={waiting} />}
      <main className="frame-main relative min-w-0 flex-1 overflow-y-auto overscroll-contain">
        {!wide && !ownCorner && <AccountButton nav={nav} waiting={waiting} />}
        <ProfileNameBanner />
        <PageFrameProvider value={frame}>{children}</PageFrameProvider>
      </main>
      <div ref={setSlot} className="contents" />
      {!wide && !ownBar && (
        <BottomBar nav={nav} waiting={waiting} onBook={office ? () => setBooking(true) : undefined} bookRef={bookRef} />
      )}
      {booking && (
        <ModalShell maxWidth="max-w-3xl">
          {/* The form refreshes the lesson, student and availability lists itself. */}
          <SmartBookingForm onBookingComplete={endBooking} onCancel={endBooking} fallbackRef={bookRef} />
        </ModalShell>
      )}
    </div>
  );
};
