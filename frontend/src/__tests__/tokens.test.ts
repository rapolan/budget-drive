import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { indexCss, installIndexCss, token, tokenHex } from '@/test/cssTokens';
import { accentColor, contrastRatio, glow, hexToRgbChannels, mixHex, DEFAULT_SCHOOL_COLOR, PAGE } from '@/utils/accentColor';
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
// Those, and a grid through every part of the color space: 5 x 5 x 5.
const STEPS = ['00', '40', '80', 'bf', 'ff'];
const MANY_COLORS = [...COLORS, ...STEPS.flatMap((r) => STEPS.flatMap((g) => STEPS.map((b) => `#${r}${g}${b}`)))];

// How a color looks to people who see all colors, no red, and no green
// (Machado, Oliveira and Fernandes 2009, complete), then as OKLab: lightness
// first. The distance between two of these is how different they look.
type Matrix = number[][];
const SEEN_BY: Record<string, Matrix> = {
  everyone: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  'no red': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  'no green': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
const times = (matrix: Matrix, v: number[]) => matrix.map((row) => row.reduce((sum, x, i) => sum + x * v[i], 0));
const seenAs = (hex: string, matrix: Matrix) => {
  const linear = hexToRgbChannels(hex).split(' ').map((c) => Number(c) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const seen = times(matrix, linear).map((c) => Math.min(1, Math.max(0, c)));
  const cones = times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], seen);
  return times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], cones.map(Math.cbrt));
};

