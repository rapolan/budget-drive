import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useInRouterContext } from 'react-router-dom';
import { BackPlaces } from '@/components/common/BackPlaces';
import { FocusTrap } from '@/components/home/FocusTrap';
import { useLeaving, type Inside } from './useLeaving';

/** A part of a form that keeps what is typed to itself, or a dialog that is open over the form. */
interface Part {
  /** Something typed in it isn't saved. */
  dirty: boolean;
  saving?: boolean;
  /** A dialog: Back and Escape close it before the form. */
  onClose?: () => void;
}
type Told = Omit<Part, 'onClose'> & { close?: React.RefObject<(() => void) | undefined> };
const FormParts = createContext<((id: string, part: Told | null) => void) | null>(null);

/** Tells the form it is in what would be lost. Outside of a form it does nothing. */
export function useFormPart({ dirty, saving = false, onClose }: Part, open = true) {
  const tell = useContext(FormParts);
  const id = useId();
  const close = useRef(onClose);
  close.current = onClose;
  const isDialog = Boolean(onClose);
  useEffect(() => {
    if (!tell || !open) return;
    tell(id, { dirty, saving, ...(isDialog && { close }) });
  }, [tell, id, open, dirty, saving, isDialog]);
  useEffect(() => {
    if (tell && open) return () => tell(id, null);
  }, [tell, id, open]);
}

interface FormDialogOptions {
  label: string;
  /** For a form that stays on the page while it is closed. */
  open?: boolean;
  /** Something is different from what the form opened with. */
  dirty: boolean;
  /** A save is on its way: nothing closes, and nothing is asked. */
  saving: boolean;
  onClose: () => void;
  /** The step before this one, and how many there are before this one. */
  step?: { before: number; onBack: () => void };
  /** Gets the focus when the button that opened the form is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
  /** Closing it doesn't move the page (FocusTrap). */
  still?: boolean;
}

/** What a GlassWindow needs to draw a form in (docs/ARCHITECTURE.md §133). */
export interface FormInWindow {
  label: string;
  unsaved: boolean;
  /** Also of a part of it that saves by itself. */
  saving: boolean;
  close: () => void;
  /** Escape: a dialog over the form first. */
  escape: () => void;
  fallbackRef?: React.RefObject<HTMLElement | null>;
  /** Its places in the history, its parts and its question. */
  around: (content: React.ReactNode) => React.ReactElement;
}

/**
 * Makes a form over the page a real dialog that nothing typed is lost from
 * (docs/ARCHITECTURE.md §116). `dialog` goes around what the form draws; every
 * button that closes it calls `close`, or `leaveFor` when it goes on to
 * something else. Escape, the phone's Back and reloading the page are here.
 * In a window of the app: `<GlassWindow form={form}>` instead of `dialog`.
 */
export function useFormDialog({ label, open = true, dirty, saving, onClose, step, fallbackRef, still }: FormDialogOptions) {
  const held = useRef(false);
  const back = useRef(() => {});
  const nowhere = useRef<HTMLElement>(null);
  const inRouter = useInRouterContext();

  const [parts, setParts] = useState<ReadonlyMap<string, Told>>(new Map());
  const tell = useCallback(
    (id: string, part: Told | null) =>
      setParts((now) => {
        const next = new Map(now);
        if (part) next.set(id, part);
        else next.delete(id);
        return next;
      }),
    []
  );
  const all = [...parts.values()];
  const dialogs = all.filter((part) => part.close);
  const top = dialogs[dialogs.length - 1];
  const unsaved = open && (dirty || all.some((part) => part.dirty));

  const inside: Inside | undefined = top
    ? { dirty: top.dirty, onBack: () => top.close?.current?.(), place: true }
    : step && step.before > 0
      ? { dirty: false, onBack: step.onBack, place: true }
      : undefined;
  const fallback = fallbackRef ?? nowhere;
  const busy = saving || all.some((part) => part.saving);
  const { close, leaveFor, stepBack, question } = useLeaving({
    dirty: unsaved, saving: busy, onClose, held, back, inside, fallbackRef: fallback,
  });

  // Reloading or closing the tab: the browser asks, in its own words.
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // What older browsers go by.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const escape = top ? stepBack : close;
  const around = (content: React.ReactNode) => (
    <FormParts.Provider value={tell}>
      {inRouter && <BackPlaces places={1 + (step?.before ?? 0) + dialogs.length} held={held} back={back} />}
      {content}
      {question}
    </FormParts.Provider>
  );
  const dialog = (content: React.ReactNode) =>
    around(
      <FocusTrap label={label} onEscape={escape} fallbackRef={fallback} keepFocus still={still}>
        {content}
      </FocusTrap>
    );
  const form: FormInWindow = { label, unsaved, saving: busy, close, escape, fallbackRef, around };
  return { close, leaveFor, dialog, form };
}
