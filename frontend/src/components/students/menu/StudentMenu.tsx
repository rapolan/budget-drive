import React, { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, MoreHorizontal, X, type LucideIcon } from 'lucide-react';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { FocusTrap } from '@/components/home/FocusTrap';
import { usePopover } from '@/components/layout/usePopover';
import { ProgressRing } from '@/components/students/overview/ProgressRing';
import { useBackPlaces } from '@/hooks/useBackCloses';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { ignoreSecondTap } from '@/utils/secondTap';
import type { CardView } from '@/utils/studentCards';
import { ContactPart } from './ContactPart';

export interface MenuRow {
  key: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
}

/** What needs doing: a program that can be marked complete, or an unpaid fee. */
export interface MenuTask {
  key: string;
  tone: 'done' | 'owed';
  title: string;
  of: string;
  /** The last one is the likely one. `name`: when the label alone doesn't say which. */
  buttons: { label: string; name?: string; run: () => void }[];
}

/** Everything in the menu of one student, for the person who looks (useStudentForms.menuFor). */
export interface StudentMenuContent {
  student: OverviewStudent;
  view: CardView;
  today: string;
  tasks: MenuTask[];
  actions: MenuRow[];
  leaving: MenuRow[];
  onEditContact?: () => void;
}

const GAP = 8;
const MARGIN = 12;
/** How far the menu reaches past its button. */
const PAST = 66;
const STOPS = 'a[href], button:not(:disabled)';

