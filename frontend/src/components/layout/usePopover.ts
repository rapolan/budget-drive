import { useEffect, useRef } from 'react';
import type React from 'react';

/**
 * What More and the account menu share while open: Escape, a press outside, or
 * moving the focus elsewhere closes them. The focus goes back to the button,
 * unless the press or the Tab key gave it to another control.
 */
export function usePopover<T extends HTMLElement>(
  open: boolean,
  close: () => void,
  buttonRef: React.RefObject<HTMLButtonElement | null>
) {
  const panelRef = useRef<T>(null);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!open) return;
    const button = buttonRef.current;
    const inside = (target: EventTarget | null) =>
      target instanceof Node && Boolean(panelRef.current?.contains(target) || button?.contains(target));

    panelRef.current?.querySelector<HTMLElement>('a, button')?.focus();

    const onPress = (event: Event) => {
      if (inside(event.target)) return;
      closeRef.current();
      // Once the browser has moved the focus to what was pressed, if anything.
      setTimeout(() => {
        if (document.activeElement === document.body) button?.focus();
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      closeRef.current();
      button?.focus();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!inside(event.target)) closeRef.current();
    };
    document.addEventListener('mousedown', onPress);
    document.addEventListener('touchstart', onPress);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('mousedown', onPress);
      document.removeEventListener('touchstart', onPress);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [open, buttonRef]);

  return panelRef;
}
