import { describe, it, expect } from 'vitest';
import { accentColor, contrastRatio, isHexColor, mixHex, DEFAULT_SCHOOL_COLOR, type ColorMode } from './accentColor';

// docs/ARCHITECTURE.md section 99: whatever color a school picks, the words
// drawn in it stay readable. The six Branding presets, two pale colors and
// the two extremes (where a careless lightness loop would never end).
const PRESETS = ['#3B82F6', '#475569', '#059669', '#DC2626', '#1E40AF', '#7C3AED'];
const COLORS = [...PRESETS, '#FACC15', '#F9A8D4', '#ffffff', '#000000'];
const SURFACES: Record<ColorMode, { surface: string; appbg: string }> = {
  light: { surface: '#ffffff', appbg: '#f4f6f9' },
  dark: { surface: '#151b28', appbg: '#0a0e17' },
};

describe('contrastRatio', () => {
  it('matches known WCAG values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#3B82F6')).toBeCloseTo(3.68, 2);
    expect(contrastRatio('#059669', '#ffffff')).toBeCloseTo(3.77, 2);
  });
});

describe.each(['light', 'dark'] as const)('accentColor - %s', (mode) => {
  it.each(COLORS)('%s: text is readable on its tint, on a card and on the page', (color) => {
    const { raw, soft, text } = accentColor(color, mode);
    expect(raw).toBe(color.toLowerCase());
    expect(contrastRatio(text, soft)).toBeGreaterThanOrEqual(5);
    expect(contrastRatio(text, SURFACES[mode].surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(text, SURFACES[mode].appbg)).toBeGreaterThanOrEqual(4.5);
  });

  it('holds across the whole color cube, not just the listed colors', () => {
    const steps = [0, 51, 102, 153, 204, 255];
    const failures: string[] = [];
    for (const r of steps)
      for (const g of steps)
        for (const b of steps) {
          const color = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
          const { soft, text } = accentColor(color, mode);
          const { surface, appbg } = SURFACES[mode];
          if (contrastRatio(text, soft) < 5 || contrastRatio(text, surface) < 4.5 || contrastRatio(text, appbg) < 4.5) {
            failures.push(color);
          }
        }
    expect(failures).toEqual([]);
  });

  it.each([undefined, null, '', '#3', '#12345G', '#abc', 'red', '3B82F6', '#3B82F6FF'])(
    'missing or invalid color %s falls back to the default blue',
    (bad) => {
      expect(accentColor(bad, mode)).toEqual(accentColor(DEFAULT_SCHOOL_COLOR, mode));
    }
  );
});

describe('accentColor - how each shade is made', () => {
  it('soft is 16% of the color over white in light, 26% over the dark card in dark', () => {
    expect(accentColor('#000000', 'light').soft).toBe('#d6d6d6');
    expect(accentColor('#DC2626', 'light').soft).toBe(mixHex('#DC2626', '#ffffff', 0.16));
    expect(accentColor('#DC2626', 'dark').soft).toBe(mixHex('#DC2626', '#151b28', 0.26));
  });

  it('a color that already reads well is left alone', () => {
    expect(accentColor('#1E40AF', 'light').text).toBe('#1e40af');
    expect(accentColor('#FACC15', 'dark').text).toBe('#facc15');
  });

  it('keeps the hue: blue only gets darker in light mode and lighter in dark mode', () => {
    expect(accentColor('#3B82F6', 'light').text).toBe('#0a59da');
    expect(accentColor('#3B82F6', 'dark').text).toBe('#78a9f9');
  });
});

describe('isHexColor', () => {
  it('accepts only a complete #RRGGBB', () => {
    expect(['#3B82F6', '#facc15'].every(isHexColor)).toBe(true);
    expect(['#3', '#12345G', 'red', '#abc', '', null, undefined, 123456].some(isHexColor)).toBe(false);
  });
});
