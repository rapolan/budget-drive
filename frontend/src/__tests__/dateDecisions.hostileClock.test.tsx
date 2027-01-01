import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { instructorsApi, lessonsApi, studentsApi } from '@/api';
import type { Student, Lesson, ActiveEnrollmentSummary, Instructor } from '@/types';
import type { ArchivedStudentEntry } from '@/api/students';
import { calculateAge } from '@/utils/age';
import { needsTurning18Alert } from '@/utils/turning18';
import { studentNeedsFollowup, getFollowupReason, computeStudentStatus } from '@/utils/studentStatus';
import { addCalendarDays, parseLocalDate } from '@/utils/timeFormat';
import { InstructorsPage } from '@/pages/Instructors';
import { ArchivePage } from '@/pages/Archive';

/**
 * fix/date-decisions (docs/ARCHITECTURE.md section 61): date bugs that
 * changed a DECISION, each at its exact edge, with the browser in
 * America/Los_Angeles (west of UTC) and Pacific/Auckland (east of UTC).
 *
 * A DATE value (birth date, permit expiration, lesson/enrollment date) comes
 * from the API as midnight UTC on that day. The old code ran `new Date()` on
 * it and compared in the browser's zone: in Los Angeles that is the PREVIOUS
 * evening (a day early); in Auckland it is noon the SAME day (12 hours late
 * for "days since" counts). Each block:
 *   - switches the process time zone at runtime and proves the switch is real;
 *   - pins only `Date` (vi.useFakeTimers({ toFake: ['Date'] })) to 10:00 local
 *     on the school's today, so code that read the browser clock (the old
 *     calculateAge, the old Instructors stat) sees the same day the school does
 *     and the test isolates the date-parsing bug itself.
 *
 * Which zone exposes the old bug depends on the edge: Los Angeles for the age,
 * permit, 14-day cancellation, 7-day enrollment, 60/61-day inactivity,
 * lesson-on-the-1st and month-heading edges; Auckland for the 14-day gap edge
 * (day 14 was counted as 13.5). Both must pass on the new code.
 */

const mocks = vi.hoisted(() => ({ tenantNow: null as unknown }));

// The signed-in role - some actions are owner/admin only (§72). Owner
// unless a test says otherwise.
const authRole = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: authRole.role } }),
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ tenantNow: mocks.tenantNow }),
}));

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    instructorsApi: { ...actual.instructorsApi, getAll: vi.fn() },
    lessonsApi: { ...actual.lessonsApi, getAll: vi.fn() },
    studentsApi: {
      ...actual.studentsApi,
      getArchiveWorklist: vi.fn(),
      getHeldStudents: vi.fn(),
      getArchived: vi.fn(),
    },
  };
});

/** A DATE value exactly as the API sends it: that calendar day at UTC midnight. */
const day = (dateStr: string) => `${dateStr}T00:00:00.000Z` as unknown as Date;

function student(overrides: Partial<Student> = {}): Student {
  return {
    id: 'student-1',
    tenantId: 'tenant-1',
    fullName: 'Test Student',
    dateOfBirth: day('2000-01-01'),
    createdAt: day('2026-01-01'),
    updatedAt: day('2026-01-01'),
    ...overrides,
  } as Student;
}

function enrollment(enrollmentDate: string): ActiveEnrollmentSummary {
  return {
    id: 'enrollment-1',
    programType: 'driver_training',
    status: 'active',
    enrollmentDate: day(enrollmentDate),
    completed: false,
    completionReason: null,
    withdrawnReason: null,
  };
}

function lesson(dateStr: string, status: Lesson['status'], overrides: Partial<Lesson> = {}): Lesson {
  return {
    id: `lesson-${dateStr}-${status}`,
    tenantId: 'tenant-1',
    studentId: 'student-1',
    instructorId: 'instructor-1',
    vehicleId: null,
    date: day(dateStr),
    startTime: '10:00',
    endTime: '12:00',
    duration: 120,
    lessonType: 'behind_wheel',
    status,
    cost: 50,
    completionVerified: true,
    createdAt: day(dateStr),
    updatedAt: day(dateStr),
    ...overrides,
  } as Lesson;
}

/** Pin the browser's Date to 10:00 local on `todayStr` (after the zone switch). */
function pinBrowserClock(todayStr: string) {
  const [y, m, d] = todayStr.split('-').map(Number);
  vi.setSystemTime(new Date(y, m - 1, d, 10, 0, 0));
}

function tenantNowFor(todayStr: string, monthStart: string, monthEnd: string) {
  return {
    timezone: 'America/Los_Angeles',
    today: todayStr,
    tomorrow: addCalendarDays(todayStr, 1),
    currentTime: '10:00',
    weekStart: todayStr,
    weekEnd: addCalendarDays(todayStr, 6),
    monthBoundaries: { start: monthStart, end: monthEnd },
  };
}

function withQueryClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

for (const zone of [
  { tz: 'America/Los_Angeles', utcMidnightLocalDay: 31 },
  { tz: 'Pacific/Auckland', utcMidnightLocalDay: 1 },
]) {
  describe(`date decisions - browser in ${zone.tz}`, () => {
    const ORIGINAL_TZ = process.env.TZ;

    beforeEach(() => {
      process.env.TZ = zone.tz;
      vi.useFakeTimers({ toFake: ['Date'] });
      sessionStorage.clear();
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
      cleanup();
      vi.useRealTimers();
      vi.clearAllMocks();
      process.env.TZ = ORIGINAL_TZ;
    });

    it('the time-zone switch is really in effect (otherwise this block proves nothing)', () => {
      expect(new Date('2026-09-01T00:00:00.000Z').getDate()).toBe(zone.utcMidnightLocalDay);
    });

    // ---- 1. Age (decides minor status) --------------------------------------
    describe('1. age turns over ON the birthday, not the day before', () => {
      const DOB = day('2008-12-02'); // turns 18 on 2026-12-02

      it('birthday eve (2026-12-01): still 17', () => {
        pinBrowserClock('2026-12-01');
        expect(calculateAge(DOB, '2026-12-01')).toBe(17);
      });

      it('birthday (2026-12-02): 18', () => {
        pinBrowserClock('2026-12-02');
        expect(calculateAge(DOB, '2026-12-02')).toBe(18);
      });

      it('the turning-18 alert does not fire on the eve, and does on the birthday', () => {
        const underBooked = student({
          dateOfBirth: DOB,
          progress: { track: 'hours', hoursCompleted: 2, hoursScheduled: 0, hoursRequired: 6, hoursToBook: 4, needsDateOfBirth: false } as Student['progress'],
        });
        pinBrowserClock('2026-12-01');
        expect(needsTurning18Alert(underBooked, '2026-12-01')).toBe(false);
        pinBrowserClock('2026-12-02');
        expect(needsTurning18Alert(underBooked, '2026-12-02')).toBe(true);
      });

      it('unknown school today (tenantNow still loading) gives an unknown age, never a browser-clock guess', () => {
        expect(calculateAge(DOB, undefined)).toBeNull();
      });

      it('a Feb 29 birthday counts from Mar 1 in a non-leap year', () => {
        expect(calculateAge(day('2008-02-29'), '2026-02-28')).toBe(17);
        expect(calculateAge(day('2008-02-29'), '2026-03-01')).toBe(18);
      });
    });

    // ---- 2. Learner permit --------------------------------------------------
    describe('2. a learner permit is valid through its expiration date', () => {
      const permitStudent = student({ learnerPermitExpiration: day('2026-12-01') });

      it("permit's last day (2026-12-01): not expired, no 'Permit expired' flag", () => {
        const today = '2026-12-01';
        pinBrowserClock(today);
        const now = parseLocalDate(today);
        expect(studentNeedsFollowup(permitStudent, [], now, enrollment(today), '00:00')).toBe(false);
        expect(getFollowupReason(permitStudent, [], now, enrollment(today))).not.toBe('Permit expired - urgent');
      });

      it('the day after (2026-12-02): expired and flagged as urgent', () => {
        const today = '2026-12-02';
        pinBrowserClock(today);
        const now = parseLocalDate(today);
        expect(studentNeedsFollowup(permitStudent, [], now, enrollment(today), '00:00')).toBe(true);
        expect(getFollowupReason(permitStudent, [], now, enrollment(today))).toBe('Permit expired - urgent');
      });
    });

    // ---- 3. Day-count thresholds --------------------------------------------
    describe('3. day-count alerts change on the exact day', () => {
      const TODAY = '2026-08-27';
      const ago = (n: number) => addCalendarDays(TODAY, -n);
      const ENROLLED_LONG_AGO = enrollment(ago(200));
      // `now` is what callers pass: the school's today at LOCAL midnight. It
      // must be built AFTER the zone switch (beforeEach), not when the file
      // loads, or every block would get the machine's own midnight.
      let now: Date;

      beforeEach(() => {
        pinBrowserClock(TODAY);
        now = parseLocalDate(TODAY);
      });

      it('cancelled lesson 14 days ago is still flagged; 15 days ago is not (14-day window)', () => {
        expect(studentNeedsFollowup(student(), [lesson(ago(14), 'cancelled')], now, ENROLLED_LONG_AGO, '00:00')).toBe(true);
        expect(getFollowupReason(student(), [lesson(ago(14), 'cancelled')], now, ENROLLED_LONG_AGO)).toBe('Cancelled lesson 14 days ago');
        expect(studentNeedsFollowup(student(), [lesson(ago(15), 'cancelled')], now, ENROLLED_LONG_AGO, '00:00')).toBe(false);
      });

      it('last completed lesson 13 days ago is not flagged; 14 days ago is (gap alert starts on day 14)', () => {
        expect(studentNeedsFollowup(student(), [lesson(ago(13), 'completed')], now, ENROLLED_LONG_AGO, '00:00')).toBe(false);
        expect(studentNeedsFollowup(student(), [lesson(ago(14), 'completed')], now, ENROLLED_LONG_AGO, '00:00')).toBe(true);
        expect(getFollowupReason(student(), [lesson(ago(14), 'completed')], now, ENROLLED_LONG_AGO)).toBe('14 days since last lesson');
      });

      it('60 days since the last lesson is still "Needs Attention"; 61 days is "Inactive"', () => {
        const at60 = computeStudentStatus(student(), [lesson(ago(60), 'completed')], now, ENROLLED_LONG_AGO, '00:00');
        expect(at60.status).toBe('needs_attention');
        const at61 = computeStudentStatus(student(), [lesson(ago(61), 'completed')], now, ENROLLED_LONG_AGO, '00:00');
        expect(at61).toMatchObject({ status: 'inactive', reason: 'No activity for 61 days' });
      });

      it('enrolled 7 days ago with no lessons is not flagged yet; 8 days ago is', () => {
        expect(studentNeedsFollowup(student(), [], now, enrollment(ago(7)), '00:00')).toBe(false);
        expect(studentNeedsFollowup(student(), [], now, enrollment(ago(8)), '00:00')).toBe(true);
        expect(getFollowupReason(student(), [], now, enrollment(ago(8)))).toBe('Enrolled 8 days ago, no lessons booked');
      });
    });

    // ---- 4. Instructors "Lessons This Month" ---------------------------------
    describe('4. a lesson on the 1st counts toward its own month', () => {
      it('September: lessons on Sep 1 and Sep 30 count, Aug 31 does not', async () => {
        pinBrowserClock('2026-09-15');
        mocks.tenantNow = tenantNowFor('2026-09-15', '2026-09-01', '2026-09-30');
        vi.mocked(instructorsApi.getAll).mockResolvedValue({
          success: true,
          data: [{ id: 'instructor-1', fullName: 'Pat Instructor', status: 'active' } as Instructor],
        } as unknown as Awaited<ReturnType<typeof instructorsApi.getAll>>);
        vi.mocked(lessonsApi.getAll).mockResolvedValue({
          data: [lesson('2026-08-31', 'completed'), lesson('2026-09-01', 'completed'), lesson('2026-09-30', 'completed')],
          pagination: { page: 1, limit: 1000, total: 3, totalPages: 1 },
        } as unknown as Awaited<ReturnType<typeof lessonsApi.getAll>>);

        withQueryClient(<InstructorsPage />);

        const label = await screen.findByText('Lessons This Month');
        const card = label.parentElement as HTMLElement;
        expect(await within(card).findByText('2')).toBeInTheDocument();
      });
    });

    // ---- 5. Archive month headings -------------------------------------------
    describe('5. sealed-archive month headings name the right month', () => {
      it('September records sit under "September", August records under "August"', async () => {
        pinBrowserClock('2026-10-05');
        vi.mocked(studentsApi.getArchiveWorklist).mockResolvedValue({ success: true, data: [] });
        vi.mocked(studentsApi.getHeldStudents).mockResolvedValue({ success: true, data: [] });
        vi.mocked(studentsApi.getArchived).mockResolvedValue({ success: true, data: [
          { studentId: 's-sep', studentName: 'Sep Student', archivedAt: '2026-09-15T18:00:00.000Z', archiveHash: 'a', archiveLedgerTxid: null, programTypes: ['driver_training'] },
          { studentId: 's-aug', studentName: 'Aug Student', archivedAt: '2026-08-20T18:00:00.000Z', archiveHash: 'b', archiveLedgerTxid: null, programTypes: ['driver_training'] },
        ] as ArchivedStudentEntry[] });

        withQueryClient(<ArchivePage />);
        await userEvent.setup({ advanceTimers: () => undefined }).click(screen.getByRole('tab', { name: /sealed archive/i }));

        const september = await screen.findByText('September');
        expect(september.parentElement).toHaveTextContent('Sep Student');
        const august = screen.getByText('August');
        expect(august.parentElement).toHaveTextContent('Aug Student');
        expect(screen.queryByText('July')).not.toBeInTheDocument();
      });
    });
  });
}
