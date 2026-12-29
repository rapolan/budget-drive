import React, { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/** Whether there is more to scroll to at the end of `box`. */
// eslint-disable-next-line react-refresh/only-export-components
export function useMoreBelow(box: React.RefObject<HTMLElement | null>): boolean {
  const [more, setMore] = useState(false);
  const watched = useRef<{ el: HTMLElement; stop: () => void } | null>(null);
  // After every render, because the box may come later than the part it is in.
  useLayoutEffect(() => {
    const el = box.current;
    if (watched.current?.el === el) return;
    watched.current?.stop();
    watched.current = null;
    if (!el) return;
    const look = () => setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 4);
    look();
    el.addEventListener('scroll', look, { passive: true });
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    // What is in it can grow while it doesn't.
    const watchParts = () => [el, ...el.children].forEach((part) => sizes?.observe(part));
    watchParts();
    const parts = new MutationObserver(() => {
      watchParts();
      look();
    });
    parts.observe(el, { childList: true });
    watched.current = {
      el,
      stop: () => {
        el.removeEventListener('scroll', look);
        sizes?.disconnect();
        parts.disconnect();
      },
    };
  });
  useLayoutEffect(() => () => {
    watched.current?.stop();
    watched.current = null;
  }, []);
  return more && box.current !== null;
}

/**
 * The sign that a card goes on below its edge (docs/ARCHITECTURE.md §131): many
 * computers show no scroll bar, and rows can end exactly at the edge. It lies
 * over the end of the scrolling part, in a parent with a position, and takes no
 * presses. To a screen reader everything is there already.
 */
export const MoreBelow: React.FC<{ on?: 'surface' | 'appbg' }> = ({ on = 'surface' }) => (
  <div
    aria-hidden="true"
    data-testid="more-below"
    className={`pointer-events-none absolute inset-x-0 bottom-0 z-[15] flex h-4 items-end justify-center rounded-b-[21px] bg-gradient-to-t to-transparent ${on === 'surface' ? 'from-surface' : 'from-appbg'}`}
  >
    <ChevronDown className="h-5 w-5 translate-y-1/2 rounded-full border border-edge bg-surface text-tx-primary" />
  </div>
);
