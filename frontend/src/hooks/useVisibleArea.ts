import { useEffect, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

interface VisibleArea {
  top: number;
  bottom: number;
}

/**
 * How much an on-screen keyboard covers, at the `top` (iOS moves the page up under
 * it) and the `bottom`; undefined while nothing covers the page. Phones shrink only
 * the visual viewport, and iOS also moves it. It is room to keep clear inside
 * something that fills the screen, never the size of its background: the keyboard
 * lets the page show through (docs/ARCHITECTURE.md §129).
 */
export function useVisibleArea(): VisibleArea | undefined {
  const [area, setArea] = useState<VisibleArea>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let open = false;
    const measure = () => {
      const top = Math.max(0, Math.round(viewport.offsetTop));
      const bottom = Math.max(0, Math.round(document.documentElement.clientHeight - viewport.offsetTop - viewport.height));
      // Zoomed in, the rest of the page is reached by moving it.
      const covered = viewport.scale < 1.05 && top + bottom > 80;
      // iOS can leave the page where the keyboard had moved it.
      if (open && !covered && window.scrollY > 0) window.scrollTo(0, 0);
      open = covered;
      setArea((now) => (!covered ? undefined : now?.top === top && now.bottom === bottom ? now : { top, bottom }));
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
    };
  }, []);
  return area;
}

/** The room as CSS, for `pt-[var(--free-top,0px)]` and the like. */
export const roomFor = (free: VisibleArea | undefined) =>
  free && ({ '--free-top': `${free.top}px`, '--free-bottom': `${free.bottom}px` } as CSSProperties);

const canScroll = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowY);

/**
 * The page behind a form that fills the screen stands still while it is open:
 * whatever scrolls around it is held. A finger on a part of the form that doesn't
 * scroll moves nothing either: that is its touch-action, no code (§114).
 */
export function useStillPage(form: RefObject<HTMLElement>) {
  useLayoutEffect(() => {
    const held = [...document.querySelectorAll<HTMLElement>('main')];
    for (let at = form.current?.parentElement; at && at !== document.body; at = at.parentElement) if (!held.includes(at)) held.push(at);
    const letGo = held.filter(canScroll).map((el) => {
      const { overflowY, paddingRight } = el.style;
      // Where a scroll bar takes room, its room stays.
      const bar = el.offsetWidth - el.clientWidth;
      if (bar > 0) el.style.paddingRight = `${parseFloat(getComputedStyle(el).paddingRight) + bar}px`;
      el.style.overflowY = 'hidden';
      return () => Object.assign(el.style, { overflowY, paddingRight });
    });
    return () => letGo.forEach((give) => give());
  }, [form]);
}
