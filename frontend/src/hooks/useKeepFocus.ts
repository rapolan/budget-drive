import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * For a page that changes by itself (docs/ARCHITECTURE.md §104): when what had
 * the focus goes away, the focus goes to the same lesson where it is now
 * (`data-lesson`), else to the heading of its section, never to nowhere.
 */
export function useKeepFocus(pageRef: React.RefObject<HTMLElement | null>) {
  const last = useRef<{ element: HTMLElement; section: Element | null; lesson?: string } | null>(null);

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const note = ({ target }: FocusEvent) => {
      const element = target as HTMLElement;
      last.current = { element, section: element.closest('section'), lesson: element.dataset.lesson };
    };
    page.addEventListener('focusin', note);
    return () => page.removeEventListener('focusin', note);
  }, [pageRef]);

  // After every change of the page: there is no telling which one took it away.
  useLayoutEffect(() => {
    const page = pageRef.current;
    const had = last.current;
    if (!page || !had || had.element.isConnected) return;
    last.current = null;
    if (document.activeElement !== document.body) return;
    const same = had.lesson && [...page.querySelectorAll<HTMLElement>('[data-lesson]')].find((el) => el.dataset.lesson === had.lesson);
    const heading = (had.section?.isConnected ? had.section : page).querySelector<HTMLElement>('h2');
    (same || heading)?.focus({ preventScroll: true });
  });
}
