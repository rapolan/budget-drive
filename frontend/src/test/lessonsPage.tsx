import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AxiosError, type AxiosAdapter } from 'axios';
import type React from 'react';
import { apiClient } from '@/api/client';
import type { FeeFlagHistoryEntry } from '@/api/feeFlags';
import type { Lesson } from '@/types';
import type { HomeRole } from './homePage';

/**
 * The Lessons page over a fake server, with the real api modules (as homePage.tsx
 * does for Home). The server keeps the real one's habits: /lessons gives one page
 * of the newest lessons, and a viewer is refused what §70 refuses them. Its
 * find-slots still ignores the clock, the buffer and time off, which the real
 * one no longer does (docs/ARCHITECTURE.md §106), to test the page's own filter.
 */
export const THURSDAY = '2027-01-14';
export const schoolNow = (today: string, currentTime: string) => ({
  timezone: 'America/Los_Angeles',
  today,
  tomorrow: '',
  currentTime,
  weekStart: '',
  weekEnd: '',
  monthBoundaries: { start: '', end: '' },
});

export interface Slot {
  instructorId: string;
  date: string;
  startTimeLocal: string;
  endTimeLocal: string;
}
export const slot = (instructorId: string, date: string, startTimeLocal: string, endTimeLocal: string): Slot => ({ instructorId, date, startTimeLocal, endTimeLocal });

const start = () => ({
  role: 'owner' as HomeRole,
  settings: { cancellationFeeAmount: '50.00', cancellationFeeWindowHours: 24, defaultLessonCost: '150.00' } as Record<string, unknown>,
  tenantNow: schoolNow(THURSDAY, '13:15'),
  lessons: [] as Lesson[],
  instructors: [
    { id: 'i-dana', fullName: 'Dana Kim', status: 'active' },
    { id: 'i-luis', fullName: 'Luis Ortega', status: 'active' },
  ] as { id: string; fullName: string; status: string }[],
  /** dayOfWeek 0 is Sunday. */
  hours: [] as { instructorId: string; dayOfWeek: number; startTime: string; endTime: string; isActive: boolean }[],
  timeOff: [] as { instructorId: string; startDate: string; endDate: string; startTime: string | null; endTime: string | null; isApproved: boolean }[],
  slots: [] as Slot[],
  scheduling: { defaultLessonDuration: 120, bufferTimeBetweenLessons: 15, defaultMaxStudentsPerDay: 4 } as Record<string, unknown>,
  enrollment: { id: 'e1', progress: { lessonsCompleted: 1, lessonsRequired: 3 }, paymentSummary: { totalPaid: 300, outstandingBalance: 150, paymentStatus: 'partial' } } as object,
  lastNote: null as object | null,
  fees: [] as FeeFlagHistoryEntry[],
  /** "METHOD /path" to an HTTP status to fail it with. */
  fail: {} as Record<string, number>,
  /** What a failed one says. */
  errors: {} as Record<string, string>,
  /** "METHOD /path" held until released. */
  hold: {} as Record<string, Promise<void>>,
  /** The same, chosen by what a request asks for. */
  holdWhen: (() => undefined) as (call: string, query: Record<string, string>) => Promise<void> | undefined,
  calls: [] as { call: string; query: Record<string, string>; body: any }[],
  refused: [] as string[],
});

export const school = start();
export const resetSchool = () => Object.assign(school, start());

export const authContext = { useAuth: () => ({ user: { id: 'u', role: school.role } }) };
export const tenantContext = { useTenant: () => school };

const VIEWER_REFUSED = /^(?!GET )(?!POST \/availability\/find-slots$)|^GET \/(lessons\/numbers|payments|approvals|availability\/all|availability\/instructor)/;

