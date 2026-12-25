import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * One panel at a time over the page, which the phone's Back button closes
 * (docs/ARCHITECTURE.md §104). Opening adds a place to the history, at the same
 * address; Back takes it away again, and closing any other way does the same.
 * While `busyRef` is true the panel can't be closed, so Back is undone.
 */
export function useBackCloses<Panel extends string>(busyRef: React.RefObject<boolean>) {
  const navigate = useNavigate();
  const location = useLocation();
  const here = (location.state as { panel?: Panel } | null)?.panel;
  const [open, setOpen] = useState<Panel | null>(null);
  /** The place in the history is there and is ours. */
  const added = useRef(false);
  const before = useRef(here);

  const add = (panel: Panel) => {
    added.current = true;
    navigate({ pathname: location.pathname, search: location.search }, { state: { panel } });
  };

  useEffect(() => {
    const was = before.current;
    before.current = here;
    if (!was || here || !added.current) return;
    if (busyRef.current) return add(was);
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
