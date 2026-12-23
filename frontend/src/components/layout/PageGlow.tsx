import React from 'react';

/**
 * The soft school-color glow at the top of the page (docs/ARCHITECTURE.md
 * section 99). Decoration only. Must sit directly inside the app shell, whose
 * fixed position makes it a stacking context: -z-10 then puts the glow above
 * the shell's own background and below the sidebar, header and page. It does
 * not scroll, and it adds no scroll area (section 63).
 */
export const PageGlow: React.FC = () => (
  <div
    aria-hidden="true"
    className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-96 print:hidden"
    style={{
      background:
        'radial-gradient(ellipse 80% 100% at 50% 0%, rgb(var(--accent-raw-rgb) / var(--glow-alpha)), transparent)',
    }}
  />
);
