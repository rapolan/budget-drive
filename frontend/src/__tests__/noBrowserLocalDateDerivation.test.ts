import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Frontend counterpart to backend/src/__tests__/noServerLocalDateDerivation.test.ts
// (Constraint B, mirrored client-side). Every file the frontend browser-time
// audit touched (docs/ARCHITECTURE.md §7) must never derive a date/wall-clock
// value from the BROWSER's own clock - only ever from a tenant-resolved value
// already threaded through (tenantNow, startTimeLocal/endTimeLocal, etc.).
//
// Uses import.meta.url + node:path instead of __dirname so this typechecks
// under the frontend's ESM tsconfig, and deliberately does NOT resolve a
// relative URL against import.meta.url - see progressCalculationOwnership.test.ts
// for why (jsdom shadows the global URL constructor).
//
// Forbidden patterns (a date/wall-clock value derived from BROWSER-local
// time instead of a tenant-resolved value):
//   - toISOString().split('T'  - reads the UTC calendar date, not tenant's
//   - .getFullYear() / .getMonth() / .getDate() / .getDay()  - browser-local
//     calendar getters
//   - .getHours() / .getMinutes()  - browser-local wall-clock getters
//     (frontend-specific: the SmartBookingForm/TodaysScheduleWidget bug class,
//     not present in the backend's version of this test)
//   - bare `new Date()` with no arguments - the browser-"now" pattern
//
// Each forbidden pattern may appear on an ALLOWLISTED line only - a line
// documented inline (in the source file itself) as a legitimate use. The
// two recurring legitimate categories across these files:
//   (a) Calendar-day arithmetic on a Date that was itself already built
//       from a tenant-resolved YYYY-MM-DD string (via parseLocalDate) or
//       copy-constructed from such a Date - reading .getDay()/.getDate()/
//       .setDate() on it is pure calendar-grid math, not a fresh read of
//       the browser's instant. This is the same reasoning documented in
//       frontend/src/utils/timeFormat.ts's own parseLocalDate/
//       formatLocalDate/addCalendarDays.
//   (b) timeFormat.ts's own primitives, which are the safe building blocks
//       every other file in this list calls instead of touching Date
//       directly - they are the ONE place this arithmetic legitimately
//       happens, mirroring tenantTime.ts's role on the backend.
//
// Dashboard.tsx and studentStatus.ts (per docs/ARCHITECTURE.md §7's
// pre-hydration/required-parameter decisions) must never contain a
// browser-Date FALLBACK or a defaulted `now` parameter - but calendar-grid
// math under category (a) on an already tenant-anchored Date is still
// legitimate in Dashboard.tsx and is allowlisted below like any other file;
// what's categorically absent is any `new Date()` used as a placeholder
// value or default parameter.

