import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { onHandOver } from '@/api/tabSession';
import { isOverPage } from './useBackCloses';

/** How a page was left: how far down, and what else it wants to keep. */
interface Left<T> {
  key: string;
  /** The place in the history that came after it, when the browser says. */
  next: number | undefined;
  top: number;
  keep: T;
}

let left: Left<unknown> | null = null;
// Nothing of one person's visit is for the next (docs/ARCHITECTURE.md §101).
onHandOver(() => {
  left = null;
});

/** The router numbers its places in the browser's history. */
const index = () => (window.history.state as { idx?: number } | null)?.idx;

/**
 * Coming back to a page puts it where it was left (docs/ARCHITECTURE.md §104):
 * with Back, or with a link from the page that was opened from it. Opened any
 * other way it starts at the top. Kept in memory only.
 */
export function useSamePlace<T>(pageRef: React.RefObject<HTMLElement | null>, fresh: T) {
  const { key, state } = useLocation();
  // A panel over the page has a place in the history of its own.
  const ownKey = useRef(key);
  const overPage = isOverPage(state);
  useEffect(() => {
    if (!overPage) ownKey.current = key;
  }, [key, overPage]);

  const [back] = useState(() => (left && (left.key === key || (left.next !== undefined && index() === left.next + 1)) ? (left as Left<T>) : null));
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
    const area = pageRef.current?.closest('main');
    if (!area || target.current === null) return;
    area.scrollTop = target.current;
    if (Math.abs(area.scrollTop - target.current) < 2) target.current = null;
  });

  useLayoutEffect(() => {
    const area = pageRef.current?.closest('main');
    if (!area) return;
    const letGo = () => {
      target.current = null;
    };
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    events.forEach((name) => area.addEventListener(name, letGo, { passive: true }));
    return () => {
      events.forEach((name) => area.removeEventListener(name, letGo));
      left = { key: ownKey.current, next: index(), top: target.current ?? area.scrollTop, keep: latest.current };
    };
  }, [pageRef]);

  return [keep, setKeep] as const;
}
