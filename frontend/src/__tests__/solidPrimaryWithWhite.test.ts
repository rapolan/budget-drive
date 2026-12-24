import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

// docs/ARCHITECTURE.md section 99: `primary` is the school color's READABLE
// shade - dark in light mode but light in dark mode - so white on solid
// bg-primary is unreadable in dark mode. Main buttons are bg-action
// text-on-action (common/Button); selected items bg-accent-soft text-primary.
// The status-*-text colors turn light in dark mode the same way: a button in a
// status color is bg-status-*-strong text-on-status-*-strong.

const SRC = path.resolve(process.cwd(), 'src');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return files(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
  });

// bg-primary itself, not bg-primary/10 (a tint) or hover:bg-primary.
const SOLID = /(?<![\w:-])(?:bg|from)-(?:primary|status-[a-z]+-text)(?![\w/-])/;
const WHITE = /(?<![\w:-])text-white(?![\w-])/;

/**
 * Line numbers where solid primary (or a status word color) meets white text: in one string, in one
 * className (a ternary's other half included), or a white child (icon) right
 * inside such an element.
 */
function offences(source: string): number[] {
  const sf = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = new Set<number>();
  const mark = (node: ts.Node) => found.add(sf.getLineAndCharacterOfPosition(node.getStart()).line + 1);

  const classText = (el: ts.Node): string => {
    const opening = ts.isJsxElement(el) ? el.openingElement : ts.isJsxSelfClosingElement(el) ? el : null;
    const attr = opening?.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === 'className');
    return attr ? attr.getText() : '';
  };

  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && SOLID.test(node.text) && WHITE.test(node.text)) mark(node);
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const own = classText(node);
      if (SOLID.test(own)) {
        // White that belongs to another branch ('bg-green-600 text-white' :
        // 'bg-primary') has its own background in the same string.
        const stringsWithoutBg = own.split(/['"`]/).filter((s) => WHITE.test(s) && !/(?<![\w:-])bg-/.test(s));
        if (stringsWithoutBg.length > 0) mark(node);
        if (ts.isJsxElement(node) && node.children.some((c) => WHITE.test(classText(c)))) mark(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...found];
}

describe('no white text on solid primary or a status word color', () => {
  it('the scan catches each way it used to be written', () => {
    expect(offences(`<b className="bg-primary px-2 text-white" />`)).toEqual([1]);
    expect(offences('<b className={`text-white ${on ? "bg-primary" : "bg-red-600"}`} />')).toEqual([1]);
    expect(offences(`<b className="bg-primary"><Icon className="h-5 text-white" /></b>`)).toEqual([1]);
    expect(offences(`const v = { active: 'bg-primary text-white' };`)).toEqual([1]);
    expect(offences(`<b className="bg-status-success-text px-2 text-white hover:brightness-90" />`)).toEqual([1]);
    expect(offences(`<b className="p-2 bg-status-warning-text"><Icon className="h-5 text-white" /></b>`)).toEqual([1]);
    expect(offences(`<b className="bg-status-success-strong text-on-status-success-strong" />`)).toEqual([]);
    expect(offences(`<b className="hover:bg-status-danger-text/10 text-status-danger-text" />`)).toEqual([]);
    expect(offences(`<b className="bg-primary/10 text-primary" />`)).toEqual([]);
    expect(offences(`<b className="bg-action text-on-action" />`)).toEqual([]);
    expect(offences(`<b className="h-2 bg-primary" />`)).toEqual([]);
  });

  it('no source file pairs them', () => {
    const found = files(SRC).flatMap((file) =>
      offences(fs.readFileSync(file, 'utf8')).map((line) => `${path.relative(SRC, file)}:${line}`)
    );
    expect(found).toEqual([]);
  });
});
