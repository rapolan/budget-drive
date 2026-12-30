import React, { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, MoreHorizontal, type LucideIcon } from 'lucide-react';
import { useInRouterContext } from 'react-router-dom';
import { usePopover } from '@/components/layout/usePopover';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { arrowsGoThrough } from '@/utils/arrowKeys';
import { ignoreSecondTap } from '@/utils/secondTap';
import { BackPlaces } from './BackPlaces';
import { Button } from './Button';
import { FloatingCard, FloatingCardClose, OverThePage } from './FloatingCard';

export interface MenuRow {
  key: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  /** Red: it takes something away. */
  danger?: boolean;
}

/** Closes the menu first, and then does it. */
export type Choose = (run: () => void) => (event: React.MouseEvent) => void;

const GAP = 8;
const MARGIN = 12;
/** How far the menu reaches past its button. */
const PAST = 66;
const STOPS = 'a[href], button:not(:disabled)';

export const MenuRows: React.FC<{ rows: MenuRow[]; quiet?: boolean; choose: Choose }> = ({ rows, quiet, choose }) =>
  rows.length > 0 && (
    <ul className="menu-card rounded-[20px] shadow-sm">
      {rows.map(({ key, label, icon: Icon, run, danger }, i) => {
        // Its own light red when lit: red on the school's color isn't always readable.
        return (
          <li key={key} className="relative">
            {i > 0 && <span aria-hidden="true" className="absolute left-[50px] right-4 top-0 h-px bg-edge-strong/30 lg:hidden" />}
            <Button
              variant="ghost"
              onClick={choose(run)}
              className={`group !min-h-[55px] w-full !justify-start !gap-[16px] !rounded-[20px] !px-[16px] text-left !text-base !font-semibold !leading-5 focus-visible:!ring-inset focus-visible:!ring-offset-0 lg:!min-h-[48px] lg:!text-[0.9375rem] ${
                danger ? '!text-status-danger-text hover:!bg-status-danger-bg focus-visible:!bg-status-danger-bg' : '!text-tx-primary hover:!bg-accent-soft focus-visible:!bg-accent-soft'
              }`}
            >
              <Icon className={`h-[18px] w-[18px] shrink-0 ${danger ? '' : quiet ? 'text-tx-secondary' : 'text-primary'}`} aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">{label}</span>
              <ChevronRight className="h-[16px] w-[16px] shrink-0 text-tx-muted group-hover:text-tx-secondary group-focus-visible:text-tx-secondary" aria-hidden="true" />
            </Button>
          </li>
        );
      })}
    </ul>
  );

interface PanelProps {
  label: string;
  panelId: string;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  /** The focus goes back to the button. */
  close: () => void;
  /** The focus is somewhere else already, and stays there. */
  leave: () => void;
  onArrows: (event: React.KeyboardEvent<HTMLElement>) => void;
  header: React.ReactNode;
  children: React.ReactNode;
}

/** Below 1024px: a card near the bottom, over the page. The phone's Back closes it. */
const PhoneCard: React.FC<PanelProps> = ({ label, panelId, triggerRef, close, onArrows, header, children }) => {
  const never = useRef(false);
  const back = useRef(close);
  back.current = close;
  const inRouter = useInRouterContext();
  return (
    <>
      {inRouter && <BackPlaces places={1} held={never} back={back} />}
      <FloatingCard label={label} panelId={panelId} fallbackRef={triggerRef} close={close} onArrows={onArrows} header={header}>{children}</FloatingCard>
    </>
  );
};

