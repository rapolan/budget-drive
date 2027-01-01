import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';
import { Button, type ButtonVariant } from './Button';

export interface ActionMenuItem {
  // Stable key, also used in the item's test id.
  key: string;
  label: string;
  icon?: React.ReactNode;
  // Absent for a link, which only goes to its href.
  onSelect?: () => void;
  // A link in place of a button, e.g. "tel:...".
  href?: string;
  // A second, quieter line under the label.
  detail?: string;
  // Destructive actions (Delete) are drawn in the danger colour.
  destructive?: boolean;
}

interface ActionMenuProps {
  // Accessible name for the trigger, e.g. "More actions for Pat Example".
  label: string;
  // Only the actions the current user may take - an item the role can't
  // use is left out, never shown disabled. An empty list renders nothing.
  items: ActionMenuItem[];
  // The trigger's own words and look, in place of the ⋯.
  children?: React.ReactNode;
  variant?: ButtonVariant;
  className?: string;
}

const VIEWPORT_MARGIN = 8;
/** In rem, so it grows with larger text, but never past the screen. With second lines it is wider. */
const menuWidth = (rem: number) => Math.min(rem * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16), window.innerWidth - 2 * VIEWPORT_MARGIN);

/**
 * The "More" (⋯) menu on Payments: Who owes you and Credits to refund, and on
 * the instructor's Today page, there also with a word in place of the ⋯. A
 * student's own is components/students/menu/StudentMenu.
 *
 * - Keyboard: Enter/Space/ArrowDown on the trigger opens it with focus on
 *   the first item (ArrowUp: the last); ArrowUp/ArrowDown/Home/End move
 *   between items; Escape closes and returns focus to the trigger; Tab
 *   closes. WAI-ARIA menu-button roles (aria-haspopup, aria-expanded,
 *   role=menu/menuitem).
 * - The glass of the "…" menus (§126), with rows of at least 44px, and the menu is
 *   kept inside the viewport horizontally and flips above the trigger when
 *   there isn't room below.
 * - Rendered in a portal with fixed positioning (the same reason as
 *   PaymentRowMenu: a table's overflow container would clip it). On scroll
 *   or resize it follows its trigger, and closes once the trigger is off
 *   screen.
 */
export const ActionMenu: React.FC<ActionMenuProps> = ({ label, items, children, variant = 'ghost', className = 'h-11 w-11 !p-0' }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const menuId = useId();
  const rem = items.some((item) => item.detail) ? 17 : 14;

  const computePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = menuWidth(rem);
    const maxLeft = window.innerWidth - width - VIEWPORT_MARGIN;
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.right - width, maxLeft));
    const estimatedHeight = items.reduce((sum, item) => sum + (item.detail ? 60 : 48), 18);
    if (window.innerHeight - rect.bottom < estimatedHeight && rect.top > estimatedHeight) {
      setPosition({ bottom: window.innerHeight - rect.top + 4, left });
    } else {
      setPosition({ top: rect.bottom + 4, left });
    }
  }, [items, rem]);

  const open = (focusIndex: number) => {
    computePosition();
    setActiveIndex(focusIndex);
    setIsOpen(true);
  };

  const close = useCallback((returnFocus: boolean) => {
    setIsOpen(false);
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  // Move focus to the active item whenever the menu is open.
  useEffect(() => {
    if (isOpen) itemRefs.current[activeIndex]?.focus({ preventScroll: true });
  }, [isOpen, activeIndex, position]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) close(false);
    };
    // A scroll (including one still settling from a smooth or momentum
    // scroll when the menu opened) keeps the menu anchored to its trigger;
    // it only closes once the trigger has left the screen.
    const onScrollOrResize = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
        close(false);
        return;
      }
      computePosition();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [isOpen, close, computePosition]);

  if (items.length === 0) return null;

  // Key presses never reach a clickable parent (a table row that opens the
  // record on click/Enter), even though the menu is portaled.
  const onTriggerKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open(0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      open(items.length - 1);
    }
  };

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    const last = items.length - 1;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((i) => (i >= last ? 0 : i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((i) => (i <= 0 ? last : i - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(last);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  return (
    <>
      <Button
        ref={triggerRef}
        variant={variant}
        size="sm"
        className={className}
        aria-label={label}
        title={children ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (isOpen) close(false);
          else open(0);
        }}
        onKeyDown={onTriggerKeyDown}
      >
        {children ?? <MoreHorizontal className="h-5 w-5" aria-hidden="true" />}
      </Button>

      {isOpen &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKeyDown}
            onClick={(e) => e.stopPropagation()}
            style={{ position: 'fixed', top: position.top, bottom: position.bottom, left: position.left, width: `${rem}rem`, maxHeight: window.innerHeight - (position.top ?? position.bottom ?? 0) - VIEWPORT_MARGIN }}
            className="glass menu-glass menu-in z-[60] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-[26px] !border-edge-glass/60 p-2 dark:!border-edge-glass/10"
          >
            <div role="none" className="menu-card rounded-[20px] shadow-sm">
              {items.map((item, index) => {
                const shared = {
                  role: 'menuitem',
                  tabIndex: index === activeIndex ? 0 : -1,
                  'data-testid': `action-menu-${item.key}`,
                  onClick: () => {
                    // First, so that a window it opens gives the focus back there.
                    close(true);
                    item.onSelect?.();
                  },
                  className: `flex min-h-[48px] w-full items-center gap-3 rounded-[20px] px-4 text-left text-[0.9375rem] font-semibold leading-5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                    item.destructive
                      ? 'text-status-danger-text hover:bg-status-danger-bg focus:bg-status-danger-bg'
                      : 'text-tx-primary hover:bg-accent-soft focus:bg-accent-soft'
                  }`,
                };
                const words = (
                  <>
                    {item.icon}
                    {item.detail ? (
                      <span className="min-w-0 break-words py-2">
                        <span className="block">{item.label}</span>
                        <span className="block text-sm font-normal text-tx-secondary">{item.detail}</span>
                      </span>
                    ) : (
                      item.label
                    )}
                  </>
                );
                const ref = (el: HTMLElement | null) => {
                  itemRefs.current[index] = el;
                };
                return item.href ? (
                  <a key={item.key} ref={ref} href={item.href} {...(item.href.startsWith('http') && { target: '_blank', rel: 'noopener noreferrer' })} {...shared}>
                    {words}
                  </a>
                ) : (
                  <button key={item.key} ref={ref} type="button" {...shared}>
                    {words}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
