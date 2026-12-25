import { useEffect, useState } from 'react';

/**
 * The part of the screen an on-screen keyboard leaves free, as `top` and
 * `bottom` for something fixed; undefined while nothing covers the page. Phones
 * shrink only the visual viewport, and iOS also moves it.
 */
export function useVisibleArea(): { top: number; bottom: number } | undefined {
  const [area, setArea] = useState<{ top: number; bottom: number }>();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const measure = () => {
      const top = Math.max(0, Math.round(viewport.offsetTop));
      const bottom = Math.max(0, Math.round(document.documentElement.clientHeight - viewport.offsetTop - viewport.height));
      // Zoomed in, the rest of the page is reached by moving it.
      const covered = viewport.scale < 1.05 && top + bottom > 80;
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
