import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * There is one window in the app: common/GlassWindow.tsx (docs/ARCHITECTURE.md §133), and
 * one look for a menu: the glass of common/FloatingCard.tsx, DotsMenu.tsx and ActionMenu.tsx.
 * Whoever makes a dialog, a layer over the page or a portal by hand is stopped here.
 */
const SRC = path.resolve(__dirname, '..');

const BOOKING = 'The booking screen: a page of its own that fills a phone (§114, §120).';
/** Each with its reason. A new one is a decision, not a way to get this test green. */
const ALLOWED: Record<string, string> = {
  'components/common/FloatingCard.tsx': 'The glass itself, for GlassWindow and the menus of a phone.',
  'components/common/DotsMenu.tsx': 'The glass "…" menu.',
  'components/common/ActionMenu.tsx': 'The glass menu of a few short rows.',
  'components/home/FocusTrap.tsx': 'What the glass uses to keep the keyboard inside.',
  'hooks/useFormDialog.tsx': 'Closing a form, also for the booking screen.',
  'components/scheduling/SmartBookingForm/index.tsx': BOOKING,
  'components/scheduling/SmartBookingForm/parts.tsx': BOOKING,
  'components/scheduling/SmartBookingForm/LessonChange.tsx': BOOKING,
  'components/scheduling/SmartBookingForm/LessonDetails.tsx': BOOKING,
  'components/common/SharedBrowserGuard.tsx': 'The shared-browser lock: it has to hide the page, so nothing may show through or close it.',
  'components/home/SearchScreen.tsx': 'Find a student fills a phone, with the look of the Students page (§104).',
  'components/students/page/StudentRecord.tsx': "A part of the student's page that fills a phone (§111).",
  'components/layout/NavRail.tsx': 'The account menu of a laptop: the same glass, in the rail beside the page.',
  'components/layout/AppLayout.tsx': 'The frame every page is in.',
  'components/layout/pageBar.tsx': "A page's own buttons in the bar of the frame.",
};

const MADE_BY_HAND = [
  // With a space before it: `[role="dialog"]` only looks for one.
  /\srole=(?:"|\{[^}]*['"`])(?:(?:alert)?dialog|menu)["'`]/,
  /\srole:\s*['"](?:(?:alert)?dialog|menu)['"]/,
  /\saria-modal\b/,
  /\sdata-modal\b/,
  /<dialog\b/,
  /<FocusTrap\b/,
  /\bcreatePortal\s*\(/,
  /\bfixed\s+inset-0\b/,
  /\binset-0\s+fixed\b/,
];
const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const makesAWindow = (code: string) => MADE_BY_HAND.some((sign) => sign.test(withoutComments(code)));

const files = (fs.readdirSync(SRC, { recursive: true }) as string[])
  .map((name) => name.split(path.sep).join('/'))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.startsWith('test/'));

describe('every window is a GlassWindow', () => {
  it('nobody makes one by hand, but for the short list', () => {
    const found = files.filter((name) => makesAWindow(fs.readFileSync(path.join(SRC, name), 'utf8')));
    expect({ byHand: found.filter((name) => !(name in ALLOWED)), noLonger: Object.keys(ALLOWED).filter((name) => !found.includes(name)) }).toEqual({ byHand: [], noLonger: [] });
  });

  it('the old windows are gone', () => {
    for (const old of ['components/common/ModalShell.tsx', 'components/students/overview/Sheet.tsx']) expect(files).not.toContain(old);
  });

  it.each([
    '<div role="dialog">', '<div role="alertdialog">', '<div className="absolute" aria-modal="true">', '<div className="fixed inset-0 z-50 bg-black/40">', '<dialog open>',
    'return createPortal(<div />, document.body);', '<FocusTrap label="x">', '<ul role="menu">', "<div role={wide ? 'dialog' : undefined}>", "createElement('div', { role: 'dialog' })",
  ])('%s is found', (code) => {
    expect(makesAWindow(code)).toBe(true);
  });

  it.each(['<GlassWindow title="x">', '// <div role="dialog">', '<Ask question="Sure?" />', '<div className="absolute inset-0">', '<button aria-haspopup="dialog">', '<DotsMenu label="x">', `document.querySelector('[role="dialog"], [data-modal]')`])('%s is left alone', (code) => {
    expect(makesAWindow(code)).toBe(false);
  });
});
