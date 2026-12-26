import React, { useEffect, useState } from 'react';
import { Ask } from '@/components/common/Ask';

/** What the phone's Back button needs to know of what is open (useBackCloses). */
export interface Held {
  /** Back can't just close it. */
  held: React.MutableRefObject<boolean>;
  /** What it does then. */
  back: React.MutableRefObject<() => void>;
}

/** One step inside: Back goes to the one before it. */
export interface Inside {
  dirty: boolean;
  onBack: () => void;
  /** It has a place in the history of its own, so Back doesn't have to be undone first. */
  place?: boolean;
}

interface Leaving extends Held {
  /** Something typed isn't saved. */
  dirty: boolean;
  /** A save is on its way: nothing closes until it is done. */
  saving: boolean;
  onClose: () => void;
  fallbackRef: React.RefObject<HTMLElement | null>;
  inside?: Inside;
}

/** Every way out of a panel or a form: at once when nothing would be lost, else after asking. */
export function useLeaving({ dirty, saving, onClose, held, back, inside, fallbackRef }: Leaving) {
  const [go, setGo] = useState<(() => void) | null>(null);
  const leave = (lost: boolean, then: () => void) => {
    if (saving) return;
    if (lost) setGo(() => then);
    else then();
  };
  /** Leaves for something else that closes this: the same question first. */
  const leaveFor = (then: () => void) => leave(dirty || Boolean(inside?.dirty), then);
  const close = () => leaveFor(onClose);
  const stepBack = () => (inside ? leave(inside.dirty, inside.onBack) : close());
  // The question is over the step: Back leaves both where they are.
  const asking = Boolean(inside?.place && go);
  held.current = saving || (inside?.place ? inside.dirty || asking : dirty || Boolean(inside));
  back.current = asking ? () => {} : stepBack;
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
  return { close, leaveFor, stepBack, question };
}
