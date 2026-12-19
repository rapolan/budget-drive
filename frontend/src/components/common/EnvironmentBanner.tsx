import React, { useLayoutEffect } from 'react';
import { isStagingBuild, withEnvTitle } from '@/config/appEnv';

/**
 * The TEST banner (feat/staging-env). Staging build only
 * (VITE_APP_ENV=staging): a fixed strip across the top of every page,
 * login included, so no one mistakes the practice copy for the live one.
 * Production renders nothing.
 *
 * It reserves its own height through --env-banner-h, which the fixed app
 * shells (AppLayout, InstructorLayout, Sidebar) and the page body
 * (index.css) use as their top offset. Unset in production, so they sit at
 * 0 exactly as before.
 */
const BANNER_HEIGHT = '1.75rem';

export const EnvironmentBanner: React.FC = () => {
  const staging = isStagingBuild();

  useLayoutEffect(() => {
    if (!staging) return;
    const root = document.documentElement;
    root.style.setProperty('--env-banner-h', BANNER_HEIGHT);
    document.title = withEnvTitle(document.title);
    return () => {
      root.style.removeProperty('--env-banner-h');
    };
  }, [staging]);

  if (!staging) return null;
  return (
    <div
      role="status"
      className="fixed top-0 inset-x-0 z-[100] flex items-center justify-center bg-amber-400 px-2 text-center text-xs sm:text-sm font-bold uppercase tracking-wide text-black shadow"
      style={{ height: BANNER_HEIGHT }}
    >
      TEST ENVIRONMENT — practice data only
    </div>
  );
};
