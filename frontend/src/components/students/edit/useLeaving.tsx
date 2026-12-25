import React, { useEffect, useState } from 'react';
import { Ask } from './PanelShell';

/** What the phone's Back button needs to know of the panel (useBackCloses). */
export interface Held {
  /** Back can't just close it. */
  held: React.MutableRefObject<boolean>;
  /** What it does then. */
  back: React.MutableRefObject<() => void>;
}

interface Leaving extends Held {
  /** Something typed isn't saved. */
  dirty: boolean;
  /** A save is on its way: nothing closes until it is done. */
  saving: boolean;
  onClose: () => void;
  fallbackRef: React.RefObject<HTMLElement | null>;
  /** One step inside the panel: Escape and Back go back to its first page. */
  inside?: { dirty: boolean; onBack: () => void };
}

/** Every way out of a panel: at once when nothing would be lost, else after asking. */
export function useLeaving({ dirty, saving, onClose, held, back, inside, fallbackRef }: Leaving) {
  const [go, setGo] = useState<(() => void) | null>(null);
  const leave = (lost: boolean, then: () => void) => {
    if (saving) return;
    if (lost) setGo(() => then);
    else then();
  };
  const close = () => leave(dirty || Boolean(inside?.dirty), onClose);
  const stepBack = () => (inside ? leave(inside.dirty, inside.onBack) : close());
  held.current = dirty || saving || Boolean(inside);
  back.current = stepBack;
  // Closed: the next Back is the page's own again.
  useEffect(() => () => void (held.current = false), [held]);

  const question = go && (
    <Ask
      question="Leave without saving?"
      no="Keep editing"
      yes="Leave"
      onNo={() => setGo(null)}
      onYes={() => {
        setGo(null);
        go();
      }}
      fallbackRef={fallbackRef}
    >
      What you changed is not saved yet.
    </Ask>
  );
  return { close, stepBack, question };
}
