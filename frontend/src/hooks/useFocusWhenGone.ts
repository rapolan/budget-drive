import { useEffect, useRef } from 'react';

/**
 * A fee that was just paid takes its button, and the focus on it, with it once
 * the list is loaded again. The focus then goes to the page's title.
 */
export function useFocusWhenGone(count: number) {
  const before = useRef(count);
  useEffect(() => {
    if (count < before.current && document.activeElement === document.body) {
      document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    }
    before.current = count;
  }, [count]);
}
