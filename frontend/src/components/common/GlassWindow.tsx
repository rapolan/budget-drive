import React, { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { useInRouterContext } from 'react-router-dom';
import { useFormPart, type FormInWindow } from '@/hooks/useFormDialog';
import { useLeaving } from '@/hooks/useLeaving';
import { roomFor, useVisibleArea } from '@/hooks/useVisibleArea';
import { fadeAway } from '@/utils/fadeAway';
import { ignoreSecondTap, ignoreSecondTapOfOpening } from '@/utils/secondTap';
import { BackPlaces } from './BackPlaces';
import { FloatingCard, FloatingCardClose, OverThePage } from './FloatingCard';

interface GlassWindowProps {
  title: string;
  /** One line under the title. Never an amount, a name or a number: those stand on a card. */
  line?: React.ReactNode;
  /** What a screen reader calls it, when that isn't the title. */
  label?: string;
  /** What a screen reader calls the X. */
  closeLabel?: string;
  /** As wide as its content needs, on a laptop. */
  width?: 'sm' | 'md' | 'lg' | '2xl' | '6xl';
  onClose?: () => void;
  /** A save is on its way: nothing closes it, and Back is undone. */
  saving?: boolean;
  /** Something typed or chosen would be lost: X, Escape and Back ask first. */
  dirty?: boolean;
  /** A form of useFormDialog, which then has the closing: `label`, `saving`, `dirty`, `onClose` and `fallbackRef` are its own. */
  form?: FormInWindow;
  /** It only shows something: a press beside it closes it too. */
  justShows?: boolean;
  /** The page has given it a place in the history already (useBackCloses). */
  hasPlace?: boolean;
  /** The buttons, the main one last. They never scroll away. */
  footer?: React.ReactNode;
  /** Makes it a form, which its `type="submit"` button sends. */
  onSubmit?: (event: React.FormEvent) => void;
  /** Gets the focus back when what opened it is gone. Absent: the page's title. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
  onClickCapture?: (event: React.MouseEvent) => void;
  /** On <WindowCard>s: nothing one reads or decides on stands on the glass. */
  children?: React.ReactNode;
}

const WIDTHS = { sm: 'max-w-md lg:max-w-sm', md: 'max-w-md', lg: 'max-w-lg', '2xl': 'max-w-2xl', '6xl': 'max-w-4xl lg:max-w-6xl' };

const nothing = () => {};
const pageTitle: React.RefObject<HTMLElement | null> = {
  get current() {
    return document.querySelector<HTMLElement>('main h1[tabindex]') ?? document.querySelector<HTMLElement>('main [tabindex="-1"]');
  },
};

/**
 * The one window of the app (docs/ARCHITECTURE.md §133): a glass frame with solid
 * cards in it, the title and X on top, and the buttons always in sight below.
 * Every way of closing it is here, the phone's Back too.
 */
export const GlassWindow: React.FC<GlassWindowProps> = ({
  title, line, closeLabel, width = 'md', onClose = nothing, dirty: typed = false, justShows = false, hasPlace = false, form, footer, onSubmit, onClickCapture, children,
  ...given
}) => {
  const { label = title, saving = false, fallbackRef = pageTitle } = form ?? given;
  const dirty = form ? form.unsaved : typed;
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  const back = useRef(() => {});
  const inRouter = useInRouterContext();
  const own = useLeaving({ dirty, saving, onClose, held, back, fallbackRef });
  const close = form?.close ?? own.close;
  // The form it is over: that one can't be left either, and warns before a reload.
  useFormPart({ dirty, saving });

  const free = useVisibleArea();
  // The keyboard came up over the box that is typed in.
  useEffect(() => {
    const at = document.activeElement;
    if (free && at instanceof HTMLElement && at.matches('input, select, textarea') && root.current?.contains(at)) at.scrollIntoView?.({ block: 'nearest' });
  }, [free]);

  useLayoutEffect(() => {
    const element = root.current;
    ignoreSecondTapOfOpening();
    return () => {
      if (element) fadeAway(element);
    };
  }, []);

  const around = form?.around ?? ((content: React.ReactNode) => (
    <>
      {inRouter && !hasPlace && <BackPlaces places={1} held={held} back={back} />}
      {content}
      {own.question}
    </>
  ));

  return (
    <OverThePage>
      {around(
        <FloatingCard
          label={label}
          panelId={panelId}
          fallbackRef={fallbackRef}
          close={form?.escape ?? close}
          asWindow={{
            rootRef: root,
            width: WIDTHS[width],
            room: roomFor(free),
            onOutside: justShows ? close : undefined,
            onClickCapture: (event) => {
              onClickCapture?.(event);
              // A second tap presses neither the same button again nor what is under a window that closed.
              if (!event.isPropagationStopped() && (event.target as Element).closest('button')) ignoreSecondTap(event.nativeEvent);
            },
            onSubmit: onSubmit && ((event) => {
              // Not also of a form this window is opened from.
              event.stopPropagation();
              onSubmit(event);
            }),
          }}
          header={
            <div className={`flex shrink-0 items-start justify-between gap-3 px-4 ${free ? 'pb-2 pt-3' : 'pb-3 pt-4'}`}>
              <div className={`min-w-0 break-words pl-1 [overflow-wrap:anywhere] ${line ? '' : 'pt-2'}`}>
                {/* A very long name leaves room for what is under it, also above the keyboard. */}
                <h2 className={`${free ? 'line-clamp-1' : 'line-clamp-4'} text-[1.375rem] font-semibold leading-7 tracking-[-0.015em] text-tx-primary`}>{title}</h2>
                {line && <p className="text-[0.9375rem] leading-5 text-tx-secondary">{line}</p>}
              </div>
              <FloatingCardClose label={closeLabel} disabled={saving} onClick={close} />
            </div>
          }
          footer={footer}
        >
          {children}
        </FloatingCard>
      )}
    </OverThePage>
  );
};

/** What is read, typed or decided on in a window stands on one of these. */
export const WindowCard = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className = '', ...rest }, ref) => (
  <div ref={ref} className={`window-card break-words rounded-[22px] p-4 text-[0.9375rem] leading-[1.375rem] text-tx-secondary ${className}`} {...rest} />
));
WindowCard.displayName = 'WindowCard';

/** Why a save failed. It comes into view by itself: the window may be scrolled. */
export const WindowProblem: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ref = useRef<HTMLDivElement>(null);
  // In braces: newer browsers return something from it, which React would take for a cleanup.
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [children]);
  return (
    <div ref={ref} role="alert" className="break-words rounded-[22px] bg-status-danger-bg p-4 text-[0.9375rem] leading-[1.375rem] text-status-danger-text">
      {children}
    </div>
  );
};
