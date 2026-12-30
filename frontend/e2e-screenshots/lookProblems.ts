import type { Page } from '@playwright/test';

/** What breaks the look: sideways scroll, small targets, weak text; in `root`. */
export const problems = (page: Page, root = 'main') =>
  page.evaluate((root) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('html, main, .frame-main'))
      if (el.scrollWidth > el.clientWidth) out.push(`sideways scroll in ${el.tagName}`);
    for (const el of document.querySelectorAll<HTMLElement>(`${root} button, ${root} input, ${root} a`)) {
      const { width, height } = el.getBoundingClientRect();
      if (width && (width < 43.5 || height < 43.5)) out.push(`small target: ${el.innerText} ${width}x${height}`);
    }
    // A block's state must be readable in full, even on a one-hour lesson.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid=block-state]'))
      if (el.scrollWidth > el.clientWidth) out.push(`cut off: ${el.textContent}`);
    for (const el of document.querySelectorAll<HTMLElement>('[data-lesson]'))
      if (el.scrollHeight > el.clientHeight + 1) out.push(`too low: ${el.textContent} ${el.scrollHeight} > ${el.clientHeight}`);
    // The whole day fits from 1366px, the 7 PM lesson too.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid=day-grid]'))
      if (window.innerWidth >= 1366 && el.scrollWidth > el.clientWidth) out.push(`the day scrolls: ${el.scrollWidth} > ${el.clientWidth}`);

    type Rgba = [number, number, number, number];
    const read = (color: string): Rgba => {
      const [r, g, b, a = 1] = color.match(/[\d.]+/g)!.map(Number);
      return [r, g, b, a];
    };
    const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba;
    const behind = (el: Element | null): Rgba => {
      if (!el) return read(getComputedStyle(document.body).backgroundColor);
      const own = read(getComputedStyle(el).backgroundColor);
      return own[3] === 1 ? own : over(own, behind(el.parentElement));
    };
    const light = (c: Rgba) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const el of document.querySelectorAll<HTMLElement>(`${root} *`)) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || !el.getClientRects().length) continue;
      const ground = behind(el);
      const [a, b] = [light(over(read(getComputedStyle(el).color), ground)), light(ground)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < 4.5) out.push(`contrast ${ratio.toFixed(2)}: ${el.textContent}`);
    }
    return [...new Set(out)];
  }, root);