/** From 1024px up: under its button, or above it, and with it when the page scrolls. */
const Popover: React.FC<PanelProps> = ({ label, panelId, triggerRef, close, leave, onArrows, header, children }) => {
  const panelRef = usePopover<HTMLDivElement>(true, leave, triggerRef);
  const above = useRef<boolean | null>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ top: 0, left: 0 });

  useLayoutEffect(() => {
    const settle = () => {
      const button = triggerRef.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!button || !panel) return;
      const room = { below: window.innerHeight - button.bottom - GAP - MARGIN, above: button.top - GAP - MARGIN };
      // Once, so it doesn't change sides while somebody is reading.
      above.current ??= panel.scrollHeight + 2 > room.below && room.above > room.below;
      const width = panel.offsetWidth;
      // Toward the middle of the window: a button in the first column has its menu on its right.
      const wanted = button.right < window.innerWidth / 2 ? button.left - PAST : button.right + PAST - width;
      setPlace({
        left: Math.max(MARGIN, Math.min(wanted, window.innerWidth - MARGIN - width)),
        ...(above.current ? { bottom: window.innerHeight - button.top + GAP, maxHeight: room.above } : { top: button.bottom + GAP, maxHeight: room.below }),
      });
    };
    settle();
    const onMove = (event: Event) => {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      const button = triggerRef.current?.getBoundingClientRect();
      if (!button || button.bottom < 0 || button.top > window.innerHeight) close();
      else settle();
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [triggerRef, panelRef, close]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onArrows(event);
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
    if (event.key !== 'Tab') return;
    // It stands at the end of the page, and belongs after its button: Tab goes on from there.
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(STOPS)];
    const at = document.activeElement;
    if (event.shiftKey ? at !== stops[0] && at !== event.currentTarget : at !== stops[stops.length - 1]) return;
    if (event.shiftKey) event.preventDefault();
    close();
  };

  return (
    <div
      ref={panelRef}
      id={panelId}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={{ ...place, ...(above.current && { '--menu-from': '-6px' }) } as React.CSSProperties}
      className="glass menu-glass menu-in fixed z-[60] w-[min(25.25rem,calc(100vw-24px))] space-y-2 overflow-y-auto overscroll-contain rounded-[26px] !border-edge-glass/60 p-2 focus:outline-none dark:!border-edge-glass/10"
    >
      {header}
      {children}
    </div>
  );
};

interface DotsMenuProps {
  /** What a screen reader calls the button and the menu. */
  label: string;
  triggerClassName: string;
  onOpen?: () => void;
  /** On top of it. On a phone the X stands beside it. */
  header: (wide: boolean) => React.ReactNode;
  children: (choose: Choose, wide: boolean) => React.ReactNode;
}

/**
 * A "…" with its menu (docs/ARCHITECTURE.md §126): a card near the bottom of a
 * phone, and under its button on a laptop. It saves nothing itself.
 */
export const DotsMenu: React.FC<DotsMenuProps> = ({ label, triggerClassName, onOpen, header, children }) => {
  const [open, setOpen] = useState(false);
  const wide = useMediaQuery('(min-width: 1024px)');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const close = useCallback(() => {
    // First: what opens next gives the focus back to what has it now.
    triggerRef.current?.focus({ preventScroll: true });
    setOpen(false);
  }, []);
  const leave = useCallback(() => setOpen(false), []);
  const show = () => {
    triggerRef.current?.focus({ preventScroll: true });
    onOpen?.();
    setOpen(true);
  };
  const choose: Choose = (run) => (event) => {
    ignoreSecondTap(event.nativeEvent);
    close();
    run();
  };

  const onArrows = arrowsGoThrough(STOPS);
  const Panel = wide ? Popover : PhoneCard;
  const top = wide ? header(true) : (
    <div className="flex shrink-0 gap-[14px] p-[12px] pl-[20px]">
      {header(false)}
      <FloatingCardClose onClick={close} />
    </div>
  );

  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        className={`${triggerClassName} !p-0`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={(event) => {
          event.stopPropagation();
          ignoreSecondTap(event.nativeEvent);
          if (open) close();
          else show();
        }}
        onKeyDown={(event) => {
          if (open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
          event.preventDefault();
          show();
        }}
      >
        <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
      </Button>
      {open && (
        <OverThePage>
          <Panel label={label} panelId={panelId} triggerRef={triggerRef} close={close} leave={leave} onArrows={onArrows} header={top}>
            {children(choose, wide)}
          </Panel>
        </OverThePage>
      )}
    </>
  );
};
