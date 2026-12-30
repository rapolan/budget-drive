import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The browser's own confirm, alert and prompt stop the page, can't be read well on
 * a phone, and look like nothing else in the app. A question is common/Ask.tsx, and
 * a failure stands in the window it happened in (docs/ARCHITECTURE.md §133).
 */
const SRC = path.resolve(__dirname, '..');

/** What was there before §133, each with how many. A new one is not to be added; one that goes is to be taken off. */
const LEFT: Record<string, number> = {
  'components/instructors/InstructorModal.tsx': 2,
  'components/scheduling/CalendarSync.tsx': 1,
  'components/scheduling/TimeOffManager.tsx': 1,
  // Only the instructor's "No-show" is still reached.
  'hooks/useLessonStatusActions.ts': 3,
  'pages/NotificationHistory.tsx': 2,
  'pages/NotificationSettings.tsx': 1,
};

const uses = (code: string) =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1')
    .match(/(?<![\w$.'"-])(?:(?:window|globalThis|self)\s*\.\s*)?(?:confirm|alert|prompt)\s*\(/g)?.length ?? 0;

describe("the browser's own confirm, alert and prompt", () => {
  it('are not used again', () => {
    const found = Object.fromEntries(
      (fs.readdirSync(SRC, { recursive: true }) as string[])
        .map((name) => name.split(path.sep).join('/'))
        .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
        .map((name) => [name, uses(fs.readFileSync(path.join(SRC, name), 'utf8'))] as const)
        .filter(([, count]) => count > 0)
    );
    expect(found).toEqual(LEFT);
  });

  it.each(["if (window.confirm('Sure?')) go();", "if (confirm('Sure?')) go();", "alert('Saved');", "const name = window.prompt ('Name');", "globalThis.alert('x')"])('%s is found', (code) => {
    expect(uses(code)).toBe(1);
  });

  it.each(["// window.confirm('Sure?')", '/* alert("x") */', 'onConfirm(note)', 'dialog.confirm()', 'const confirmation = 1', '<Ask question="Sure?" />', "installEvent.prompt()"])('%s is left alone', (code) => {
    expect(uses(code)).toBe(0);
  });
});