const TARGET_FILES = [
  'src/pages/Dashboard.tsx',
  'src/pages/Lessons.tsx',
  // feat/new-lessons-calendar (ARCHITECTURE section 105): what took the place of
  // LessonsCalendarView, InstructorWeeklySchedule and the date math in Lessons.
  'src/utils/lessonsCalendar.ts',
  'src/hooks/useOpenTimes.ts',
  'src/components/calendar/CalendarControls.tsx',
  'src/components/calendar/WeekGrid.tsx',
  'src/components/calendar/MonthView.tsx',
  'src/components/calendar/LessonsList.tsx',
  'src/components/calendar/listFilters.ts',
  'src/components/lessons/LessonAudit.tsx',
  'src/components/lessons/LessonBesidePanel.tsx',
  'src/utils/studentStatus.ts',
  'src/components/lessons/TodaysScheduleWidget.tsx',
  'src/components/common/DateRangeFilter.tsx',
  'src/components/scheduling/SmartBookingForm/index.tsx',
  // fix/time-off-date-display (ARCHITECTURE section 60). Note this scan
  // cannot see `new Date(dateOnlyString)` itself - that is covered by
  // TimeOffManager.hostileClock.test.tsx; it keeps the other browser-clock
  // patterns out of the file.
  'src/components/scheduling/TimeOffManager.tsx',
  'src/utils/timeFormat.ts',
  // fix/date-decisions (ARCHITECTURE section 61). As with TimeOffManager,
  // this scan cannot see `new Date(dateOnlyString)` itself - the decisions
  // are covered behaviourally by dateDecisions.hostileClock.test.tsx; the
  // scan keeps browser-clock patterns out of these files from now on.
  'src/utils/age.ts',
  'src/utils/turning18.ts',
  'src/pages/Instructors.tsx',
  'src/pages/Archive.tsx',
  'src/pages/Students.tsx',
  // feat/students-cards (section 108): the words on a card start from tenantNow.
  'src/utils/studentCards.ts',
  'src/hooks/useStudentOverview.ts',
  'src/components/students/overview/CallPanel.tsx',
  'src/hooks/useFollowUp.ts',
  // feat/student-page (section 111)
  'src/pages/Student.tsx',
  'src/components/students/page/StudentTop.tsx',
  'src/components/students/page/LessonsPart.tsx',
  'src/components/students/page/MoreParts.tsx',
  'src/components/students/page/words.ts',
  'src/components/students/page/useStudentParts.ts',
  'src/components/students/overview/useStudentForms.tsx',
  'src/components/students/StudentModal.tsx',
  // fix/date-display (ARCHITECTURE section 62); StudentModal and Instructors
  // are already listed above. The display fixes themselves are covered by the
  // "(fix/date-display)" hostile-clock blocks in each screen's own test file.
  'src/components/payments/PaymentModal.tsx',
  'src/pages/Certificates.tsx',
  'src/pages/Payments.tsx',
  // feat/new-home (ARCHITECTURE section 104): Home's clock, its day and lists.
  'src/hooks/useSchoolClock.ts',
  'src/hooks/useNeedsYou.ts',
  'src/utils/homeDay.ts',
  'src/hooks/useHomeDays.ts',
  'src/hooks/useLessonsRange.ts',
  'src/components/home/DayCard.tsx',
  'src/components/home/WeekStrip.tsx',
  'src/components/home/DayGrid.tsx',
  'src/components/home/LessonSummary.tsx',
  'src/components/home/MarkLessonDialog.tsx',
  'src/components/home/ToMark.tsx',
  'src/components/home/PhoneHome.tsx',
  'src/components/home/PhoneDay.tsx',
  'src/components/home/ToDo.tsx',
  'src/components/home/MarkLessons.tsx',
  'src/components/home/TodayList.tsx',
];

const testDir = dirname(fileURLToPath(import.meta.url));

function readSource(relativePath: string): string {
  return readFileSync(resolve(testDir, '..', '..', relativePath), 'utf8');
}

