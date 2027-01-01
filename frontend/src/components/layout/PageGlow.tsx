import React from 'react';

/**
 * Two soft round glows behind the top of the page, from the person's color
 * (`.page-glow` in index.css; strength per color in utils/accentColor.ts;
 * docs/ARCHITECTURE.md section 103). Decoration only. Must sit directly inside
 * the app shell, whose fixed position makes it a stacking context: -z-10 then
 * puts the glow above the shell's own background and below everything else. It
 * is a background, so it does not scroll and adds no scroll area (section 63).
 * `stays`: inside a screen over the page that scrolls itself.
 */
export const PageGlow: React.FC<{ stays?: boolean }> = ({ stays }) => (
  <div aria-hidden="true" className={`page-glow pointer-events-none inset-0 -z-10 print:hidden ${stays ? 'fixed top-[var(--env-banner-h,0px)]' : 'absolute'}`} />
);
