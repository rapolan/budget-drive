/**
 * The school color, made readable (docs/ARCHITECTURE.md section 99).
 *
 * A school picks any color it likes, so it can't be used for words as it is:
 * white on the default blue is 3.68:1, and Midnight on a dark card is 1.7:1.
 * From that one color this works out, for light and for dark:
 *  - raw:  the school's own color - decoration only, never behind words
 *  - soft: a tint of it, the background of selected items and avatars
 *  - text: a shade of the same hue that is always readable on soft (5:1), and
 *          so on the page and card surfaces too (4.5:1, accentColor.test.ts)
 *  - the two glows behind the page, as strong as words on them allow (glow())
 *
 * Pure: reads and writes nothing.
 */
export type ColorMode = 'light' | 'dark';

export interface Accent {
  raw: string;
  soft: string;
  text: string;
}

type Rgb = [number, number, number];

export const DEFAULT_SCHOOL_COLOR = '#3B82F6';

const MIN_CONTRAST_ON_SOFT = 5;
const LIGHTNESS_STEP = 0.005;

const SOFT_MIX: Record<ColorMode, { base: Rgb; amount: number }> = {
  light: { base: [255, 255, 255], amount: 0.16 },
  // #151b28 - the dark theme's card (--bg-surface).
  dark: { base: [21, 27, 40], amount: 0.26 },
};

/** A complete #RRGGBB color - the only form the server saves. */
export const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

const toRgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const toHex = (rgb: Rgb): string => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;

/** "r g b", for Tailwind's rgb(var(--token) / <alpha-value>) tokens. */
export const hexToRgbChannels = (hex: string): string => toRgb(hex).join(' ');

const luminance = (hex: string): number => {
  const [r, g, b] = toRgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two #RRGGBB colors (1 to 21). */
export const contrastRatio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** `amount` (0-1) of `color` over `base`. */
export const mixHex = (color: string, base: string, amount: number): string => {
  const b = toRgb(base);
  return toHex(toRgb(color).map((c, i) => c * amount + b[i] * (1 - amount)) as Rgb);
};

const toHsl = (hex: string): [number, number, number] => {
  const [r, g, b] = toRgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
};

const fromHsl = (h: number, s: number, l: number): string => {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return toHex([channel(0), channel(8), channel(4)]);
};

export function accentColor(color: string | null | undefined, mode: ColorMode): Accent {
  const raw = isHexColor(color) ? color.toLowerCase() : DEFAULT_SCHOOL_COLOR.toLowerCase();
  const { base, amount } = SOFT_MIX[mode];
  const soft = mixHex(raw, toHex(base), amount);

  // Same hue and saturation; darker in light mode, lighter in dark mode. The
  // lightness is clamped to 0-1, so the last try is black or white and the
  // loop always ends (both clear 5:1 on every possible soft).
  const [h, s, startLightness] = toHsl(raw);
  const end = mode === 'light' ? 0 : 1;
  const step = mode === 'light' ? -LIGHTNESS_STEP : LIGHTNESS_STEP;
  let lightness = startLightness;
  let text = raw;
  while (contrastRatio(text, soft) < MIN_CONTRAST_ON_SOFT && lightness !== end) {
    lightness = Math.min(1, Math.max(0, lightness + step));
    text = fromHsl(h, s, lightness);
  }
  return { raw, soft, text };
}

/**
 * The page background and every color of words that can sit directly on it
 * (index.css; tokens.test.ts keeps the two equal).
 */
export const PAGE: Record<ColorMode, { background: string; words: string[] }> = {
  light: { background: '#f4f6f9', words: ['#0b1220', '#4b5768', '#556276'] },
  dark: { background: '#0a0e17', words: ['#f1f5f9', '#a9b6ca', '#94a3b8'] },
};

export interface Glow {
  /** The second glow's color; the first is the accent as picked. */
  far: string;
  /** Strength (0-1) at the middle of each glow, where it is strongest. */
  nearAlpha: number;
  farAlpha: number;
}

// The strengths in the approved pictures, never more.
const GLOW_CAP: Record<ColorMode, { near: number; far: number }> = {
  light: { near: 0.38, far: 0.24 },
  dark: { near: 0.42, far: 0.23 },
};
const GLOW_STEP = 0.005;
// A little over 4.5, because the browser rounds what it paints.
const MIN_CONTRAST_ON_GLOW = 4.55;

/**
 * The two glows behind the top of the page (section 103). Any words may sit on
 * any part of them, so the strength is worked out for each color: it goes up
 * from nothing until the next step would put some words under 4.5:1.
 */
export function glow(color: string | null | undefined, mode: ColorMode): Glow {
  const { raw, text } = accentColor(color, mode);
  const { background, words } = PAGE[mode];
  const strongest = (glowColor: string, cap: number): number => {
    let alpha = 0;
    for (let next = GLOW_STEP; next <= cap + 1e-9; next += GLOW_STEP) {
      const page = mixHex(glowColor, background, next);
      if ([...words, text].some((word) => contrastRatio(word, page) < MIN_CONTRAST_ON_GLOW)) break;
      alpha = next;
    }
    return Number(alpha.toFixed(3));
  };

  // The neighbor on the color wheel (blue -> sky), light enough to look like
  // light in light mode, deep in dark mode. Greys stay grey.
  const [h, s, l] = toHsl(raw);
  const far = mode === 'light' ? fromHsl((h + 342) % 360, s, Math.max(l, 0.6)) : fromHsl((h + 335) % 360, s, 0.36);
  return {
    far,
    nearAlpha: strongest(raw, GLOW_CAP[mode].near),
    farAlpha: strongest(far, GLOW_CAP[mode].far),
  };
}
