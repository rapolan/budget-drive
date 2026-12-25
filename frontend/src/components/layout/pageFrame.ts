import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';

type Place = 'bar' | 'corner';

interface PageFrame {
  slot: HTMLElement | null;
  /** Takes the place until the answer is called. */
  take: (place: Place) => () => void;
}

const PageFrameContext = createContext<PageFrame | null>(null);

/**
 * Below 1024px a page can put its own bar in the place of the usual one, and
 * its own button in the avatar's corner (docs/ARCHITECTURE.md §111). They come
 * back by themselves when that page goes.
 */
export function usePageFrame() {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [taken, setTaken] = useState({ bar: 0, corner: 0 });
  const take = useCallback((place: Place) => {
    const by = (n: 1 | -1) => setTaken((now) => ({ ...now, [place]: now[place] + n }));
    by(1);
    return () => by(-1);
  }, []);
  const frame = useMemo(() => ({ slot, take }), [slot, take]);
  return { frame, setSlot, ownBar: taken.bar > 0, ownCorner: taken.corner > 0 };
}

export const PageFrameProvider = PageFrameContext.Provider;

/** Takes a place for as long as this is on the page. null outside the app's frame. */
export function useTake(place: Place): PageFrame | null {
  const frame = useContext(PageFrameContext);
  const take = frame?.take;
  useLayoutEffect(() => take?.(place), [take, place]);
  return frame;
}
