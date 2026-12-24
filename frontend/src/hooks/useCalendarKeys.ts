import { useEffect, useRef } from 'react';

const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const OVER_THE_PAGE = '[role="dialog"], [role="menu"], [data-menu], [data-modal]';

/** One-key shortcuts for a page. Off while typing, in a menu, or with a dialog open. */
export function useCalendarKeys(actions: Record<string, () => void>) {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(TYPING)) return;
      if (document.querySelector(OVER_THE_PAGE)) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const action = latest.current[key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
