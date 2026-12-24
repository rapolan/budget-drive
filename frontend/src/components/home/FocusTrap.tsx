import React, { useEffect, useRef } from 'react';

interface FocusTrapProps {
  label: string;
  /** Absent: Escape does nothing (a form with unsaved words in it). */
  onEscape?: () => void;
  /** Gets the focus back when the control that opened this is gone. */
  fallbackRef: React.RefObject<HTMLElement | null>;
  className?: string;
  children: React.ReactNode;
}

const STOPS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)';

/**
 * Makes what is inside a proper dialog: it takes the focus, Tab goes round in
 * it, and closing gives the focus back to what opened it.
 */
export const FocusTrap: React.FC<FocusTrapProps> = ({ label, onEscape, fallbackRef, className, children }) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => {
      // Once React has taken this, and any row that was just dealt with, away.
      setTimeout(() => {
        if (opener?.isConnected && opener !== document.body) opener.focus();
        else if (document.activeElement === document.body) fallbackRef.current?.focus({ preventScroll: true });
      });
    };
  }, [fallbackRef]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && onEscape) {
      event.stopPropagation();
      onEscape();
      return;
    }
    if (event.key !== 'Tab') return;
    const stops = [...(ref.current?.querySelectorAll<HTMLElement>(STOPS) ?? [])];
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
      className={`focus:outline-none ${className ?? ''}`}
    >
      {children}
    </div>
  );
};
