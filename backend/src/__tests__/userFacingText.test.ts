import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';

// docs/ARCHITECTURE.md §67: the leaving flow is "Drop student" in every
// message, error and email a person reads. Internal names (closeOut,
// /close-out, student_close_outs) stay - comments are stripped and
// identifiers (no space) never match. Rows written before the rename keep
// their stored text; that is data, not source.
const SRC = resolve(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourceFiles(full);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [full] : [];
  });
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const FORBIDDEN = /\b(close[ds]? (them |the student |a student )?out|closing out)\b/i;

describe('user-facing text never says "Close out" (docs/ARCHITECTURE.md section 67)', () => {
  it('no backend source file has "Close out" / "Closed out" outside a comment', () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.flatMap((file) =>
      stripComments(readFileSync(file, 'utf8'))
        .split('\n')
        .filter((line) => FORBIDDEN.test(line))
        .map((line) => `${relative(SRC, file)}: ${line.trim()}`)
    );
    expect(offenders).toEqual([]);
  });
});
