import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { onHandOver } from '@/api/tabSession';
import { STARTS_OVER } from '@/utils/startOfPage';
import { isOverPage } from './useBackCloses';

/** How a page was left: how far down, and what else it wants to keep. */
interface Left<T> {
  key: string;
  /** The place in the history that came after it, when the browser says. */
  next: number | undefined;
  top: number;
  keep: T;
}

/** By page: what one kept is no use to another, and doesn't push it out either. */
const leftPages = new Map<string, Left<unknown>>();
// Nothing of one person's visit is for the next (docs/ARCHITECTURE.md §101).
onHandOver(() => {
  leftPages.clear();
});

/** What scrolls: the page, or the part of it that does so by itself (Side by side's list, §115). */
const areaOf = (page: HTMLElement | null) => page?.querySelector<HTMLElement>('[data-keeps-place]') ?? page?.closest('main');

/** The router numbers its places in the browser's history. */
const index = () => (window.history.state as { idx?: number } | null)?.idx;

/**
 * Coming back to a page puts it where it was left (docs/ARCHITECTURE.md §104):
 * with Back, or with a link from the page that was opened from it. Opened any
 * other way it starts at the top. Kept in memory only.
 */
export function useSamePlace<T>(pageRef: React.RefObject<HTMLElement | null>, fresh: T) {
  const { key, state, pathname } = useLocation();
  const [path] = useState(pathname);
  // A panel over the page has a place in the history of its own.
  const ownKey = useRef(key);
  const overPage = isOverPage(state);
  useEffect(() => {
    if (!overPage) ownKey.current = key;
  }, [key, overPage]);

  const [back] = useState(() => {
    const left = leftPages.get(path) as Left<T> | undefined;
    if (!left) return null;
    if (left.key === key) return left;
    // From the page opened from here; or Back onto a place that something open
    // here had, which useBackCloses goes on from to the page itself.
    const from = left.next === undefined ? undefined : (index() ?? NaN) - left.next;
    return from === 1 || (from === -1 && overPage) ? left : null;
  });
  const [keep, setKept] = useState<T>(back?.keep ?? fresh);
  // At once, not after the next render: a click can both change it and leave.
  const latest = useRef(keep);
  const setKeep = useCallback((next: T | ((now: T) => T)) => {
    latest.current = typeof next === 'function' ? (next as (now: T) => T)(latest.current) : next;
    setKept(latest.current);
  }, []);

  /** Still to reach: the page may not be long enough until its lists are in. */
  const target = useRef(back?.top ?? null);
  useLayoutEffect(() => {
    const area = areaOf(pageRef.current);
    if (!area || target.current === null) return;
    area.scrollTop = target.current;
    if (Math.abs(area.scrollTop - target.current) < 2) target.current = null;
  });

  useLayoutEffect(() => {
    const page = pageRef.current;
    const area = page?.closest('main');
    if (!area) return;
    const letGo = () => {
      target.current = null;
    };
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown', STARTS_OVER] as const;
    events.forEach((name) => area.addEventListener(name, letGo, { passive: true }));
    return () => {
      events.forEach((name) => area.removeEventListener(name, letGo));
      leftPages.set(path, { key: ownKey.current, next: index(), top: target.current ?? (areaOf(page) ?? area).scrollTop, keep: latest.current });
    };
  }, [pageRef, path]);

  return [keep, setKeep] as const;
}
