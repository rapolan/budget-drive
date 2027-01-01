import type React from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { AxiosError, type AxiosAdapter } from 'axios';
import { apiClient } from '@/api/client';
import type { FeeFlagHistoryEntry } from '@/api/feeFlags';
import type { Lesson, Student } from '@/types';
import type { Slot } from './lessonsPage';

/**
 * Home over a fake server, with the real api modules: what is asked for, and
 * what the real server would refuse (viewer: docs/ARCHITECTURE.md §70, §73),
 * is seen at the network. Each test file mocks the two contexts with
 * `authContext` and `tenantContext` below.
 */
export type HomeRole = 'owner' | 'admin' | 'staff' | 'viewer';

export const TODAY = '2026-08-17'; // a Monday
export const at = (today: string, currentTime: string) => ({
  timezone: 'America/Los_Angeles',
  today,
  tomorrow: '',
  currentTime,
  weekStart: '2026-08-16',
  weekEnd: '2026-08-22',
  monthBoundaries: { start: '2026-08-01', end: '2026-08-31' },
});

const start = () => ({
  role: 'owner' as HomeRole,
  settings: { enableCertificates: true, staffCanIssueCertificates: false, cancellationFeeAmount: '50.00', cancellationFeeWindowHours: 24 } as Record<string, unknown>,
  tenantNow: at(TODAY, '12:00'),
  lessons: [] as Lesson[],
  students: [] as Student[],
  instructors: [
    { id: 'i1', fullName: 'Marcus Webb', status: 'active' },
    { id: 'i2', fullName: 'Devon Ashby', status: 'active' },
  ] as { id: string; fullName: string; status: string }[],
  /** What find-slots answers, whatever the dates asked for. */
  slots: [] as Slot[],
  scheduling: { defaultLessonDuration: 120, bufferTimeBetweenLessons: 15, defaultMaxStudentsPerDay: 4 } as Record<string, unknown>,
  payments: [] as object[],
  fees: [] as FeeFlagHistoryEntry[],
  noShows: [] as object[],
  /** Who GET /students/overview?step=finish finds (§108). */
  toFinish: [] as string[],
  licenses: [] as object[],
  approvals: { waiting: 0, myPending: 0 },
  held: { count: 0, days: 45, instructors: [] as object[] },
  people: [] as object[],
  /** "METHOD /path" to an HTTP status to fail it with. */
  fail: {} as Record<string, number>,
  /** Holds every write until settled. */
  hold: null as Promise<void> | null,
  /** Holds one request until settled, chosen by what it asks for. */
  holdWhen: (() => undefined) as (call: string, query: Record<string, string>) => Promise<void> | undefined,
  calls: [] as string[],
  /** The same calls, with what they asked for. */
  requests: [] as { call: string; query: Record<string, string>; body: any }[],
  bodies: [] as unknown[],
  refused: [] as string[],
});

export const home = start();
export const resetHome = () => Object.assign(home, start());

export const authContext = { useAuth: () => ({ user: { id: 'u', role: home.role } }) };
export const tenantContext = { useTenant: () => home };

const nameOf = (list: { id: string; fullName?: string | null }[], id: string) => list.find((x) => x.id === id)?.fullName ?? '';

/** The backend's own rule (dashboardService.getReviewQueue): still scheduled, end time passed, oldest first. */
function reviewQueue() {
  const { today, currentTime } = home.tenantNow;
  const past = home.lessons
    .filter((l) => l.status === 'scheduled' && `${l.date} ${l.endTime.slice(0, 5)}` < `${today} ${currentTime}`)
    .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
    .map((l) => ({ ...l, studentName: nameOf(home.students, l.studentId), instructorName: nameOf(home.instructors, l.instructorId) }));
  const dates = [...new Set(past.map((l) => String(l.date)))];
  return { totalCount: past.length, days: dates.map((date) => ({ date, overdue: false, lessons: past.filter((l) => String(l.date) === date) })) };
}

const VIEWER_REFUSED = /^(?!GET )|^GET \/(payments|approvals|dashboard\/getting-started|availability\/all|availability\/instructor)/;
/** Reads that are sent as a POST. */
const COMPUTES = 'POST /availability/find-slots';

