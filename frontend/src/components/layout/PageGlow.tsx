import React from 'react';

/**
 * Two soft round glows behind the top of the page, from the person's color
 * (`.page-glow` in index.css; strength per color in utils/accentColor.ts;
 * docs/ARCHITECTURE.md section 103). Decoration only. Must sit directly inside
 * the app shell, whose fixed position makes it a stacking context: -z-10 then
 * puts the glow above the shell's own background and below everything else. It
 * is a background, so it does not scroll and adds no scroll area (section 63).
 */
export const PageGlow: React.FC = () => (
  <div aria-hidden="true" className="page-glow pointer-events-none absolute inset-0 -z-10 print:hidden" />
);
