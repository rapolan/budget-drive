import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Tabs, filters, fields, buttons and labels have one look (docs/ARCHITECTURE.md §134, "The
 * pieces"). Whoever brings an old one back is stopped here, with the file and the line.
 */
const SRC = path.resolve(__dirname, '..');

/** Under 14px: text-xs, text-[13px], text-[0.8rem], text-[min(0.75rem,4vw)]. */
const isSmall = (text: string) =>
  /(?<![\w-])text-xs(?![\w-])/.test(text) ||
  [...text.matchAll(/(?<![\w-])text-\[(?:min\()?(\d*\.?\d+)(px|rem)/g)].some(([, size, unit]) => Number(size) * (unit === 'rem' ? 16 : 1) < 14);
const SQUARE = /(?<![\w:-])rounded(?:-(?:sm|md|lg|xl))?(?![\w-])/;
const CAPITALS = /(?<![\w:-])uppercase(?![\w-])/;
const UNDERLINED_TAB = /(?<![\w:-])border-b-2(?![\w-])/;
const FILLED = /(?<![\w:-])bg-(?:action|primary|(?:red|green|blue|purple|yellow|orange)-\d+|status-\w+-(?:strong|solid))(?![\w/-])/;

type Kind = 'small text' | 'square button or field' | 'capitals' | 'own tab look' | 'button by hand';
const FIELDS = ['input', 'select', 'textarea', 'NumberInput'];

/** What is old in one file: each find with its line. */
function oldPieces(source: string): { kind: Kind; line: number }[] {
  const sf = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: { kind: Kind; line: number }[] = [];
  const add = (kind: Kind, node: ts.Node) => found.push({ kind, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
  const words = (node: ts.Node): string => {
    const all: string[] = [];
    const go = (n: ts.Node) => {
      if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) all.push(n.text);
      ts.forEachChild(n, go);
    };
    go(node);
    return all.join(' ');
  };
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (isSmall(node.text)) add('small text', node);
      if (CAPITALS.test(node.text)) add('capitals', node);
      // A field's or a button's look kept in a constant.
      if (/border-edge-strong|border-edge.*focus:/.test(node.text) && SQUARE.test(node.text) && !ts.isJsxAttribute(node.parent)) add('square button or field', node);
    }
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (tag) {
      const name = tag.tagName.getText();
      const attr = (key: string) => tag.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === key) as ts.JsxAttribute | undefined;
      const look = attr('className') ? words(attr('className')!) : '';
      const type = attr('type') ? words(attr('type')!) : '';
      const box = FIELDS.includes(name) && !/checkbox|radio|color|file|hidden/.test(type);
      if ((name === 'button' || box) && SQUARE.test(look)) add('square button or field', tag);
      if (name === 'button' && UNDERLINED_TAB.test(look)) add('own tab look', tag);
      if (/^tab(list)?$/.test(attr('role') ? words(attr('role')!) : '')) add('own tab look', tag);
      if (name === 'button' && FILLED.test(look)) add('button by hand', tag);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const SIGN_IN = 'The next job: sign-in, sign-up, invite and setup.';
const EDIT_DELETE = 'The next job: edit and delete on Instructors and Vehicles.';
const CALENDAR = 'Blocks of a calendar: as small as the time they stand for.';
const PAPER = 'Printed, or the certificate itself: it looks like the paper.';
const TURNS_ON = 'A switch that turns something on and off, not a button with a word.';
const DAYS = 'The days of a week to choose from: higher than a button, with two lines.';
/**
 * What is still there, each with its reason and how many. A number may only go down; then it goes
 * down here too. A new line is a decision, not a way to get this test green.
 */
const STILL_THERE: Record<string, { why: string } & Partial<Record<Kind, number>>> = {
  // For a later job.
  'pages/Login.tsx': { why: SIGN_IN, 'small text': 1 },
  'pages/Signup.tsx': { why: SIGN_IN, 'small text': 1 },
  'pages/AcceptInvite.tsx': { why: SIGN_IN, 'square button or field': 4 },
  'pages/onboarding/Onboarding.tsx': { why: SIGN_IN, 'small text': 1 },
  'pages/onboarding/StepOfferings.tsx': { why: SIGN_IN, 'small text': 4, 'button by hand': 2 },
  'components/common/GlassInput.tsx': { why: SIGN_IN, 'small text': 3 },
  'components/common/GlassSelect.tsx': { why: SIGN_IN, 'small text': 3 },
  'components/common/BackButton.tsx': { why: 'The next job: "← Back".', 'square button or field': 1 },
  'pages/Instructors.tsx': { why: EDIT_DELETE, 'square button or field': 3 },
  'pages/Vehicles.tsx': { why: EDIT_DELETE, 'square button or field': 3 },
  'pages/Settings.tsx': { why: `The next job: the quick choices. The one by hand: ${TURNS_ON}`, 'small text': 20, 'square button or field': 13, 'button by hand': 1 },
  // To stay.
  'components/home/DayGrid.tsx': { why: CALENDAR, 'small text': 6, 'square button or field': 2 },
  'components/calendar/WeekGrid.tsx': { why: CALENDAR, 'small text': 3, 'square button or field': 2 },
  'components/calendar/MonthView.tsx': { why: CALENDAR, 'small text': 2 },
  'components/calendar/CalendarControls.tsx': { why: DAYS, 'button by hand': 1 },
  'components/scheduling/SmartBookingForm/Times.tsx': { why: DAYS, 'button by hand': 2 },
  'components/layout/navStyles.ts': { why: 'The names under the icons in the bar of a phone: five beside each other.', 'small text': 1 },
  'components/layout/BottomBar.tsx': { why: 'Book, in the bar of a phone: as high as the bar.', 'button by hand': 1 },
  'components/common/EnvironmentBanner.tsx': { why: 'Only on the test environment: one line, also on the narrowest phone.', 'small text': 1 },
  'pages/NotificationSettings.tsx': { why: TURNS_ON, 'button by hand': 8 },
  'components/certificates/CertificateDocument.tsx': { why: PAPER, 'small text': 4, capitals: 3 },
  'components/payments/PaymentReceiptDocument.tsx': { why: PAPER, 'small text': 7, capitals: 6 },
  'pages/Dl803Print.tsx': { why: PAPER, 'small text': 1 },
};

const files = (fs.readdirSync(SRC, { recursive: true }) as string[])
  .map((name) => name.split(path.sep).join('/'))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.startsWith('test/'));

describe('only the shared pieces', () => {
  it('no old tab, square button or field, capitals or text under 14px, but for the list', () => {
    const wrong: string[] = [];
    for (const name of files) {
      const found = oldPieces(fs.readFileSync(path.join(SRC, name), 'utf8'));
      const allowed = STILL_THERE[name];
      for (const kind of ['small text', 'square button or field', 'capitals', 'own tab look', 'button by hand'] as Kind[]) {
        const lines = found.filter((f) => f.kind === kind).map((f) => f.line);
        const may = allowed?.[kind] ?? 0;
        if (lines.length > may) wrong.push(`${name}: ${lines.length} times "${kind}", ${may} allowed (line ${lines.join(', ')})`);
        if (lines.length < may) wrong.push(`${name}: only ${lines.length} times "${kind}" left. Lower the ${may} in the list.`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('every line of the list is a file, with a reason', () => {
    for (const [name, { why }] of Object.entries(STILL_THERE)) {
      expect(files, name).toContain(name);
      expect(why.length, name).toBeGreaterThan(20);
    }
  });

  it.each([
    ['<p className="text-xs" />', 'small text'],
    ['<p className={`text-[13px] ${x}`} />', 'small text'],
    ['<p className="text-[0.8125rem]" />', 'small text'],
    ['<p className="lg:text-xs" />', 'small text'],
    ['<button className="rounded-lg px-2" />', 'square button or field'],
    ['<input type="date" className="rounded border" />', 'square button or field'],
    ['<NumberInput className="rounded-md" />', 'square button or field'],
    ["const box = 'border border-edge-strong rounded-lg';", 'square button or field'],
    ['<th className="uppercase tracking-wider" />', 'capitals'],
    ['<button className={`border-b-2 ${on}`} />', 'own tab look'],
    ['<div role="tablist" />', 'own tab look'],
    ['<button className="rounded-full bg-action text-on-action" />', 'button by hand'],
    ['<button className="rounded-full bg-green-600" />', 'button by hand'],
  ] as [string, Kind][])('%s is found', (code, kind) => {
    expect(oldPieces(code).map((f) => f.kind)).toContain(kind);
  });

  it.each([
    '<p className="text-sm" />', '<p className="text-[0.9375rem]" />', '<p className="text-[0.875rem]" />', '<button className="rounded-full px-4" />', '<div className="rounded-lg" />',
    '<input type="checkbox" className="h-4 w-4 rounded" />', '<p className="first-letter:uppercase" />', '<input className={WINDOW_FIELD} />', '<button className="hover:bg-primary/10 rounded-full" />', '// text-xs and uppercase',
  ])('%s is left alone', (code) => {
    expect(oldPieces(code)).toEqual([]);
  });
});
