import React, { useEffect, useRef } from 'react';
import { focusedOnStart } from '@/utils/startOfPage';

interface FocusTrapProps {
  label: string;
  /** Absent: Escape does nothing (a form with unsaved words in it). */
  onEscape?: () => void;
  /** Gets the focus back when the control that opened this is gone. */
  fallbackRef: React.RefObject<HTMLElement | null>;
  /** Gets the focus first; absent: the dialog itself. */
  startRef?: React.RefObject<HTMLElement | null>;
  /** Takes the focus back when what had it goes, as with a step of a form that is done. */
  keepFocus?: boolean;
  /** Closing it doesn't move the page, also when what opened it is half out of sight. */
  still?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

const STOPS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)';

/**
 * Makes what is inside a proper dialog: it takes the focus, Tab goes round in
 * it, and closing gives the focus back to what opened it.
 */
export const FocusTrap: React.FC<FocusTrapProps> = ({ label, onEscape, fallbackRef, startRef, keepFocus, still = false, className, style, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    // Once: in development React runs this twice, with the dialog still there.
    const opener = (openerRef.current ??= document.activeElement as HTMLElement | null);
    const dialog = ref.current;
    // The dialog itself stands at the end of the page, and what it shows is over it:
    // without preventScroll opening it would take the page to its end.
    if (startRef?.current) startRef.current.focus();
    else dialog?.focus({ preventScroll: true });
    return () => {
      // Once React has taken this, and any row that was just dealt with, away.
      setTimeout(() => {
        if (dialog?.isConnected || focusedOnStart()) return;
        // Another dialog opened in its place, and has the focus already.
        const next = document.activeElement?.closest('[role="dialog"]');
        if (next && !next.contains(opener)) return;
        if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: still });
        else if (document.activeElement === document.body) fallbackRef.current?.focus({ preventScroll: true });
      });
    };
  }, [fallbackRef, startRef, still]);

  useEffect(() => {
    if (keepFocus && document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  });

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && onEscape && !event.defaultPrevented) {
      event.stopPropagation();
      // In a search field Escape would also empty it.
      event.preventDefault();
      onEscape();
      return;
    }
    // Dealt with already by a dialog that is open inside this one.
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const stops = [...(ref.current?.querySelectorAll<HTMLElement>(STOPS) ?? [])].filter((el) => el.tabIndex >= 0 && !el.closest('[hidden]'));
    const at = document.activeElement;
    const leaving = event.shiftKey ? at === stops[0] || at === ref.current : at === stops[stops.length - 1];
    if (!leaving) return;
    event.preventDefault();
    stops[event.shiftKey ? stops.length - 1 : 0]?.focus();
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={style}
      className={`focus:outline-none ${className ?? ''}`}
    >
      {children}
    </div>
  );
};