const adapter: AxiosAdapter = async (config) => {
  const [path, search = ''] = (config.url ?? '').split('?');
  const call = `${(config.method ?? 'get').toUpperCase()} ${path}`;
  const query = Object.fromEntries(new URLSearchParams(search));
  const body = config.data ? JSON.parse(String(config.data)) : undefined;
  school.calls.push({ call, query, body });
  const done = (data: unknown, more: object = {}) => ({ data: { success: true, data, ...more }, status: 200, statusText: 'OK', headers: {}, config });
  const fail = (status: number, error = `Refused ${status}`) =>
    new AxiosError('failed', 'ERR_BAD_REQUEST', config, null, { data: { success: false, error }, status, statusText: 'Error', headers: {}, config });

  if (school.role === 'viewer' && VIEWER_REFUSED.test(call)) {
    school.refused.push(call);
    throw fail(403);
  }
  await school.hold[call];
  await school.holdWhen(call, query);
  if (school.fail[call]) throw fail(school.fail[call], school.errors[call]);

  if (call === 'GET /lessons') {
    const [page, limit] = [Number(query.page), Number(query.limit)];
    const newest = [...school.lessons].sort((a, b) => `${b.date}${b.startTime}`.localeCompare(`${a.date}${a.startTime}`));
    return done(newest.slice((page - 1) * limit, page * limit), {
      pagination: { page, limit, total: newest.length, totalPages: Math.max(1, Math.ceil(newest.length / limit)) },
    });
  }
  if (call === 'GET /lessons/search') {
    const [page, limit, today] = [Number(query.page ?? 1), Number(query.limit ?? 50), school.tenantNow.today];
    if (query.from && query.to && query.from > query.to) throw fail(400);
    const teacherOf = (l: Lesson) => school.instructors.find((i) => i.id === l.instructorId)?.fullName ?? 'Gone Teacher';
    const words = (query.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const found = school.lessons.filter(
      (l) =>
        words.every((w) => l.studentName!.toLowerCase().includes(w) || teacherOf(l).toLowerCase().includes(w)) &&
        (!query.from || String(l.date) >= query.from) &&
        (!query.to || String(l.date) <= query.to) &&
        (!query.status || l.status === query.status) &&
        (!query.instructorId || l.instructorId === query.instructorId)
    );
    const at = (l: Lesson) => `${l.date}${l.startTime}`;
    const comingUp = found.filter((l) => String(l.date) >= today).sort((a, b) => at(a).localeCompare(at(b)));
    const past = found.filter((l) => String(l.date) < today).sort((a, b) => at(b).localeCompare(at(a)));
    return done(
      [...comingUp, ...past].slice((page - 1) * limit, page * limit).map((l) => ({ ...l, instructorName: teacherOf(l) })),
      {
        pagination: { page, limit, total: found.length, totalPages: Math.ceil(found.length / limit) },
        counts: { comingUp: comingUp.length, past: past.length },
      }
    );
  }
  if (call === 'GET /lessons/numbers') {
    const { today } = school.tenantNow;
    const day = (by: number) => new Date(Date.parse(`${today}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
    const sunday = -new Date(`${today}T00:00:00Z`).getUTCDay();
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    const mine = school.lessons.filter((l) => !query.instructorId || l.instructorId === query.instructorId).map((l) => ({ ...l, date: String(l.date) }));
    const counted = mine.filter((l) => l.status !== 'cancelled');
    const finished = mine.filter((l) => l.status === 'completed' && l.date.slice(0, 7) === today.slice(0, 7));
    return done({
      today: counted.filter((l) => l.date === today).length,
      thisWeek: counted.filter((l) => l.date >= day(sunday) && l.date <= day(sunday + 6)).length,
      doneThisMonth: finished.length,
      doneMinutesThisMonth: finished.reduce((sum, l) => sum + minutes(l.endTime) - minutes(l.startTime), 0),
    });
  }
  if (call === 'GET /lessons/date-range') {
    return done(school.lessons.filter((l) => String(l.date) >= query.startDate && String(l.date) <= query.endDate));
  }
  const mark = call.match(/^POST \/lessons\/([^/]+)\/(complete|no-show|cancel)$/);
  if (mark) {
    const status = { complete: 'completed', 'no-show': 'no_show', cancel: 'cancelled' }[mark[2]] as Lesson['status'];
    school.lessons = school.lessons.map((l) => (l.id === mark[1] ? { ...l, status } : l));
    if (body.waiveFee) {
      if (!['owner', 'admin'].includes(school.role)) throw fail(403);
      school.fees = school.fees.map((f) => (f.lessonId === mark[1] && f.status === 'outstanding' ? { ...f, status: 'waived' } : f));
    }
    return done({ id: mark[1], status });
  }
  const change = call.match(/^PUT \/lessons\/(.+)$/);
  if (change) {
    school.lessons = school.lessons.map((l) => (l.id === change[1] ? { ...l, ...body } : l));
    return done({ id: change[1] });
  }
  if (call === 'POST /lessons') {
    school.lessons = [...school.lessons, { ...lessonOn(body.date, 'New Booking', body.startTime.slice(0, 5), body.endTime.slice(0, 5)), ...body, id: 'booked' }];
    return done({ id: 'booked' });
  }
  const feesOf = path.match(/^\/students\/([^/]+)\/fee-flags\/history$/);
  if (feesOf) return done(school.fees.filter((f) => f.studentId === decodeURIComponent(feesOf[1])));
  const person = path.match(/^\/students\/([^/]+)$/);
  if (person) {
    const name = decodeURIComponent(person[1]).slice(2);
    return done({ id: person[1], fullName: name, phone: '(555) 607-1144', email: null, address: '512 Third Ave, Chula Vista, CA 91910', enrollments: [school.enrollment] });
  }
  const teacher = path.match(/^\/instructors\/([^/]+)$/);
  if (teacher) return done(school.instructors.find((i) => i.id === teacher[1]) ?? null);
  const off = path.match(/^\/availability\/instructor\/([^/]+)\/time-off$/);
  if (off) return done(school.timeOff.filter((t) => t.instructorId === off[1]));
  if (/last-completed-note$/.test(path)) return done(school.lastNote);

  const answers: Record<string, unknown> = {
    'GET /instructors': school.instructors,
    'GET /availability/all': school.hours,
    'GET /availability/settings': school.scheduling,
    'POST /availability/find-slots': school.slots.map((s) => ({ ...s, startTime: '', endTime: '', vehicleId: null, duration: body?.duration, available: true })),
    'GET /search/people': [{ type: 'student', id: 's-New Student', name: 'New Student', phone: null, email: 'new@example.com', status: 'active', archivedAt: null }],
  };
  return done(answers[call] ?? []);
};

const realAdapter = apiClient.defaults.adapter;
const realMatchMedia = window.matchMedia;

/** `width`: the window, in CSS pixels. */
export function installSchool({ width = 1366 } = {}) {
  resetSchool();
  apiClient.defaults.adapter = adapter;
  window.matchMedia = ((query: string) => {
    const least = query.match(/min-width: (\d+)px/);
    return { matches: least !== null && width >= Number(least[1]), media: query, addEventListener: () => {}, removeEventListener: () => {} };
  }) as unknown as typeof window.matchMedia;
}

export function removeSchool() {
  apiClient.defaults.adapter = realAdapter;
  window.matchMedia = realMatchMedia;
}

export const place = { path: '', state: null as unknown };
const Place = () => {
  const { pathname, state } = useLocation();
  Object.assign(place, { path: pathname, state });
  return null;
};

export function renderLessons(page: React.ReactNode, state?: object) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[{ pathname: '/lessons', state }]}>
        <Place />
        {page}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

let next = 0;
export const lessonOn = (date: string, student: string, startTime: string, endTime: string, more: object = {}): Lesson =>
  ({
    id: `l${(next += 1)}`,
    tenantId: 't',
    studentId: `s-${student}`,
    studentName: student,
    enrollmentId: 'e1',
    instructorId: 'i-dana',
    vehicleId: null,
    date,
    startTime: `${startTime}:00`,
    endTime: `${endTime}:00`,
    duration: '120.00',
    lessonType: 'behind_wheel',
    lessonNumber: 2,
    status: 'scheduled',
    cost: '150.00',
    pickupAddress: '512 Third Ave, Chula Vista, CA 91910',
    createdAt: '2027-01-02T00:00:00Z',
    updatedAt: '2027-01-02T00:00:00Z',
    ...more,
  }) as unknown as Lesson;

let nextFee = 0;
/** A fee of a lesson, its amount as text, as the server sends it. */
export const feeOf = (lesson: Lesson, status: FeeFlagHistoryEntry['status'], amount = '50.00', reason = 'No-show'): FeeFlagHistoryEntry =>
  ({ id: `f${(nextFee += 1)}`, tenantId: 't', studentId: lesson.studentId, lessonId: lesson.id, amount, reason, status, payee: 'school' }) as unknown as FeeFlagHistoryEntry;

export const sent = (call: string) => school.calls.filter((c) => c.call === call);

/** Nothing on its way any more. */
export async function quiet() {
  let before = -1;
  await waitFor(
    () => {
      const now = school.calls.length;
      const settled = now === before;
      before = now;
      if (!settled) throw new Error('still loading');
    },
    { interval: 30, timeout: 3000 }
  );
}
