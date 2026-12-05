import { describe, it, expect } from 'vitest';

// docs/ARCHITECTURE.md §67: the leaving flow is called "Drop student" in
// everything a user reads. Internal names (closeOut, /close-out,
// student_close_outs, CloseOutPanel) stay - only words a person sees are
// checked, so comments are stripped and identifiers (no space) never match.
const sources = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./test/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const FORBIDDEN = /\b(close[ds]? (them |the student |a student )?out|closing out)\b/i;

describe('user-facing text never says "Close out" (docs/ARCHITECTURE.md section 67)', () => {
  it('scans every non-test source file', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
  });

  it('no source file has "Close out" / "Closed out" outside a comment', () => {
    const offenders = Object.entries(sources)
      .flatMap(([file, code]) =>
        stripComments(code)
          .split('\n')
          .filter((line) => FORBIDDEN.test(line))
          .map((line) => `${file}: ${line.trim()}`)
      );
    expect(offenders).toEqual([]);
  });
});
