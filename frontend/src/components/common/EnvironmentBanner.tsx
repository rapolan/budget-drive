import React, { useLayoutEffect } from 'react';
import { isStagingBuild, withEnvTitle } from '@/config/appEnv';
import { useVisibleArea } from '@/hooks/useVisibleArea';

/**
 * The TEST banner (feat/staging-env). Staging build only
 * (VITE_APP_ENV=staging): a fixed strip across the top of every page,
 * login included, so no one mistakes the practice copy for the live one.
 * Production renders nothing.
 *
 * It reserves its own height through --env-banner-h, which the fixed app
 * shells (AppLayout, InstructorLayout) and the page body
 * (index.css) use as their top offset. Unset in production, so they sit at
 * 0 exactly as before.
 *
 * On an iPhone that opened the app from its home screen the clock lies over the
 * page: the banner's color goes up behind it and its words stand below it. That
 * strip is part of its height, so nothing below it keeps clear of it again
 * (--page-safe-top), and the page starts close under it (--page-top,
 * docs/ARCHITECTURE.md section 129).
 */
const BANNER_HEIGHT = 'calc(1.75rem + env(safe-area-inset-top, 0px))';

export const EnvironmentBanner: React.FC = () => {
  const staging = isStagingBuild();
  // With the keyboard open iOS moves the page up; the banner goes along, with its color above it.
  const moved = useVisibleArea()?.top;

  useLayoutEffect(() => {
    if (!staging) return;
    const root = document.documentElement;
    root.style.setProperty('--env-banner-h', BANNER_HEIGHT);
    root.style.setProperty('--page-safe-top', '0px');
    root.style.setProperty('--page-top', '14px');
    document.title = withEnvTitle(document.title);
    return () => {
      root.style.removeProperty('--env-banner-h');
      root.style.removeProperty('--page-safe-top');
      root.style.removeProperty('--page-top');
    };
  }, [staging]);

  if (!staging) return null;
  return (
    <div
      role="status"
      className="fixed top-0 inset-x-0 z-[100] flex items-center justify-center bg-amber-400 px-2 pt-[env(safe-area-inset-top,0px)] text-center text-[min(0.75rem,4.4vw)] leading-tight sm:text-sm font-bold uppercase tracking-wide text-black shadow before:absolute before:inset-x-0 before:bottom-full before:h-screen before:bg-amber-400"
      style={{ height: 'var(--env-banner-h)', ...(moved && { transform: `translateY(${moved}px)` }) }}
    >
      TEST ENVIRONMENT — practice data only
    </div>
  );
};
