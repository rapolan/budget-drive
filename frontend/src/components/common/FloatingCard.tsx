import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { FocusTrap } from '@/components/home/FocusTrap';
import { Button } from './Button';

interface FloatingCardProps {
  label: string;
  panelId: string;
  /** Gets the focus back when the control that opened it is gone. */
  fallbackRef: React.RefObject<HTMLElement | null>;
  close: (event?: React.MouseEvent) => void;
  onArrows: (event: React.KeyboardEvent<HTMLElement>) => void;
  header: React.ReactNode;
  /** Stays in sight under what scrolls. */
  footer?: React.ReactNode;
  /** Its place on a wide screen. The page behind it is then left as it is, but a press on it still only closes the card. */
  place?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * The glass card over a soft, darker page (docs/ARCHITECTURE.md §126, §130):
 * near the bottom of a phone, or where `place` says. Too tall: what is between
 * its header and its footer scrolls. The phone's Back is for the caller.
 */
export const FloatingCard: React.FC<FloatingCardProps> = ({ label, panelId, fallbackRef, close, onArrows, header, footer, place, children }) => (
  <div data-modal onKeyDown={onArrows}>
    <div className={`fixed inset-0 z-50 ${place ? '' : 'menu-veil'}`} onClick={close} data-testid="menu-veil" />
    <div id={panelId} style={place} className={`pointer-events-none fixed z-50 flex ${place ? '' : 'menu-sheet mx-auto max-w-md'}`}>
      <FocusTrap label={label} onEscape={close} fallbackRef={fallbackRef} still className="glass menu-glass menu-in pointer-events-auto flex min-h-0 w-full flex-col rounded-[28px] !border-edge-glass/60 dark:!border-edge-glass/10">
        {header}
        <div className={`min-h-0 space-y-2.5 overflow-y-auto overscroll-contain px-3 pt-0.5 ${footer ? 'pb-0.5' : 'rounded-b-[28px] pb-3'}`}>{children}</div>
        {footer && <div className="shrink-0 px-3 pb-3 pt-2">{footer}</div>}
      </FocusTrap>
    </div>
  </div>
);

export const FloatingCardClose: React.FC<{ onClick: (event: React.MouseEvent) => void }> = ({ onClick }) => (
  <Button variant="ghost" aria-label="Close" onClick={onClick} className="menu-card h-[44px] !w-[44px] shrink-0 !px-0 !text-tx-primary shadow-sm">
    <X className="h-5 w-5" aria-hidden="true" />
  </Button>
);

/** On the page itself, whatever it is opened from. Its presses are not presses on what its button is in. */
export const OverThePage: React.FC<{ children: React.ReactNode }> = ({ children }) => createPortal(<div onClick={(event) => event.stopPropagation()}>{children}</div>, document.body);
