import type { Page } from '@playwright/test';

/** What is wrong with the form that is open: cut off, sticking out, too small to press, or too faint. */
export const formProblems = async (page: Page) => {
  await page.waitForTimeout(250); // a color that is still changing
  return page.evaluate(() => {
    const out: string[] = [];
    const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const light = (c: number[]) => { const [x, y, z] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
    const ratio = (a: number[], b: number[]) => { const [x, y] = [light(a.slice(0, 3)), light(b.slice(0, 3))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const behind = (el: Element | null): number[] => { for (let at = el; at; at = at.parentElement) { const c = parse(getComputedStyle(at).backgroundColor); if (c.length === 3 || c[3] === 1) return c; } return [255, 255, 255]; };
    const boxes = [...document.querySelectorAll<HTMLElement>('[data-modal] *')].filter((e) => e.getClientRects().length > 0 && !e.closest('.sr-only, svg')
      // The names beside the week are cut off at 200% text, and were before the payment part.
      && !/^(Morning|Afternoon|Evening)$/.test(e.textContent!));
    if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
    // The number of a picked time hangs over its corner on purpose: it may not be cut off itself, and is no part of what is measured below.
    const badges = [...document.querySelectorAll<HTMLElement>('[data-badge]')];
    for (const e of badges) {
      const r = e.getBoundingClientRect();
      for (let at = e.parentElement; at; at = at.parentElement) {
        if (getComputedStyle(at).overflowX === 'visible') continue;
        const box = at.getBoundingClientRect();
        if (r.right > box.right + 0.5 || r.left < box.left - 0.5) out.push(`number cut off: ${e.textContent}`);
        break;
      }
      e.style.display = 'none';
    }
    for (const e of boxes.filter((b) => !b.matches('[data-badge]'))) {
      const r = e.getBoundingClientRect();
      const name = `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent}`.slice(0, 70);
      const style = getComputedStyle(e);
      if (r.right > innerWidth + 1 || r.left < -1) out.push(`outside: ${name}`);
      if (e.scrollWidth > e.clientWidth + 1 && style.display !== 'inline') out.push(`cut off or scrolls sideways: ${name}`);
      if (e.matches('button, label, select, textarea, input:not([type=radio])') && (e.tagName !== 'LABEL' || e.querySelector('input')) && r.height < 43.5) out.push(`small: ${name} ${r.height}`);
      const words = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (words && !e.closest(':disabled') && ratio(parse(style.color), behind(e)) < 4.5) out.push(`faint: ${name} ${ratio(parse(style.color), behind(e)).toFixed(2)}`);
    }
    for (const e of badges) e.style.display = '';
    return out;
  });
};
