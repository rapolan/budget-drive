import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useInRouterContext } from 'react-router-dom';
import { useFormPart, type FormInWindow } from '@/hooks/useFormDialog';
import { useLeaving } from '@/hooks/useLeaving';
import { roomFor, useVisibleArea } from '@/hooks/useVisibleArea';
import { fadeAway } from '@/utils/fadeAway';
import { ignoreSecondTap, ignoreSecondTapOfOpening } from '@/utils/secondTap';
import { BackPlaces } from './BackPlaces';
import { Button } from './Button';
import { FloatingCard, FloatingCardClose, OverThePage } from './FloatingCard';

interface PageProps {
  title: string;
  /** One line under the title: whose it is. Never an amount or a number of a record: those stand on a card. */
  line?: React.ReactNode;
  /** What a screen reader calls the X. */
  closeLabel?: string;
  /** The buttons, the main one last. They never scroll away. */
  footer?: React.ReactNode;
  /** Makes it a form, which its `type="submit"` button sends. */
  onSubmit?: (event: React.FormEvent) => void;
  /** On <WindowCard>s: nothing one reads or decides on stands on the glass. */
  children?: React.ReactNode;
}

interface GlassWindowProps extends PageProps {
  /** What a screen reader calls it, when that isn't the title. */
  label?: string;
  /** As wide as its content needs, on a laptop. */
  width?: 'sm' | 'md' | 'lg' | '2xl';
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
  /** Its children are <WindowPage>s, each with a title and buttons of its own; `title` is then only what a screen reader calls it. */
  pages?: boolean;
  /** Gets the focus back when what opened it is gone. Absent: the page's title. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
  onClickCapture?: (event: React.MouseEvent) => void;
}

const WIDTHS = { sm: 'max-w-md lg:max-w-sm', md: 'max-w-md', lg: 'max-w-lg', '2xl': 'max-w-2xl' };

const nothing = () => {};
const pageTitle: React.RefObject<HTMLElement | null> = {
  get current() {
    return document.querySelector<HTMLElement>('main h1[tabindex]') ?? document.querySelector<HTMLElement>('main [tabindex="-1"]');
  },
};

/** What a page of a window needs of the window it is in. */
const TheWindow = createContext<{ close: () => void; saving: boolean; typing: boolean }>({ close: nothing, saving: false, typing: false });

interface WindowPageProps extends PageProps {
  /** Shows the way back to the page before it, called this. */
  back?: { label: string; onBack: () => void };
  /** For a form that checks itself (useEditForm): the browser doesn't, and keeps nothing for later. Its title can get the focus. */
  formRef?: React.RefObject<HTMLFormElement>;
  /** Under another page of the window; what was typed stays. */
  hidden?: boolean;
}

/** The title and X, what scrolls, and the buttons that never do. */
export const WindowPage: React.FC<WindowPageProps> = ({ title, line, closeLabel, back, footer, onSubmit, formRef, hidden, children }) => {
  const { close, saving, typing } = useContext(TheWindow);
  const content = (
    <>
      <div className={`flex shrink-0 items-start justify-between gap-3 px-4 ${typing ? 'pb-2 pt-3' : 'pb-3 pt-4'}`}>
        {back && (
          <Button variant="ghost" aria-label={back.label} disabled={saving} onClick={back.onBack} className="menu-card h-[44px] !w-[44px] shrink-0 !px-0 !text-tx-primary shadow-sm">
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </Button>
        )}
        <div className={`min-w-0 break-words [overflow-wrap:anywhere] ${back ? 'flex-1' : 'pl-1'} ${line ? '' : 'pt-2'}`}>
          {/* A very long name leaves room for what is under it, also above the keyboard. */}
          <h2 tabIndex={formRef && -1} className={`${typing ? 'line-clamp-1' : 'line-clamp-4'} text-[1.375rem] font-semibold leading-7 tracking-[-0.015em] text-tx-primary focus:outline-none`}>{title}</h2>
          {line && <p className={`${typing ? 'line-clamp-1' : ''} text-[0.9375rem] leading-5 text-tx-secondary`}>{line}</p>}
        </div>
        <FloatingCardClose label={closeLabel} disabled={saving} onClick={close} />
      </div>
      {children && <div data-scrolls className={`relative min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4 pt-0.5 ${footer ? '' : 'rounded-b-[27px]'}`}>{children}</div>}
      {footer && <div data-buttons className="window-buttons shrink-0 rounded-b-[27px] p-4">{footer}</div>}
    </>
  );
  if (!onSubmit) return content;
  return (
    <form
      ref={formRef}
      hidden={hidden}
      className={hidden ? 'hidden' : 'contents'}
      {...(formRef && { noValidate: true, autoComplete: 'off' })}
      onSubmit={(event) => {
        // Not also of a form this window is opened from.
        event.stopPropagation();
        onSubmit(event);
      }}
    >
      {content}
    </form>
  );
};

/**
 * The one window of the app (docs/ARCHITECTURE.md §133): a glass frame with solid
 * cards in it, the title and X on top, and the buttons always in sight below.
 * Every way of closing it is here, the phone's Back too.
 */
export const GlassWindow: React.FC<GlassWindowProps> = ({
  title, line, closeLabel, width = 'md', onClose = nothing, dirty: typed = false, justShows = false, hasPlace = false, form, pages, footer, onSubmit, onClickCapture, children,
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
          }}
        >
          <TheWindow.Provider value={{ close, saving, typing: Boolean(free) }}>
            {pages ? children : <WindowPage {...{ title, line, closeLabel, footer, onSubmit }}>{children}</WindowPage>}
          </TheWindow.Provider>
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

/** Why a save failed. It comes into view by itself: the window may be scrolled. useEditForm gives it the focus. */
export const WindowProblem: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ref = useRef<HTMLDivElement>(null);
  // In braces: newer browsers return something from it, which React would take for a cleanup.
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [children]);
  return (
    <div ref={ref} data-problem tabIndex={-1} role="alert" className="break-words rounded-[22px] bg-status-danger-bg p-4 text-[0.9375rem] leading-[1.375rem] text-status-danger-text focus:outline-none">
      {children}
    </div>
  );
};
