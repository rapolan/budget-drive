import type React from 'react';

/** Up and Down go round what matches, for the `onKeyDown` of the box around it; from anywhere else to the first or the last. */
export const arrowsGoThrough = (stopsAre: string) => (event: React.KeyboardEvent<HTMLElement>) => {
  const to = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!to) return;
  event.preventDefault();
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(stopsAre)];
  const at = stops.indexOf(document.activeElement as HTMLElement);
  stops[at === -1 ? (to > 0 ? 0 : stops.length - 1) : (at + to + stops.length) % stops.length]?.focus();
};
