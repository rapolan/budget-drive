import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * "Fit the screen" (docs/ARCHITECTURE.md §131). The whole window is not all for
 * the page: on staging the TEST bar has the top of it (§88). A height made of
 * 100vh or 100dvh that forgets the bar is right in production and too tall
 * there. Better than either is layout: <main> already has the height that is left.
 */
const SRC = path.resolve(__dirname, '..');

/** Each one with its reason. Keep it short: count --env-banner-h instead. */
const ALLOWED: { file: string; has: string; because: string }[] = [
  { file: 'components/common/EnvironmentBanner.tsx', has: 'before:h-screen', because: "the bar's own color, above it, while iOS moves the page up" },
  { file: 'components/scheduling/SmartBookingForm/index.tsx', has: 'md:h-[min(calc(100dvh-48px),860px)]', because: 'max-h-full caps it, in a box whose padding counts the bar' },
];

const WHOLE_WINDOW = /100[dsl]?vh|(?<![\w-])(?:min-h|max-h|h)-(?:screen|[dsl]vh)(?![\w-])/;

/** Every class, value or declaration in it that is as high as the window and doesn't count the bar. */
function forgetsTheBar(code: string, css = false): string[] {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1')
    // A question to the browser, not a height.
    .replace(/supports-\[height:100dvh\]:|@supports \(height: 100dvh\)/g, '')
    // Tailwind's own class for a whole page is made to count it: see below.
    .replace(/(?<![\w-])min-h-screen(?![\w-])/g, '')
    .split(css ? /[;{}]/ : /[\s"'`]+(?![^[]*\])/)
    .map((part) => part.trim())
    .filter((part) => WHOLE_WINDOW.test(part) && !part.includes('--env-banner-h'));
}

const files = (fs.readdirSync(SRC, { recursive: true }) as string[])
  .map((name) => name.split(path.sep).join('/'))
  .filter((name) => /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name));

describe('a height of the whole window counts the TEST bar', () => {
  it('everywhere in src, but for the exceptions', () => {
    const found = files.flatMap((file) =>
      forgetsTheBar(fs.readFileSync(path.join(SRC, file), 'utf8'), file.endsWith('.css'))
        .filter((part) => !ALLOWED.some((a) => a.file === file && part.includes(a.has)))
        .map((part) => `${file}: ${part}`)
    );
    expect(found).toEqual([]);
  });

  it('every exception is still there, and still needed', () => {
    for (const { file, has } of ALLOWED) {
      expect(forgetsTheBar(fs.readFileSync(path.join(SRC, file), 'utf8')).some((part) => part.includes(has)), `${file}: ${has}`).toBe(true);
    }
  });

  it('min-h-screen, of the pages without the frame, counts it too', () => {
    const config = fs.readFileSync(path.join(SRC, '../tailwind.config.js'), 'utf8');
    expect(config).toContain("minHeight: { screen: 'calc(100vh - var(--env-banner-h, 0px))' }");
  });

  it.each([
    ['a class', 'className="max-h-[max(320px,calc(100dvh-128px))] overflow-auto"'],
    ['a style', 'style={{ height: `calc((100dvh - ${rest}px) / ${weeks})` }}'],
    ['a number', "const all = '100vh';"],
    ['the short class', 'className="flex h-screen"'],
    ['the short class with a size', "'lg:h-dvh'"],
  ])('sees %s that forgets it', (_name, code) => {
    expect(forgetsTheBar(code)).toHaveLength(1);
  });

  it.each([
    ['a class that counts it', 'className="h-[calc(100dvh-var(--env-banner-h,0px)-40px)]"'],
    ['a question', 'className="supports-[height:100dvh]:max-h-[90dvh]"'],
    ['a comment', '// not h-screen/100vh, which is taller'],
    ['another word', 'className="search-screen"'],
  ])('leaves %s alone', (_name, code) => {
    expect(forgetsTheBar(code)).toEqual([]);
  });

  it('reads CSS by the declaration', () => {
    expect(forgetsTheBar('.a { height: calc(100vh - 20px); } @supports (height: 100dvh) { .b { height: calc(100dvh - var(--env-banner-h, 0px)); } }', true)).toEqual(['height: calc(100vh - 20px)']);
  });
});
