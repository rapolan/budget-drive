import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

// docs/ARCHITECTURE.md section 114: going back by a swipe is the phone's own
// gesture, through the browser's history. The app never goes anywhere from a
// touch, and a row that slides sideways keeps the slide to itself at its end.

const SRC = path.resolve(process.cwd(), 'src');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return full === path.join(SRC, 'test') ? [] : files(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
  });
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const sources = files(SRC).map((file) => ({
  file: path.relative(SRC, file).split(path.sep).join('/'),
  source: withoutComments(fs.readFileSync(file, 'utf8')),
}));
const having = (what: RegExp) => sources.filter(({ source }) => what.test(source)).map(({ file }) => file).sort();

/** Hears a touch: a listener, a JSX handler, or the events' names in a list. */
const TOUCH = /['"`](?:touch(?:start|move|end|cancel)|pointer(?:down|move|up|cancel))['"`]|\bonTouch[A-Z]|\bonPointer(?:Down|Move|Up|Cancel)(?:Capture)?=/;
/** Sees where a finger went, which is what makes a swipe. */
const SWIPE = /['"`](?:touch(?:move|end|cancel)|pointer(?:move|up|cancel))['"`]|\bonTouch(?:Move|End|Cancel)|\bonPointer(?:Move|Up|Cancel)(?:Capture)?=|\.(?:changedTouches|targetTouches|touches)\b/;
/** Goes to another page or place in the history. */
const GOES = /\buseNavigate\b|\bnavigate\(|<Navigate\b|\bhistory\.(?:back|forward|go|pushState|replaceState)\b|\blocation\.(?:assign|replace|reload)\b|\blocation(?:\.href)?\s*=[^=>]/;
const GOES_BACK = /\bnavigate\(\s*-|\bhistory\.(?:back|go)\(/;

describe('nothing navigates from a touch', () => {
  it('the scan catches each way it could be written', () => {
    for (const s of [`document.addEventListener('touchend', f)`, `<div onTouchEnd={f}>`, `<div onPointerUp={f}>`, `const e = ['wheel', 'pointermove']`]) {
      expect(s).toMatch(TOUCH);
      expect(s).toMatch(SWIPE);
    }
    expect(`document.addEventListener('touchstart', f)`).toMatch(TOUCH);
    expect('e.changedTouches[0].clientX').toMatch(SWIPE);
    for (const s of ['const navigate = useNavigate();', 'navigate(-1)', 'window.history.back()', `window.location.href = '/'`, `window.location.assign('/')`]) expect(s).toMatch(GOES);
    for (const s of ['navigate(-1)', 'history.back()', 'history.go(-1)']) expect(s).toMatch(GOES_BACK);
    expect('const onPointerDown = () => {}').not.toMatch(TOUCH);
  });

  it('only these hear a touch at all, to close a menu or to stop putting the page where it was', () => {
    expect(having(TOUCH)).toEqual(['components/common/ActionMenu.tsx', 'components/layout/usePopover.ts', 'hooks/useSamePlace.ts']);
  });

  it('none of them goes anywhere', () => {
    expect(sources.filter(({ source }) => TOUCH.test(source) && GOES.test(source)).map(({ file }) => file)).toEqual([]);
  });

  it('no code follows a finger', () => {
    expect(having(SWIPE)).toEqual([]);
  });

  it('only the known Back helpers go back', () => {
    expect(having(GOES_BACK)).toEqual(['components/common/BackButton.tsx', 'hooks/useAskBeforeLeavingPage.tsx', 'hooks/useBackCloses.ts', 'hooks/useGoBack.ts', 'pages/instructor/MyStudents.tsx']);
  });
});

/** Tailwind's classes for a box that slides sideways, each with its variant ("max-lg:"). */
const SLIDES = /(?<![\w-])((?:[\w-]+:)*)overflow-(?:x-)?(?:auto|scroll)(?![\w-])/g;
/** Text that wraps, in the error box of a developer's own copy. */
const NOT_A_ROW = ['components/common/ErrorBoundary.tsx'];
const passesItOn = (source: string) =>
  [...source.matchAll(/(["'`])((?:(?!\1)[^\n])*)\1/g)]
    .map(([, , text]) => text)
    .filter((text) => [...text.matchAll(SLIDES)].some(([, variant]) => !text.split(/\s+/).includes(`${variant}overscroll-x-contain`)));

describe('a row that slides sideways keeps the slide at its end', () => {
  it('the scan catches a row without it', () => {
    expect(passesItOn('<div className="flex overflow-x-auto">')).toHaveLength(1);
    expect(passesItOn('<div className="max-lg:overflow-x-auto overscroll-x-contain">')).toHaveLength(1);
    expect(passesItOn('<div className="max-lg:overflow-x-auto max-lg:overscroll-x-contain">')).toEqual([]);
    expect(passesItOn('<div className="overflow-y-auto overflow-hidden">')).toEqual([]);
  });

  it('every row, table and tab bar has it', () => {
    const found = sources.filter(({ file }) => !NOT_A_ROW.includes(file)).flatMap(({ file, source }) => passesItOn(source).map((text) => `${file}: ${text}`));
    expect(found).toEqual([]);
  });

  it('and nothing else does: not the page, not <main>', () => {
    const rows = sources.flatMap(({ source }) => [...source.matchAll(/(["'`])((?:(?!\1)[^\n])*overscroll-x-(?:(?!\1)[^\n])*)\1/g)].map(([, , text]) => text));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((text) => !text.match(SLIDES))).toEqual([]);
    expect(sources.filter(({ source }) => /<main[^>]*overscroll-x-/.test(source))).toEqual([]);
    expect(fs.readFileSync(path.join(SRC, 'index.css'), 'utf8')).not.toMatch(/overscroll-behavior/);
    expect(fs.readFileSync(path.join(SRC, '..', 'index.html'), 'utf8')).not.toMatch(/overscroll/);
  });
});
