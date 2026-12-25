import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';
import { Button } from './Button';

export interface ActionMenuItem {
  // Stable key, also used in the item's test id.
  key: string;
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  // Destructive actions (Delete) are drawn in the danger colour.
  destructive?: boolean;
}

interface ActionMenuProps {
  // Accessible name for the trigger, e.g. "More actions for Pat Example".
  label: string;
  // Only the actions the current user may take - an item the role can't
  // use is left out, never shown disabled. An empty list renders nothing.
  items: ActionMenuItem[];
  /** The trigger's size; without it 44px on a phone and 40px on a laptop. */
  triggerClassName?: string;
}

const MENU_WIDTH = 192; // w-48
const VIEWPORT_MARGIN = 8;

/**
 * The one "More" (⋯) menu (feat/student-close-out): Students list (card and
 * table views alike) and Payments -> Who owes you.
 *
 * - Keyboard: Enter/Space/ArrowDown on the trigger opens it with focus on
 *   the first item (ArrowUp: the last); ArrowUp/ArrowDown/Home/End move
 *   between items; Escape closes and returns focus to the trigger; Tab
 *   closes. WAI-ARIA menu-button roles (aria-haspopup, aria-expanded,
 *   role=menu/menuitem).
 * - Phones: a 44px trigger and 44px rows (touch targets), and the menu is
 *   kept inside the viewport horizontally and flips above the trigger when
 *   there isn't room below.
 * - Rendered in a portal with fixed positioning (the same reason as
 *   PaymentRowMenu: a table's overflow container would clip it). On scroll
 *   or resize it follows its trigger, and closes once the trigger is off
 *   screen.
 */
export const ActionMenu: React.FC<ActionMenuProps> = ({ label, items, triggerClassName = 'h-11 w-11 sm:h-10 sm:w-10' }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  const computePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const maxLeft = window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN;
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.right - MENU_WIDTH, maxLeft));
    const estimatedHeight = items.length * 44 + 8;
    if (window.innerHeight - rect.bottom < estimatedHeight && rect.top > estimatedHeight) {
      setPosition({ bottom: window.innerHeight - rect.top + 4, left });
    } else {
      setPosition({ top: rect.bottom + 4, left });
    }
  }, [items.length]);

  const open = (focusIndex: number) => {
    computePosition();
    setActiveIndex(focusIndex);
    setIsOpen(true);
  };

  const close = useCallback((returnFocus: boolean) => {
    setIsOpen(false);
    if (returnFocus) triggerRef.current?.focus();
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
        variant="ghost"
        size="sm"
        className={`${triggerClassName} !p-0`}
        aria-label={label}
        title={label}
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
        <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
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
            style={{ position: 'fixed', top: position.top, bottom: position.bottom, left: position.left }}
            className="z-[60] w-48 overflow-hidden rounded-lg border border-edge bg-surface py-1 shadow-2xl"
          >
            {items.map((item, index) => (
              <button
                key={item.key}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitem"
                tabIndex={index === activeIndex ? 0 : -1}
                data-testid={`action-menu-${item.key}`}
                onClick={() => {
                  setIsOpen(false);
                  item.onSelect();
                }}
                className={`flex min-h-[44px] w-full items-center gap-2 px-3 text-left text-sm transition-colors focus:outline-none ${
                  item.destructive
                    ? 'text-status-danger-text hover:bg-status-danger-bg focus:bg-status-danger-bg'
                    : 'text-tx-secondary hover:bg-surface2 focus:bg-surface2'
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
};
