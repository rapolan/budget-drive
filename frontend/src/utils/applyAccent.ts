import { accentColor, hexToRgbChannels } from './accentColor';

/**
 * The CSS variables a school color sets: both modes' shades at once. index.css
 * picks the pair for the current theme, so switching theme needs no call here.
 * A missing or invalid color gives the default blue.
 */
export function accentVars(schoolColor: string | null | undefined): Record<`--accent-${string}`, string> {
  const light = accentColor(schoolColor, 'light');
  const dark = accentColor(schoolColor, 'dark');
  return {
    '--accent-raw-rgb': hexToRgbChannels(light.raw),
    '--accent-light-soft-rgb': hexToRgbChannels(light.soft),
    '--accent-light-text-rgb': hexToRgbChannels(light.text),
    '--accent-dark-soft-rgb': hexToRgbChannels(dark.soft),
    '--accent-dark-text-rgb': hexToRgbChannels(dark.text),
  };
}

/** The one place the school color reaches the page. */
export function applyAccent(schoolColor: string | null | undefined): void {
  for (const [name, value] of Object.entries(accentVars(schoolColor))) {
    document.documentElement.style.setProperty(name, value);
  }
}