const plainCss = () => indexCss().replace(/\/\*[\s\S]*?\*\//g, '');
const glowRule = () => plainCss().match(/\.page-glow \{([\s\S]*?)\n\}/)![1];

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

  it("the bars of the month are at least 3:1 on a card, hovered, and on today's tint of any color", () => {
    // MonthView (section 105): red has its brighter shade in dark mode.
    const bars = ['--status-success-bar-rgb', '--status-warning-bar-rgb', mode === 'light' ? '--status-danger-solid-rgb' : '--status-danger-strong-rgb'];
    const words = ['success', 'warning', 'danger'].map((s) => `--status-${s}-text-rgb`);
    for (const color of MANY_COLORS) {
      applyAccent(color);
      const card = tokenHex('--bg-surface-rgb');
      for (const ground of [card, tokenHex('--bg-surface-2-rgb'), mixHex(tokenHex('--accent-soft-rgb'), card, 0.4)]) {
        for (const bar of bars) expect(contrastRatio(tokenHex(bar), ground), `${bar}, ${color}`).toBeGreaterThanOrEqual(3);
        for (const text of words) expect(contrastRatio(tokenHex(text), ground), `${text}, ${color}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('control borders are at least 3:1 against a card', () => {
    expect(contrastRatio(tokenHex('--border-strong-rgb'), tokenHex('--bg-surface-rgb'))).toBeGreaterThanOrEqual(3);
  });

  it('the menu of a student (section 126) is readable on its glass, over a black page and a white one, for any color', () => {
    const [r, g, b, alpha] = token('--menu-glass').match(/[\d.]+/g)!.map(Number);
    const [cr, cg, cb, cardAlpha] = token('--menu-card').match(/[\d.]+/g)!.map(Number);
    const hex = (...channels: number[]) => `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    const tints = [...plainCss().match(/\.menu-glass \{[^}]*\}/)![0].matchAll(/var\((--[\w-]+)\) \/ ([\d.]+)\)/g)];
    expect(tints).toHaveLength(2);
    for (const color of MANY_COLORS) {
      applyAccent(color);
      const [primary, soft] = [tokenHex('--color-primary-rgb'), tokenHex('--accent-soft-rgb')];
      for (const page of ['#000000', '#ffffff']) {
        for (const [, tint, strength] of tints) {
          const glass = mixHex(tokenHex(tint), mixHex(hex(r, g, b), page, alpha), Number(strength));
          const onCard = mixHex(hex(cr, cg, cb), glass, cardAlpha);
          const where = `${color} over ${page}`;
          // The student on top stands on the glass itself.
          for (const text of ['--text-primary-rgb', '--text-secondary-rgb']) expect(contrastRatio(tokenHex(text), glass), `${text}, glass, ${where}`).toBeGreaterThanOrEqual(4.5);
          for (const text of ['--text-primary-rgb', '--text-secondary-rgb', '--status-danger-text-rgb']) expect(contrastRatio(tokenHex(text), onCard), `${text}, card, ${where}`).toBeGreaterThanOrEqual(4.5);
          // Icons, and the borders of Copy and Edit contact info (muted in dark).
          for (const icon of [primary, tokenHex('--text-muted-rgb'), ...(mode === 'light' ? [tokenHex('--border-strong-rgb')] : [])]) expect(contrastRatio(icon, onCard), `icon ${icon}, ${where}`).toBeGreaterThanOrEqual(3);
        }
      }
      // The lit row (Delete has the red tint of its own), and the pressed button.
      expect(contrastRatio(tokenHex('--text-primary-rgb'), soft), `lit, ${color}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(primary, soft), `icon on a lit row, ${color}`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(tokenHex('--text-secondary-rgb'), soft), `arrow on a lit row, ${color}`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(tokenHex('--bg-surface-rgb'), primary), color).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrastRatio(tokenHex('--status-danger-text-rgb'), tokenHex('--status-danger-bg-rgb'))).toBeGreaterThanOrEqual(4.5);
    // The amber card's white button.
    expect(contrastRatio(tokenHex('--status-warning-bar-rgb'), tokenHex('--bg-surface-rgb'))).toBeGreaterThanOrEqual(3);
  });

  it('a window (section 133) is readable for any color: its title on the glass, everything else on a card, its buttons on their strip', () => {
    const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number);
    const hex = (channels: number[]) => `#${channels.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    const [glass, card, strip] = ['--window-glass', '--window-card', '--window-strip'].map((name) => rgb(token(name)));
    // Nothing shows through the glass or a card, whatever is behind the window.
    expect([glass.length, card.length]).toEqual([3, 3]);
    const tints = [...plainCss().match(/\.menu-glass \{[^}]*\}/)![0].matchAll(/var\((--[\w-]+)\) \/ ([\d.]+)\)/g)];
    for (const color of MANY_COLORS) {
      applyAccent(color);
      for (const [, tint, strength] of tints) {
        const ground = mixHex(tokenHex(tint), hex(glass), Number(strength));
        for (const text of ['--text-primary-rgb', '--text-secondary-rgb']) expect(contrastRatio(tokenHex(text), ground), `${text}, glass, ${color}`).toBeGreaterThanOrEqual(4.5);
        const buttons = mixHex(hex(strip), ground, strip[3]);
        for (const edge of ['--border-strong-rgb', '--action-rgb', '--status-danger-solid-rgb']) expect(contrastRatio(tokenHex(edge), buttons), `${edge}, strip, ${color}`).toBeGreaterThanOrEqual(3);
      }
      for (const text of ['--text-primary-rgb', '--text-secondary-rgb', '--status-danger-text-rgb', '--status-warning-text-rgb', '--color-primary-rgb']) expect(contrastRatio(tokenHex(text), hex(card)), `${text}, card, ${color}`).toBeGreaterThanOrEqual(4.5);
      // What is chosen.
      expect(contrastRatio(tokenHex('--text-primary-rgb'), tokenHex('--accent-soft-rgb')), `chosen, ${color}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokenHex('--color-primary-rgb'), hex(card)), `its edge, ${color}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('the main button is the agreed near-black / near-white pair', () => {
    expect([tokenHex('--action-rgb'), tokenHex('--on-action-rgb')]).toEqual(
      mode === 'light' ? ['#0b1220', '#ffffff'] : ['#f8fafc', '#0b1220']
    );
  });

  it('words directly on the page stay readable where the glows are strongest', () => {
    for (const color of MANY_COLORS) {
      applyAccent(color);
      const base = tokenHex('--bg-base-rgb');
      const near = mixHex(tokenHex('--accent-raw-rgb'), base, Number(token('--glow-near-alpha')));
      const far = mixHex(tokenHex('--glow-far-rgb'), base, Number(token('--glow-far-alpha')));
      for (const page of [near, far]) {
        for (const text of ['--text-primary-rgb', '--text-secondary-rgb', '--text-muted-rgb', '--color-primary-rgb']) {
          expect(contrastRatio(tokenHex(text), page), `${text}, ${color}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('the glows are never stronger than in the approved pictures, and never missing', () => {
    for (const color of MANY_COLORS) {
      const { nearAlpha, farAlpha } = glow(color, mode);
      expect(nearAlpha, color).toBeLessThanOrEqual(mode === 'light' ? 0.38 : 0.42);
      expect(farAlpha, color).toBeLessThanOrEqual(mode === 'light' ? 0.38 : 0.42);
      expect(nearAlpha + farAlpha, color).toBeGreaterThan(0);
    }
    expect(glow(DEFAULT_SCHOOL_COLOR, mode).nearAlpha).toBeGreaterThan(mode === 'light' ? 0.15 : 0.3);
  });

  it('words stay readable between the glows too, where the two overlap', () => {
    // The fade is read from .page-glow: how much of its full strength a glow
    // still has at each share of its radius.
    const fades = [...glowRule().matchAll(/radial-gradient\(([\s\S]*?transparent)/g)].map(([, g]) => [
      1,
      ...[...g.matchAll(/\* ([\d.]+)\)\) (\d+)%/g)].map((m, i) => {
        expect(Number(m[2])).toBe((i + 1) * 20);
        return Number(m[1]);
      }),
      0,
    ]);
    expect(fades).toHaveLength(2);
    expect(fades[0]).toHaveLength(6);
    const at = (fade: number[], share: number) => {
      const x = Math.min(share, 1) * 5;
      const i = Math.min(Math.floor(x), 4);
      return fade[i] + (fade[i + 1] - fade[i]) * (x - i);
    };
    // Read once: these don't depend on the school color, and jsdom takes long
    // enough over each read for thousands of them to pass the time limit.
    const base = tokenHex('--bg-base-rgb');
    const words = ['--text-secondary-rgb', '--text-muted-rgb'].map((text) => [text, tokenHex(text)]);
    for (const color of MANY_COLORS) {
      const { far, nearAlpha, farAlpha } = glow(color, mode);
      for (let step = 0; step <= 20; step++) {
        // The middles are at least one radius apart (next test).
        const page = mixHex(
          color,
          mixHex(far, base, farAlpha * at(fades[1], 1 - step / 20)),
          nearAlpha * at(fades[0], step / 20)
        );
        for (const [text, hex] of words)
          expect(contrastRatio(hex, page), `${text}, ${color}, ${step}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(accentColor(color, mode).text, page), `accent, ${color}, ${step}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('accentColor.ts works with the same page and word colors as index.css', () => {
    expect(PAGE[mode].background).toBe(tokenHex('--bg-base-rgb'));
    expect(PAGE[mode].words).toEqual(['--text-primary-rgb', '--text-secondary-rgb', '--text-muted-rgb'].map(tokenHex));
  });

  it('every hex token and its -rgb companion are the same color', () => {
    const names = [...indexCss().matchAll(/(--[\w-]+):\s*#[0-9a-f]{6};/gi)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(30);
    for (const name of new Set(names)) {
      expect(token(`${name}-rgb`), name).toBe(hexToRgbChannels(token(name)));
    }
  });
});

describe('the bars of the month (section 105)', () => {
  it.each(Object.entries(SEEN_BY))('in light mode nearly full is lighter than full and well apart from it, seen by %s', (_, matrix) => {
    const nearly = seenAs(tokenHex('--status-warning-bar-rgb'), matrix);
    const full = seenAs(tokenHex('--status-danger-solid-rgb'), matrix);
    // The brown this replaced was darker than the red, and 0.045 from it without red.
    expect(nearly[0] - full[0]).toBeGreaterThan(0.04);
    expect(Math.hypot(...nearly.map((v, i) => v - full[i]))).toBeGreaterThan(0.05);
  });

  it('green and amber are the strong shades in dark mode', () => {
    document.documentElement.className = 'dark';
    for (const s of ['success', 'warning']) expect(tokenHex(`--status-${s}-bar-rgb`)).toBe(tokenHex(`--status-${s}-strong-rgb`));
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

describe('the frame (section 103)', () => {
  it('the middles of the two glows are at least one radius apart at every width', () => {
    const wide = plainCss().match(/@media \(min-width: 1024px\) \{\s*\.page-glow \{([\s\S]*?)\}/)![1];
    for (const rule of [glowRule(), wide]) {
      const [, vw] = rule.match(/--glow-r: min\((\d+)vw, \d+px\)/)!;
      const [, near, nearTop] = rule.match(/--glow-near-at: (\d+)% (\S+);/)!;
      const [, far, farTop] = rule.match(/--glow-far-at: (\d+)% (\S+);/)!;
      expect(nearTop).toBe(farTop);
      expect(Number(far) - Number(near)).toBeGreaterThanOrEqual(Number(vw));
    }
  });

  it('glass is the agreed look in both modes, and near-solid without blur or with less transparency', () => {
    const root = document.documentElement;
    const read = () => ['--glass-bg', '--glass-border', '--glass-shadow'].map((name) => token(name).replace(/, /g, ','));
    expect(read()).toEqual(['rgba(255,255,255,0.76)', 'rgba(255,255,255,0.95)', '0 12px 32px rgba(11,18,32,0.14)']);
    root.classList.add('dark');
    expect(read()).toEqual(['rgba(24,32,48,0.8)', 'rgba(255,255,255,0.14)', '0 12px 32px rgba(0,0,0,0.45)']);
    const css = plainCss();
    expect(css).toMatch(/^\.glass \{\s*background-color: var\(--glass-bg-solid\)/m);
    const blur = css.match(/@supports \(\(-webkit-backdrop-filter[\s\S]*?\n\}/)![0];
    expect(blur).toContain('background-color: var(--glass-bg);');
    expect(blur).toContain('-webkit-backdrop-filter: blur(22px) saturate(1.6);');
    expect(blur).toMatch(/\s backdrop-filter: blur\(22px\) saturate\(1\.6\);/);
    const reduced = css.match(/@media \(prefers-reduced-transparency: reduce\) \{[\s\S]*?\n\}/)![0];
    expect(reduced).toContain('background-color: var(--glass-bg-solid);');
    // The less-transparent rule must come last, or the blur would win.
    expect(css.indexOf(reduced)).toBeGreaterThan(css.indexOf(blur));
  });
});

describe('a window (section 133)', () => {
  it('blurs nothing: with blur, or with the shadow of .glass, scrolling in it dropped frames', () => {
    const css = plainCss();
    for (const [name, rules] of [['window-glass', ['background-color: var(--window-glass);', 'box-shadow: none;']], ['window-veil', []]] as const) {
      const at = css.search(new RegExp(`^\\.${name} \\{`, 'm'));
      const own = css.slice(at, css.indexOf('}', at));
      for (const rule of ['-webkit-backdrop-filter: none;', ' backdrop-filter: none;', ...rules]) expect(own).toContain(rule);
      // After what it takes the blur from, or that would win.
      for (const other of ['.glass {', '.menu-veil {']) expect(css.slice(at)).not.toContain(`  ${other}\n    background`);
    }
  });
});

describe('the font (section 103)', () => {
  const file = (name: string) => path.resolve(process.cwd(), name);
  const face = () => plainCss().match(/@font-face \{[\s\S]*?\}/g)!;

  it('is one Inter file of our own, shown as soon as it is there, with the old fonts behind it', () => {
    expect(face()).toHaveLength(1);
    expect(face()[0]).toContain('font-display: swap;');
    const [, url] = face()[0].match(/url\('([^']+)'\)/)!;
    expect(url).toMatch(/^\.\/assets\/fonts\/inter\/.+\.woff2$/);
    expect(fs.readFileSync(file(`src/${url}`)).subarray(0, 4).toString()).toBe('wOF2');
    expect(fs.readFileSync(file('src/assets/fonts/inter/LICENSE.txt'), 'utf8')).toContain('SIL Open Font License, Version 1.1');
    expect(plainCss()).toContain("font-family: 'Inter Variable', var(--font-system);");
    expect(plainCss()).toMatch(/--font-system: -apple-system, BlinkMacSystemFont, 'Segoe UI'/);
  });

  it('never comes from another site, and is not a new package', () => {
    for (const name of ['src/index.css', 'index.html', 'package.json'])
      expect(fs.readFileSync(file(name), 'utf8'), name).not.toMatch(/fonts\.g|rsms\.me|fontsource|@import/);
    // The browser's own rule in production allows exactly our own site.
    expect(fs.readFileSync(file('Caddyfile'), 'utf8')).toContain("font-src 'self';");
  });

  it('the certificate, the receipt and the DL 803 sheet keep the font they had', () => {
    expect(plainCss()).toMatch(/\.font-document \{ font-family: var\(--font-system\); \}/);
    for (const name of ['components/certificates/CertificateDocument', 'components/payments/PaymentReceiptDocument', 'pages/Dl803Print'])
      expect(fs.readFileSync(file(`src/${name}.tsx`), 'utf8'), name).toContain('font-document');
  });
});
