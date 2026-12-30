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
  onArrows?: (event: React.KeyboardEvent<HTMLElement>) => void;
  header: React.ReactNode;
  /** Stays in sight under what scrolls. */
  footer?: React.ReactNode;
  /** Its place on a wide screen. The page behind it is then left as it is, but a press on it still only closes the card. */
  place?: React.CSSProperties;
  /** What makes it a window of the app instead of a menu. Only for GlassWindow. */
  asWindow?: {
    rootRef: React.RefObject<HTMLDivElement>;
    /** As wide as its content needs. */
    width: string;
    /** What the phone's keyboard leaves free. */
    room?: React.CSSProperties;
    /** A press beside it. Absent: it does nothing. */
    onOutside?: (event: React.MouseEvent) => void;
    onClickCapture: (event: React.MouseEvent) => void;
    onSubmit?: (event: React.FormEvent) => void;
  };
  children: React.ReactNode;
}

/**
 * The glass card over a soft, darker page (docs/ARCHITECTURE.md §126, §130):
 * near the bottom of a phone, or where `place` says. Too tall: what is between
 * its header and its footer scrolls. The phone's Back is for the caller.
 */
export const FloatingCard: React.FC<FloatingCardProps> = ({ label, panelId, fallbackRef, close, onArrows, header, footer, place, asWindow, children }) => {
  const scrolls = 'min-h-0 overflow-y-auto overscroll-contain';
  const content = asWindow ? (
    <>
      {header}
      {children && <div data-scrolls className={`${scrolls} relative space-y-3 px-4 pb-4 pt-0.5 ${footer ? '' : 'rounded-b-[27px]'}`}>{children}</div>}
      {footer && <div data-buttons className="window-buttons shrink-0 rounded-b-[27px] p-4">{footer}</div>}
    </>
  ) : (
    <>
      {header}
      <div className={`${scrolls} space-y-2.5 px-3 pt-0.5 ${footer ? 'pb-0.5' : 'rounded-b-[28px] pb-3'}`}>{children}</div>
      {footer && <div className="shrink-0 px-3 pb-3 pt-2">{footer}</div>}
    </>
  );
  return (
    <div data-modal ref={asWindow?.rootRef} onKeyDown={onArrows} onClickCapture={asWindow?.onClickCapture}>
      {/* The focus stays in a window, also when a press beside it does nothing. */}
      <div className={`fixed inset-0 z-50 ${place ? '' : 'menu-veil'} ${asWindow ? 'window-veil' : ''}`} onMouseDown={asWindow && ((event) => event.preventDefault())} onClick={asWindow ? asWindow.onOutside : close} data-testid="menu-veil" />
      <div id={panelId} style={place ?? asWindow?.room} className={`pointer-events-none fixed z-50 flex ${place ? '' : asWindow ? 'window-room' : 'menu-sheet mx-auto max-w-md'}`}>
        <FocusTrap
          label={label}
          onEscape={close}
          fallbackRef={fallbackRef}
          still
          keepFocus={Boolean(asWindow)}
          className={`glass menu-glass pointer-events-auto flex min-h-0 w-full flex-col rounded-[28px] !border-edge-glass/60 dark:!border-edge-glass/10 ${asWindow ? `window-glass max-h-full ${asWindow.width}` : 'menu-in'}`}
        >
          {asWindow?.onSubmit ? <form className="contents" onSubmit={asWindow.onSubmit}>{content}</form> : content}
        </FocusTrap>
      </div>
    </div>
  );
};

export const FloatingCardClose: React.FC<{ onClick: (event: React.MouseEvent) => void; label?: string; disabled?: boolean }> = ({ onClick, label = 'Close', disabled }) => (
  <Button variant="ghost" aria-label={label} disabled={disabled} onClick={onClick} className="menu-card h-[44px] !w-[44px] shrink-0 !px-0 !text-tx-primary shadow-sm">
    <X className="h-5 w-5" aria-hidden="true" />
  </Button>
);

/** On the page itself, whatever it is opened from. Its presses are not presses on what its button is in. */
export const OverThePage: React.FC<{ children: React.ReactNode }> = ({ children }) => createPortal(<div onClick={(event) => event.stopPropagation()}>{children}</div>, document.body);