const Rows: React.FC<{ rows: MenuRow[]; quiet?: boolean; choose: (run: () => void) => (event: React.MouseEvent) => void }> = ({ rows, quiet, choose }) =>
  rows.length > 0 && (
    <ul className="menu-card rounded-[20px] shadow-sm">
      {rows.map(({ key, label, icon: Icon, run }, i) => {
        // Its own light red when lit: red on the school's color isn't always readable.
        const danger = key === 'delete';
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

const TASK_LOOK = {
  done: ['from-status-success-border/70 to-status-success-bg bg-status-success-bg', 'text-status-success-text', '!bg-status-success-strong !text-on-status-success-strong hover:brightness-90'],
  owed: ['from-status-warning-border/60 to-status-warning-bg bg-status-warning-bg', 'text-status-warning-text', ''],
} as const;

const Task: React.FC<{ task: MenuTask; choose: (run: () => void) => (event: React.MouseEvent) => void }> = ({ task: { tone, title, of, buttons }, choose }) => {
  const [card, words, main] = TASK_LOOK[tone];
  return (
    <div role="group" aria-label={`${title}, ${of}`} className={`flex min-h-[69px] flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[22px] border border-edge-glass/70 bg-gradient-to-r py-2.5 pl-4 pr-3 shadow-sm dark:border-edge-glass/10 ${card}`}>
      <div className="min-w-0 flex-1 basis-24">
        <p className="break-words text-base font-semibold leading-5 text-tx-primary">{title}</p>
        <p className={`break-words text-sm leading-[1.125rem] ${words}`}>{of}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {buttons.map(({ label, name, run }, i) => {
          const last = i === buttons.length - 1;
          return (
            <Button key={label} variant={last ? 'primary' : 'secondary'} aria-label={name} onClick={choose(run)} className={`!min-h-[46px] !px-4 !font-semibold sm:!text-[0.9375rem] ${last ? main : '!border-status-warning-bar !text-tx-primary'}`}>
              {label}
            </Button>
          );
        })}
      </div>
    </div>
  );
};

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
const FloatingCard: React.FC<PanelProps> = ({ label, panelId, triggerRef, close, onArrows, header, children }) => {
  const never = useRef(false);
  const back = useRef(close);
  back.current = close;
  useBackPlaces(1, never, back);
  return (
    <div data-modal onKeyDown={onArrows}>
      <div className="menu-veil fixed inset-0 z-50" onClick={close} data-testid="menu-veil" />
      <div id={panelId} className="menu-sheet pointer-events-none fixed z-50 mx-auto flex max-w-md">
        <FocusTrap label={label} onEscape={close} fallbackRef={triggerRef} still className="glass menu-glass menu-in pointer-events-auto flex min-h-0 w-full flex-col rounded-[28px] !border-edge-glass/60 dark:!border-edge-glass/10">
          {header}
          <div className="min-h-0 space-y-2.5 overflow-y-auto overscroll-contain rounded-b-[28px] px-3 pb-3 pt-0.5">{children}</div>
        </FocusTrap>
      </div>
    </div>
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

interface StudentMenuProps {
  menu: StudentMenuContent;
  /** On a laptop the name is on top: on a card and in the list, where many students are near. */
  named?: boolean;
  triggerClassName: string;
}

/**
 * The "…" of a student (docs/ARCHITECTURE.md §126), the same on their page, in
 * Side by side, on the cards and in the list. It saves nothing: everything in it
 * opens a panel that exists, or calls, texts or emails.
 */
export const StudentMenu: React.FC<StudentMenuProps> = ({ menu: { student, view, today, tasks, actions, leaving, onEditContact }, named, triggerClassName }) => {
  const [open, setOpen] = useState(false);
  /** As it was when the menu opened: nothing comes in under the finger. */
  const [deletable, setDeletable] = useState(false);
  const wide = useMediaQuery('(min-width: 1024px)');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const label = `More actions for ${view.name}`;

  const close = useCallback(() => {
    // First: what opens next gives the focus back to what has it now.
    triggerRef.current?.focus({ preventScroll: true });
    setOpen(false);
  }, []);
  const leave = useCallback(() => setOpen(false), []);
  const show = () => {
    triggerRef.current?.focus({ preventScroll: true });
    setDeletable(student.canDelete === true);
    setOpen(true);
  };
  const choose = (run: () => void) => (event: React.MouseEvent) => {
    ignoreSecondTap(event.nativeEvent);
    close();
    run();
  };

  const onArrows = (event: React.KeyboardEvent<HTMLElement>) => {
    const to = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!to) return;
    event.preventDefault();
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(STOPS)];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops[at === -1 ? (to > 0 ? 0 : stops.length - 1) : (at + to + stops.length) % stops.length]?.focus();
  };

  const header = wide ? (
    named && <p className="break-words px-2.5 pb-0.5 pt-1.5 text-base font-semibold leading-5 text-tx-primary [overflow-wrap:anywhere]">{view.name}</p>
  ) : (
    <div className="flex shrink-0 gap-[14px] p-[12px] pl-[20px]">
      {/* With large text the name goes under the circle, and has the width to itself. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-[14px] gap-y-1">
        <span aria-hidden="true" className="shrink-0"><ProgressRing ring={view.ring} size="small" className="!h-[48px] !w-[48px] [&_circle:first-child]:stroke-edge-strong/50" /></span>
        <div className="min-w-0 flex-1 basis-[8.5rem]">
          <p className="break-words text-xl font-semibold leading-6 tracking-[-0.01em] text-tx-primary [overflow-wrap:anywhere]">{view.name}</p>
          <p className="break-words text-sm leading-[1.125rem] text-tx-secondary">{view.ring.spoken}</p>
        </div>
      </div>
      <Button variant="ghost" aria-label="Close" onClick={close} className="menu-card h-[44px] !w-[44px] shrink-0 !px-0 !text-tx-primary shadow-sm">
        <X className="h-5 w-5" aria-hidden="true" />
      </Button>
    </div>
  );
  const Panel = wide ? Popover : FloatingCard;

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
      {open &&
        createPortal(
          // Its presses are not presses on the row or card its button is in.
          <div onClick={(event) => event.stopPropagation()}>
            <Panel label={label} panelId={panelId} triggerRef={triggerRef} close={close} leave={leave} onArrows={onArrows} header={header}>
              {tasks.map((task) => <Task key={task.key} task={task} choose={choose} />)}
              <ContactPart student={student} today={today} wide={wide} onEditContact={onEditContact && choose(onEditContact)} />
              <Rows rows={actions} choose={choose} />
              <Rows rows={leaving.filter((row) => row.key !== 'delete' || deletable)} choose={choose} quiet />
            </Panel>
          </div>,
          document.body
        )}
    </>
  );
};
