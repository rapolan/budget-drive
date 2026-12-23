import fs from 'fs';
import path from 'path';

/** The app's real stylesheet, without the @tailwind lines jsdom can't read. */
export const indexCss = (): string =>
  fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/^@tailwind.*$/gm, '');

export function installIndexCss(): () => void {
  const style = document.createElement('style');
  style.textContent = indexCss();
  document.head.appendChild(style);
  return () => style.remove();
}

/** A token's value on <html> right now, with every var() followed. */
export function token(name: string): string {
  let value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  for (let i = 0; i < 5 && value.includes('var('); i++) {
    value = value.replace(/var\((--[\w-]+)\)/g, (_, ref: string) =>
      getComputedStyle(document.documentElement).getPropertyValue(ref).trim()
    );
  }
  return value;
}

/** An -rgb token ("11 18 32") as #rrggbb. */
export const tokenHex = (name: string): string => {
  const channels = token(name).split(/\s+/).map(Number);
  if (channels.length !== 3 || channels.some(Number.isNaN)) throw new Error(`${name} is not "r g b": "${token(name)}"`);
  return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
};
