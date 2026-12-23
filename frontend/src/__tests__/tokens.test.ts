import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { indexCss, installIndexCss, token, tokenHex } from '@/test/cssTokens';
import { accentColor, contrastRatio, hexToRgbChannels, mixHex, DEFAULT_SCHOOL_COLOR } from '@/utils/accentColor';
import { accentVars, applyAccent } from '@/utils/applyAccent';

// The color tokens in the real index.css (docs/ARCHITECTURE.md section 99),
// read as the browser resolves them: with and without .dark on <html>.
let uninstall: () => void;
beforeEach(() => {
  uninstall = installIndexCss();
});
afterEach(() => {
  uninstall();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
});

const COLORS = ['#3B82F6', '#475569', '#059669', '#DC2626', '#1E40AF', '#7C3AED', '#FACC15', '#F9A8D4', '#ffffff', '#000000'];

describe.each(['light', 'dark'] as const)('tokens - %s', (mode) => {
  beforeEach(() => {
    document.documentElement.className = mode === 'dark' ? 'dark' : '';
  });

  const pairs: [string, string][] = [
    ['--on-action-rgb', '--action-rgb'],
    ...['--text-primary-rgb', '--text-secondary-rgb', '--text-muted-rgb'].flatMap((text): [string, string][] =>
      ['--bg-base-rgb', '--bg-surface-rgb', '--bg-surface-2-rgb', '--bg-surface-3-rgb'].map((bg) => [text, bg])
    ),
    ...['info', 'success', 'warning', 'danger', 'terracotta'].map((s): [string, string] => [
      `--status-${s}-text-rgb`,
      `--status-${s}-bg-rgb`,
    ]),
    ['--gold-text-rgb', '--gold-bg-rgb'],
  ];
  it.each(pairs)('%s on %s is at least 4.5:1', (text, bg) => {
    expect(contrastRatio(tokenHex(text), tokenHex(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['success', 'warning', 'danger'])('words on a solid %s button are at least 4.5:1, hovered too', (s) => {
    const [bg, words] = [tokenHex(`--status-${s}-strong-rgb`), tokenHex(`--on-status-${s}-strong-rgb`)];
    expect(contrastRatio(words, bg)).toBeGreaterThanOrEqual(4.5);
    // hover:brightness-90 darkens the button and its words together.
    const hovered = (hex: string) => mixHex('#000000', hex, 0.1);
    expect(contrastRatio(hovered(words), hovered(bg))).toBeGreaterThanOrEqual(4.5);
    // Light mode keeps the look these buttons always had.
    if (mode === 'light') expect([bg, words]).toEqual([tokenHex(`--status-${s}-text-rgb`), '#ffffff']);
  });

  it('control borders are at least 3:1 against a card', () => {
    expect(contrastRatio(tokenHex('--border-strong-rgb'), tokenHex('--bg-surface-rgb'))).toBeGreaterThanOrEqual(3);
  });

  it('the main button is the agreed near-black / near-white pair', () => {
    expect([tokenHex('--action-rgb'), tokenHex('--on-action-rgb')]).toEqual(
      mode === 'light' ? ['#0b1220', '#ffffff'] : ['#f8fafc', '#0b1220']
    );
  });

  it('words directly on the page stay readable where the glow is strongest', () => {
    const alpha = Number(token('--glow-alpha'));
    expect(alpha).toBeGreaterThan(0);
    for (const color of COLORS) {
      const page = mixHex(color, tokenHex('--bg-base-rgb'), alpha);
      for (const text of ['--text-muted-rgb', '--text-secondary-rgb']) {
        expect(contrastRatio(tokenHex(text), page), `${text}, ${color}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(accentColor(color, mode).text, page), `accent, ${color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('every hex token and its -rgb companion are the same color', () => {
    const names = [...indexCss().matchAll(/(--[\w-]+):\s*#[0-9a-f]{6};/gi)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(30);
    for (const name of new Set(names)) {
      expect(token(`${name}-rgb`), name).toBe(hexToRgbChannels(token(name)));
    }
  });
});

describe('the default accent in index.css', () => {
  it("is what accentColor gives for the default blue, so signed-out pages match", () => {
    for (const [name, value] of Object.entries(accentVars(DEFAULT_SCHOOL_COLOR))) {
      expect(token(name), name).toBe(value);
    }
  });
});

describe('the accent follows both the theme and the school color', () => {
  const shown = () => ({ text: tokenHex('--color-primary-rgb'), soft: tokenHex('--accent-soft-rgb'), raw: tokenHex('--accent-raw-rgb') });

  it('changes with the theme class alone, and with a new color in either theme', () => {
    const root = document.documentElement;
    applyAccent('#1E40AF');
    expect(shown()).toEqual(accentColor('#1E40AF', 'light'));

    root.classList.add('dark');
    expect(shown()).toEqual(accentColor('#1E40AF', 'dark'));

    applyAccent('#FACC15');
    expect(shown()).toEqual(accentColor('#FACC15', 'dark'));

    root.classList.remove('dark');
    expect(shown()).toEqual(accentColor('#FACC15', 'light'));
  });

  it('never changes a status color, or the main button', () => {
    const fixed = [...indexCss().matchAll(/(--(?:status|gold|action|on-action)[\w-]*-rgb):/g)].map((m) => m[1]);
    const read = () => fixed.map((name) => token(name));
    const before = read();
    applyAccent('#FACC15');
    expect(read()).toEqual(before);
  });
});

describe('form boxes with no background class', () => {
  const rule = () => {
    const css = indexCss().replace(/\/\*[\s\S]*?\*\//g, '');
    const m = css.match(/@layer base \{\s*@media screen \{\s*([^{]+?)\s*\{\s*background-color: var\(--bg-surface\);\s*\}\s*\}\s*\}/);
    if (!m) throw new Error('no base rule for form boxes');
    return m[1];
  };
  // :where() keeps the rule weaker than any one class, so bg-* classes win.
  // Here it is only unwrapped so jsdom can match it.
  const matches = (html: string, theme = 'dark') => {
    document.documentElement.className = theme;
    document.body.innerHTML = html;
    const [, root, boxes] = rule().match(/^:where\((.+?)\) :where\(([\s\S]+)\)$/) ?? [];
    const list = boxes.split(/,(?![^(]*\))/).map((part) => `${root} ${part.trim()}`).join(', ');
    return document.body.firstElementChild!.matches(list);
  };
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each(['<input>', '<input type="text">', '<input type="date">', '<input type="number">', '<select></select>', '<textarea></textarea>'])(
    '%s gets the card color in dark mode only',
    (html) => {
      expect(matches(html)).toBe(true);
      expect(matches(html, '')).toBe(false);
    }
  );

  it.each([
    ...['checkbox', 'radio', 'color', 'range', 'file', 'button', 'submit', 'reset'].map((t) => `<input type="${t}">`),
    '<input disabled>',
    '<select disabled></select>',
    '<textarea disabled></textarea>',
  ])('%s is left alone', (html) => {
    expect(matches(html)).toBe(false);
  });
});

describe('printing', () => {
  it('dark tokens are for screens only, and print sets a white page', () => {
    const css = indexCss().replace(/\/\*[\s\S]*?\*\//g, '');
    const screen = css.slice(css.indexOf('@media screen {'), css.indexOf('* {'));
    expect(screen).toContain('--bg-surface:');
    // No .dark token rule anywhere outside the screen-only block.
    expect(css.replace(screen, '')).not.toMatch(/\.dark/);
    expect(css.slice(css.indexOf('@media print'))).toMatch(/--bg-base-rgb: 255 255 255;/);
  });
});
