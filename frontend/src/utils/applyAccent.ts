import { accentColor, glow, hexToRgbChannels } from './accentColor';

/**
 * The CSS variables a color sets: both modes' shades at once. index.css
 * picks the pair for the current theme, so switching theme needs no call here.
 * A missing or invalid color gives the default blue.
 */
export function accentVars(color: string | null | undefined) {
  const light = accentColor(color, 'light');
  const dark = accentColor(color, 'dark');
  const lightGlow = glow(color, 'light');
  const darkGlow = glow(color, 'dark');
  return {
    '--accent-raw-rgb': hexToRgbChannels(light.raw),
    '--accent-light-soft-rgb': hexToRgbChannels(light.soft),
    '--accent-light-text-rgb': hexToRgbChannels(light.text),
    '--accent-dark-soft-rgb': hexToRgbChannels(dark.soft),
    '--accent-dark-text-rgb': hexToRgbChannels(dark.text),
    '--glow-light-near-alpha': String(lightGlow.nearAlpha),
    '--glow-light-far-rgb': hexToRgbChannels(lightGlow.far),
    '--glow-light-far-alpha': String(lightGlow.farAlpha),
    '--glow-dark-near-alpha': String(darkGlow.nearAlpha),
    '--glow-dark-far-rgb': hexToRgbChannels(darkGlow.far),
    '--glow-dark-far-alpha': String(darkGlow.farAlpha),
  };
}

/**
 * Puts the color on the page. Only utils/myLook.ts calls this, with the color
 * it decided on: the person's own, or the school's. Paper is for other people,
 * so print keeps the school's color whatever the person picked.
 */
export function applyAccent(color: string, schoolColor: string = color): void {
  const paper = accentVars(schoolColor);
  const vars = {
    ...accentVars(color),
    '--accent-print-soft-rgb': paper['--accent-light-soft-rgb'],
    '--accent-print-text-rgb': paper['--accent-light-text-rgb'],
  };
  for (const [name, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(name, value);
  }
}
