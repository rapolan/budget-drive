import { useEffect, useState } from 'react';

// Smaller than any on-screen keyboard, larger than a browser toolbar sliding away.
const KEYBOARD_MIN_HEIGHT = 150;

const isTyping = (el: Element | null): boolean =>
  el instanceof HTMLElement &&
  (el.isContentEditable || el.matches('textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit])'));

/**
 * Whether the on-screen keyboard is up: a box has the focus and the visible
 * page is much shorter than it was at this width. Browsers have no direct
 * answer. Some shrink only the visual viewport and some the whole window, so it
 * compares with the tallest window seen.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let width = window.innerWidth;
    let tallest = window.innerHeight;
    const check = () => {
      // Turning the phone starts over.
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = 0;
      }
      tallest = Math.max(tallest, window.innerHeight);
      // Zooming in shrinks the height too; the scale undoes that.
      const covered = tallest - viewport.height * viewport.scale;
      setOpen(covered > KEYBOARD_MIN_HEIGHT && isTyping(document.activeElement));
    };
    viewport.addEventListener('resize', check);
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', check);
    return () => {
      viewport.removeEventListener('resize', check);
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', check);
    };
  }, []);

  return open;
}