const adapter: AxiosAdapter = async (config) => {
  const url = config.url ?? '';
  const [path, search = ''] = url.split('?');
  const query = Object.fromEntries(new URLSearchParams(search));
  const method = (config.method ?? 'get').toUpperCase();
  const call = `${method} ${path}`;
  const write = method !== 'GET' && call !== COMPUTES;
  const body = config.data ? JSON.parse(String(config.data)) : undefined;
  home.calls.push(call);
  home.requests.push({ call, query, body });
  if (write) home.bodies.push(body ?? {});
  const done = (data: unknown) => ({ data: { success: true, data }, status: 200, statusText: 'OK', headers: {}, config });
  const fail = (status: number, error = `Refused ${status}`) => {
    const response = { data: { success: false, error }, status, statusText: 'Error', headers: {}, config };
    return new AxiosError('failed', 'ERR_BAD_REQUEST', config, null, response);
  };

  if (home.role === 'viewer' && VIEWER_REFUSED.test(call)) {
    home.refused.push(call);
    throw fail(403);
  }
  if (write && home.hold) await home.hold;
  await home.holdWhen(call, query);
  if (home.fail[call]) throw fail(home.fail[call]);

  const mark = path.match(/^\/lessons\/([^/]+)\/(complete|no-show|cancel)$/);
  if (mark) {
    const status = { complete: 'completed', 'no-show': 'no_show', cancel: 'cancelled' }[mark[2]] as Lesson['status'];
    // lessonService.markLesson: only a correction changes a lesson that was already marked.
    if (!body?.allowCorrection && home.lessons.some((l) => l.id === mark[1] && l.status !== 'scheduled')) throw fail(409, 'Lesson is already marked and cannot be transitioned again');
    home.lessons = home.lessons.map((l) => (l.id === mark[1] ? { ...l, status } : l));
    if (status === 'no_show') home.noShows = [{ studentId: 's1', studentName: 'Ava Mitchell', noShowDate: TODAY, notificationId: 'n1' }];
    return done({ id: mark[1], status });
  }
  if (/^\/dashboard\/alerts\/.*\/dismiss$/.test(path)) {
    home.noShows = [];
    return done(null);
  }
  if (call === 'GET /lessons/date-range') {
    return done(home.lessons.filter((l) => String(l.date) >= query.startDate && String(l.date) <= query.endDate));
  }
  if (call === 'POST /lessons') {
    home.lessons = [...home.lessons, { ...lessonAt('New Booking', '09:00', '10:00'), ...body, id: 'booked' }];
    return done({ id: 'booked' });
  }
  if (call === COMPUTES) {
    return done(home.slots.map((s) => ({ ...s, startTime: '', endTime: '', vehicleId: null, duration: body?.duration, available: true })));
  }
  if (call === 'GET /students/overview') {
    if (!['owner', 'admin', 'staff'].includes(home.role)) throw fail(403);
    const found = query.step === 'finish' ? home.toFinish : [];
    const rows = found.slice(0, Number(query.limit)).map((fullName) => ({ id: `s-${fullName}`, fullName, firstName: fullName.split(' ')[0], lastName: fullName.split(' ').slice(1).join(' ') }));
    const answer = done(rows);
    return { ...answer, data: { ...answer.data, pagination: { page: 1, limit: Number(query.limit), total: found.length, totalPages: 1 }, counts: { toFinish: found.length } } };
  }
  const feesOf = path.match(/^\/students\/([^/]+)\/fee-flags\/history$/);
  if (feesOf) return done(home.fees.filter((f) => f.studentId === decodeURIComponent(feesOf[1])));
  const student = path.match(/^\/students\/([^/]+)$/);
  if (student) return done(home.students.find((s) => s.id === student[1]) ?? null);

  const answers: Record<string, unknown> = {
    '/lessons': home.lessons,
    '/students': home.students,
    '/instructors': home.instructors,
    '/payments': home.payments,
    '/dashboard/review-queue': reviewQueue(),
    '/dashboard/no-show-alerts': home.noShows,
    '/dashboard/license-expiry-alerts': home.licenses,
    // Counts that are all done: the checklist stays away.
    '/dashboard/getting-started-counts': { instructorCount: 1, vehicleCount: 1, studentCount: 1, lessonCount: 1 },
    '/approvals/summary': home.approvals,
    '/certificate-stock/held-too-long': home.held,
    '/search/people': home.people,
    '/availability/settings': home.scheduling,
  };
  return done(answers[path] ?? []);
};

const realAdapter = apiClient.defaults.adapter;
const realMatchMedia = window.matchMedia;

/** `width`: the window, in CSS pixels. `wide: false` is a phone. */
export function installHome({ wide = true, width = wide ? 1366 : 375 }: { wide?: boolean; width?: number } = {}) {
  resetHome();
  apiClient.defaults.adapter = adapter;
  window.matchMedia = ((query: string) => {
    const least = query.match(/min-width: (\d+)px/);
    return { matches: least !== null && width >= Number(least[1]), media: query, addEventListener: () => {}, removeEventListener: () => {} };
  }) as unknown as typeof window.matchMedia;
}

export function removeHome() {
  apiClient.defaults.adapter = realAdapter;
  window.matchMedia = realMatchMedia;
}

/** Where the app is now: the path, and what was handed to it. */
export const place = { path: '', state: null as unknown };
/** The phone's Back button. */
export const pressBack = { now: () => {} };
const Place = () => {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  pressBack.now = () => navigate(-1);
  Object.assign(place, { path: pathname + search, state });
  return null;
};

export function renderHome(page: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      {/* The page before Home: where Back goes when nothing on Home takes it. */}
      <MemoryRouter initialEntries={['/before', '/']} initialIndex={1}>
        <Place />
        {page}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

let next = 0;
export const student = (fullName: string, more: object = {}): Student =>
  ({ id: `s-${fullName}`, tenantId: 't', fullName, email: null, phone: '', enrollmentDate: '2026-08-10', createdAt: '2026-08-10', updatedAt: '2026-08-10', ...more }) as unknown as Student;

export const lessonAt = (fullName: string, startTime: string, endTime: string, more: object = {}): Lesson =>
  ({
    id: `l${(next += 1)}`,
    tenantId: 't',
    studentId: `s-${fullName}`,
    studentName: fullName,
    instructorId: 'i1',
    date: TODAY,
    startTime: `${startTime}:00`,
    endTime: `${endTime}:00`,
    duration: '60.00',
    lessonType: 'behind_wheel',
    status: 'scheduled',
    cost: '100.00',
    ...more,
  }) as unknown as Lesson;

/** Lessons, and the students they are for. */
export function book(...lessons: Lesson[]) {
  home.lessons.push(...lessons);
  for (const l of lessons) {
    if (!home.students.some((s) => s.id === l.studentId)) home.students.push(student(String(l.studentName)));
  }
}
