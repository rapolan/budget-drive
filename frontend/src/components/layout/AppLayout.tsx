import React, { ReactNode, useState } from 'react';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { PageGlow } from './PageGlow';
import { ProfileNameBanner } from './ProfileNameBanner';

interface AppLayoutProps {
  children: ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    // One scroll area: the shell is fixed to the visible screen (not
    // h-screen/100vh, which is taller than the screen on phones), so only
    // <main> scrolls. See docs/ARCHITECTURE.md section 63. The top offset
    // is the staging TEST banner's height (0 in production, section 88).
    <div className="fixed inset-0 top-[var(--env-banner-h,0px)] flex overflow-hidden bg-appbg">
      <PageGlow />
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex flex-1 flex-col overflow-hidden">
        <Header onMenuClick={() => setSidebarOpen(true)} />
        <main className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <ProfileNameBanner />
          {children}
        </main>
      </div>
    </div>
  );
};
