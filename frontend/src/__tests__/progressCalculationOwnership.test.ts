import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Constraint A: computeStudentProgress (backend/src/services/studentProgressService.ts)
// must remain the ONLY place progress math happens. No frontend file may
// recompute a percentage or derive a required-lesson count independently -
// every display surface must read percentComplete, lessonsRequired (adults)
// and the four "to do" / "to book" fields (§122) as already-computed.
//
// This mirrors the technique used by backend/src/__tests__/guardianMatching.test.ts
// ("findGuardianCandidates never issues a write query" - spy on a mechanism,
// assert a forbidden pattern is absent), adapted to a static-source-text
// check instead of a query-mock spy, since computeStudentProgress is a pure
// function with no call mechanism to intercept.
//
// Uses import.meta.url + node:path instead of __dirname so this typechecks
// under the frontend's ESM tsconfig. Deliberately does NOT resolve a
// relative URL against import.meta.url (`new URL('.', import.meta.url)`) -
// Vitest's jsdom test environment shadows the global URL constructor, and
// resolving a relative URL through it silently rebases against jsdom's
// http://localhost page origin instead of the file:// module URL, which
// then fails fileURLToPath's scheme check. Converting the file URL to a
// path first, then using node:path's dirname, sidesteps that entirely.

const TARGET_FILES = [
  'src/components/students/StudentProgressBar.tsx',
  'src/components/students/StudentProgressCard.tsx',
  'src/pages/Students.tsx',
  'src/pages/Student.tsx',
  'src/components/students/page/StudentTop.tsx',
  'src/components/students/page/LessonsPart.tsx',
  'src/components/students/page/MoreParts.tsx',
  'src/utils/studentCards.ts',
  'src/components/students/overview/ProgressRing.tsx',
  'src/components/students/overview/StudentCard.tsx',
  'src/components/students/overview/StudentTable.tsx',
  'src/utils/turning18.ts',
  'src/utils/drivingHours.ts',
  'src/utils/hoursElsewhere.ts',
  'src/components/students/overview/HoursElsewhereSheet.tsx',
  'src/components/students/overview/RemoveHoursDialog.tsx',
  'src/components/lessons/LessonBesidePanel.tsx',
  'src/components/lessons/LessonDetailsPanel.tsx',
  'src/components/scheduling/SmartBookingForm/index.tsx',
];

const testDir = dirname(fileURLToPath(import.meta.url));

function readSource(relativePath: string): string {
  return readFileSync(resolve(testDir, '../..', relativePath), 'utf8');
}

describe('progress calculation ownership (Constraint A)', () => {
  it('no frontend display file assigns percentComplete - it is only ever read', () => {
    for (const file of TARGET_FILES) {
      const source = readSource(file);
      expect(source, `${file} must not assign progress.percentComplete`).not.toMatch(/percentComplete\s*[:=]\s*[^,}]/);
    }
  });

  it('no frontend display file computes a required-lesson count with Math.ceil or a lessonsRequired assignment', () => {
    for (const file of TARGET_FILES) {
      const source = readSource(file);
      expect(source, `${file} must not call Math.ceil (that belongs only in computeStudentProgress)`).not.toMatch(/Math\.ceil\(/);
      expect(source, `${file} must not assign lessonsRequired - it may only be read from progress`).not.toMatch(/\blessonsRequired\s*[:=]\s*[^,}]/);
    }
  });

  it('nobody works out what is left to do or to book: it is only ever read', () => {
    const LEFT = 'hoursToDo|hoursToBook|lessonsToDo|lessonsToBook';
    for (const file of TARGET_FILES) {
      const source = readSource(file);
      expect(source, `${file} must not assign it`).not.toMatch(new RegExp(`\\b(${LEFT})\\s*=[^=]`));
      expect(source, `${file} must not subtract hours`).not.toMatch(/hours(Required|Completed)( \?\? 0)?\)? - |- \(?progress\.hours/);
    }
    expect(readSource('src/utils/drivingHours.ts')).toMatch(new RegExp(`progress\\.(${LEFT})`));
  });

  it('StudentProgressBar and the ring on a card read lessonsCompleted/lessonsRequired/displayLabel from the progress payload, not local arithmetic on duration', () => {
    const bar = readSource('src/components/students/StudentProgressBar.tsx');
    expect(bar).toMatch(/progress\.lessonsCompleted/);
    expect(bar).toMatch(/progress\.lessonsRequired/);
    expect(bar).not.toMatch(/\.duration\b/);

    const cards = readSource('src/utils/studentCards.ts');
    expect(cards).toMatch(/progress\.lessonsCompleted/);
    expect(cards).toMatch(/progress\?\.lessonsRequired/);
    expect(cards).toMatch(/progress\.percentComplete/);
    expect(cards).not.toMatch(/\.duration\b/);
    // No lesson-count math from raw lesson arrays.
    for (const file of ['src/pages/Students.tsx', 'src/utils/studentCards.ts'])
      expect(readSource(file)).not.toMatch(/lessons\.filter\([^)]*status[^)]*completed[^)]*\)\.length/);
  });

  it('turning18.ts only reads the hours still to book already on the progress payload - it does not compute lessonsRequired or a percent', () => {
    const source = readSource('src/utils/turning18.ts');
    expect(source).toMatch(/progress\.hoursToBook/);
    expect(source).not.toMatch(/lessonsRequired/);
    expect(source).not.toMatch(/percentComplete\s*[:=]/);
  });

  it('the list renders progress through the shared StudentProgressBar, and every card through the one ring', () => {
    expect(readSource('src/components/students/overview/StudentTable.tsx').match(/<StudentProgressBar\s/g)).toHaveLength(1);
    expect(readSource('src/components/students/overview/StudentCard.tsx').match(/<ProgressRing\s/g)).toHaveLength(1);
    expect(readSource('src/utils/studentCards.ts')).toMatch(/const shown = ring\(student, program\)/);
  });
});
