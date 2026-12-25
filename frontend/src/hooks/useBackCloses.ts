import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

interface Options {
  /** The name of its place in the history. Another one than `panel` can be over an open `panel`. */
  as?: 'panel' | 'edit';
  /** Back was pressed while it couldn't be closed. */
  onHeld?: () => void;
}

/** A panel over a page has a place in the history of its own. */
export const isOverPage = (state: unknown): boolean => {
  const { panel, edit } = (state ?? {}) as { panel?: string; edit?: string };
  return Boolean(panel || edit);
};

/**
 * One panel at a time over the page, which the phone's Back button closes
 * (docs/ARCHITECTURE.md §104). Opening adds a place to the history, at the same
 * address; Back takes it away again, and closing any other way does the same.
 * While `busyRef` is true the panel can't be closed, so Back is undone.
 */
export function useBackCloses<Panel extends string>(busyRef: React.RefObject<boolean>, { as = 'panel', onHeld }: Options = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const here = (location.state as Record<string, Panel | undefined> | null)?.[as];
  const [open, setOpen] = useState<Panel | null>(null);
  /** The place in the history is there and is ours. */
  const added = useRef(false);
  const before = useRef(here);

  const add = (panel: Panel) => {
    added.current = true;
    navigate({ pathname: location.pathname, search: location.search }, { state: { ...(as !== 'panel' && (location.state as object | null)), [as]: panel } });
  };

  useEffect(() => {
    const was = before.current;
    before.current = here;
    if (!was || here || !added.current) return;
    if (busyRef.current) {
      add(was);
      onHeld?.();
      return;
    }
    added.current = false;
    setOpen(null);
    // Only when the place in the history changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here]);

  return {
    open,
    show: (panel: Panel) => {
      setOpen(panel);
      add(panel);
    },
    close: () => {
      setOpen(null);
      if (added.current) navigate(-1);
      added.current = false;
    },
  };
}
