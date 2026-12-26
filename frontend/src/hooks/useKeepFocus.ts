import { useEffect, useLayoutEffect, useRef } from 'react';
import { focusedOnStart } from '@/utils/startOfPage';

/**
 * For a page that changes by itself (docs/ARCHITECTURE.md §104): when what had
 * the focus goes away, the focus goes to the same lesson or student where it is
 * now (`data-lesson`, `data-student`), else to the heading of its section, else
 * to the page: never to nowhere. `paused` while a dialog covers the page.
 */
export function useKeepFocus(pageRef: React.RefObject<HTMLElement | null>, of: 'lesson' | 'student' = 'lesson', paused = false) {
  const last = useRef<{ element: HTMLElement; section: Element | null; id?: string } | null>(null);

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const note = ({ target }: FocusEvent) => {
      const element = target as HTMLElement;
      // Of another button in the row: the row's own lesson or student.
      const named = element.dataset[of] ? element : element.closest('li, tr')?.querySelector<HTMLElement>(`[data-${of}]`);
      last.current = { element, section: element.closest('section'), id: named?.dataset[of] };
    };
    page.addEventListener('focusin', note);
    return () => page.removeEventListener('focusin', note);
  }, [pageRef, of]);

  // After every change of the page: there is no telling which one took it away.
  useLayoutEffect(() => {
    const page = pageRef.current;
    const had = last.current;
    if (paused || !page || !had || had.element.isConnected) return;
    last.current = null;
    if (document.activeElement !== document.body || focusedOnStart()) return;
    const same = had.id && [...page.querySelectorAll<HTMLElement>(`[data-${of}]`)].find((el) => el.dataset[of] === had.id);
    const around = had.section?.isConnected ? had.section : page;
    // An h3 where the parts are one lower (§115).
    const heading = around.querySelector<HTMLElement>('h2') ?? around.querySelector<HTMLElement>('h3');
    (same || heading || page).focus({ preventScroll: true });
  });
}
