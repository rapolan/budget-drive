import fs from 'fs';
import path from 'path';
import { describe, it, expect, afterEach } from 'vitest';
import { startMyLook, getMyLook } from '@/utils/myLook';
import { accentVars, applyAccent } from '@/utils/applyAccent';
import { indexCss } from '@/test/cssTokens';

// public/look-start.js repeats a little of utils/myLook.ts so the page is dark
// before the app has loaded. If the two ever disagree, a reload flashes.
const read = (file: string) => fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
const script = read('public/look-start.js');
const realMatchMedia = window.matchMedia;

afterEach(() => {
  window.matchMedia = realMatchMedia;
  localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
});

const saved = (look: string | null, token = true) => () => {
  if (token) localStorage.setItem('auth_token', 't');
  localStorage.setItem('my_look_last_person', 'p1');
  if (look !== null) localStorage.setItem('my_look:p1', look);
};

describe('public/look-start.js', () => {
  it.each([
    ['nobody yet', () => {}, null],
    ['dark', saved('{"mode":"dark","color":null}'), 'dark'],
    ['light', saved('{"mode":"light","color":null}'), 'light'],
    ['device', saved('{"mode":"device","color":null}'), null],
    ['nothing saved', saved(null), null],
    ['bad JSON', saved('{oops'), null],
    ['null', saved('null'), null],
    ['unknown mode', saved('{"mode":"sepia"}'), null],
    ['no session token', saved('{"mode":"dark","color":null}', false), null],
  ] as const)('%s: the same theme as the app, on a light and on a dark device', (_, prepare, expected) => {
    for (const device of ['light', 'dark'] as const) {
      localStorage.clear();
      prepare();
      window.matchMedia = (() => ({ matches: device === 'dark' })) as unknown as typeof window.matchMedia;
      document.documentElement.className = '';
      new Function(script)();
      const early = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
      expect(early).toBe(expected ?? device);
      startMyLook();
      expect(getMyLook().theme).toBe(early);
    }
  });

  it('is loaded as a file, before the app: the site\'s CSP allows no inline script', () => {
    const html = read('index.html');
    expect(html.indexOf('<script src="/look-start.js"></script>')).toBeGreaterThan(0);
    expect(html.indexOf('/look-start.js')).toBeLessThan(html.indexOf('/src/main.tsx'));
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  });
});

describe('paper', () => {
  it("keeps the school's color when the person printing has their own", () => {
    applyAccent('#7C3AED', '#059669');
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--accent-raw-rgb')).toBe('124 58 237');
    expect(style.getPropertyValue('--accent-print-text-rgb')).toBe(accentVars('#059669')['--accent-light-text-rgb']);
    expect(style.getPropertyValue('--accent-print-soft-rgb')).toBe(accentVars('#059669')['--accent-light-soft-rgb']);
    const print = indexCss().split('@media print')[1];
    expect(print).toMatch(/--color-primary-rgb: var\(--accent-print-text-rgb/);
    expect(print).toMatch(/--accent-soft-rgb: var\(--accent-print-soft-rgb/);
  });
});
