import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import { useLocation } from 'react-router-dom';

// Outside React: opening a page can replace the whole layout, and the button
// that should get the focus back is then a new one.
let waiting: string | null = null;

/**
 * The button a menu was opened from. `focusButton()` returns the focus to it
 * now; `focusAfterPageChange()` also after the next page has opened.
 */
export function useReturnFocus(name: string) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { key } = useLocation();

  useEffect(() => {
    if (waiting !== name) return;
    waiting = null;
    buttonRef.current?.focus();
  }, [name, key]);

  const focusButton = useCallback(() => buttonRef.current?.focus(), []);
  const focusAfterPageChange = useCallback(() => {
    waiting = name;
    buttonRef.current?.focus();
  }, [name]);

  return { buttonRef, focusButton, focusAfterPageChange };
}

/** Ctrl/Cmd/Shift-click opens another tab: this page, and its menu, stay. */
export const opensElsewhere = (e: React.MouseEvent): boolean => e.ctrlKey || e.metaKey || e.shiftKey || e.altKey;