// Per-file allowlisted line snippets - a forbidden-pattern match is only
// permitted on a line that contains one of these exact substrings.
const ALLOWLIST: Record<string, string[]> = {
  'src/pages/Lessons.tsx': [],
  'src/utils/studentStatus.ts': [],
  'src/components/lessons/TodaysScheduleWidget.tsx': [],
  'src/components/common/DateRangeFilter.tsx': [],
  'src/components/scheduling/SmartBookingForm/index.tsx': [],
  'src/components/scheduling/TimeOffManager.tsx': [],
  // fix/date-display (section 62): no browser-clock patterns at all.
  'src/components/payments/PaymentModal.tsx': [],
  'src/pages/Certificates.tsx': [],
  'src/pages/Payments.tsx': [],
  // fix/date-decisions (section 61): no browser-clock patterns at all.
  'src/utils/age.ts': [],
  'src/utils/turning18.ts': [],
  'src/pages/Instructors.tsx': [],
  'src/pages/Archive.tsx': [],
  'src/pages/Students.tsx': [],
  'src/utils/studentCards.ts': [],
  'src/hooks/useStudentOverview.ts': [],
  'src/components/students/overview/CallPanel.tsx': [],
  'src/hooks/useFollowUp.ts': [
    // A real instant - the moment staff marked the student contacted - sent
    // to the server as a timestamp, not a calendar-day decision.
    `studentsApi.update(student.id, { lastContactedAt: new Date() }),`,
  ],
  'src/components/students/StudentModal.tsx': [
    // Required-by-type filler on a staged guardian's display card; never
    // shown or saved.
    `createdAt: new Date(),`,
    `updatedAt: new Date(),`,
    // Form prefills from a DATE value: `new Date(utcMidnightIso).toISOString()`
    // reads the day back in UTC, so it round-trips to the same day in every
    // zone (verified under TZ=America/Los_Angeles - ARCHITECTURE section 46).
    `dateOfBirth: student.dateOfBirth ? new Date(student.dateOfBirth).toISOString().split('T')[0] : '',`,
    `? new Date(student.learnerPermitIssueDate).toISOString().split('T')[0]`,
    `? new Date(student.learnerPermitExpiration).toISOString().split('T')[0]`,
    `? new Date(driverTrainingEnrollment.externalDeCompletedDate).toISOString().split('T')[0]`,
  ],
  'src/utils/timeFormat.ts': [
    // parseLocalDate/formatLocalDate/addCalendarDays are the module's own
    // primitives - the ONE place this arithmetic legitimately happens on an
    // already-unambiguous, already-resolved date string, so every other
    // file in this list can call them instead of touching Date itself.
    `const year = date.getFullYear();`,
    `const month = String(date.getMonth() + 1).padStart(2, '0');`,
    `const day = String(date.getDate()).padStart(2, '0');`,
    `date.setDate(date.getDate() + days);`,
  ],
};

const FORBIDDEN_PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: `toISOString().split('T'`, pattern: /toISOString\(\)\.split\('T'/g },
  { name: '.getFullYear()', pattern: /\.getFullYear\(\)/g },
  { name: '.getMonth()', pattern: /\.getMonth\(\)/g },
  { name: '.getDate()', pattern: /\.getDate\(\)/g },
  { name: '.getDay()', pattern: /\.getDay\(\)/g },
  { name: '.getHours()', pattern: /\.getHours\(\)/g },
  { name: '.getMinutes()', pattern: /\.getMinutes\(\)/g },
  { name: 'bare new Date()', pattern: /new Date\(\)/g },
];

describe('no browser-local date derivation (frontend Constraint B mirror)', () => {
  for (const file of TARGET_FILES) {
    it(`${file}: every forbidden-pattern match is on an allowlisted line`, () => {
      const source = readSource(file);
      const lines = source.split('\n');
      const allowlist = ALLOWLIST[file] ?? [];

      const violations: string[] = [];

      lines.forEach((line, index) => {
        const trimmed = line.trim();
        // Skip comment lines - this test scans executable code for the
        // forbidden patterns, not prose that mentions them while
        // documenting the rule itself.
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
          return;
        }

        for (const { name, pattern } of FORBIDDEN_PATTERNS) {
          pattern.lastIndex = 0;
          if (!pattern.test(line)) continue;

          const isAllowlisted = allowlist.some((snippet) => line.includes(snippet));
          if (!isAllowlisted) {
            violations.push(`line ${index + 1} (${name}): ${line.trim()}`);
          }
        }
      });

      expect(violations, `${file} has non-allowlisted browser-local date derivation:\n${violations.join('\n')}`).toEqual([]);
    });
  }

  it('every allowlisted snippet still exists verbatim in its file (catches stale allowlist entries)', () => {
    for (const [file, snippets] of Object.entries(ALLOWLIST)) {
      const source = readSource(file);
      for (const snippet of snippets) {
        expect(source, `${file}'s allowlist references a snippet no longer present: ${snippet}`).toContain(snippet);
      }
    }
  });
});
