import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AxiosError, type AxiosAdapter } from 'axios';
import { apiClient } from '@/api/client';
import type { FinishingProgram, OverviewStudent } from '@/api/students';
import type { PaymentStatus } from '@/types';
import { FollowHistory } from './FollowHistory';
import type { HomeRole } from './homePage';

/**
 * The Students page over a fake server, with the real api modules (as
 * lessonsPage.tsx does for Lessons). The server keeps the real one's habits:
 * it filters, counts and cuts pages itself, answers money as strings, and
 * refuses a viewer and the staff what the real one refuses them.
 */
export const TODAY = '2026-12-24'; // a Thursday
export const TENANT_NOW = {
  timezone: 'America/Los_Angeles',
  today: TODAY,
  tomorrow: '2026-12-25',
  currentTime: '09:15',
  weekStart: '2026-12-20',
  weekEnd: '2026-12-26',
  monthBoundaries: { start: '2026-12-01', end: '2026-12-31' },
};

type Fits = { mark?: boolean; finish?: boolean; call?: boolean; pay?: boolean; book?: boolean };
/** A row as the server holds it; `fits` and `only` are what its filters look at. */
export type Row = OverviewStudent & { fits: Fits; only?: string[] };

/** As the server sends it (computeStudentProgress), for lessons of 2 hours. `booked` lessons are taken off what is still to book. */
export const progress = (done: number, planned: number, track: 'hours' | 'lessons' = 'hours', booked = 0) =>
  track === 'lessons'
    ? {
        track, lessonsCompleted: done, lessonsBooked: planned, lessonsRequired: planned, displayLabel: `${done} of ${planned} lessons`,
        percentComplete: planned ? Math.round((done / planned) * 100) : 0, needsDateOfBirth: false,
      }
    : {
        track,
        hoursCompleted: done * 2, hoursRequired: planned * 2, hoursScheduled: booked * 2,
        hoursToDo: Math.max(0, planned - done) * 2, hoursToBook: Math.max(0, planned - done - booked) * 2,
        lessonsCompleted: done, lessonsToDo: Math.max(0, planned - done), lessonsToBook: Math.max(0, planned - done - booked),
        displayLabel: `${done * 2} / ${planned * 2} hrs`,
        percentComplete: planned === 0 ? 0 : done >= planned ? 100 : Math.min(99, Math.round((done / planned) * 100)),
        needsDateOfBirth: false,
      };
/** A student whose drives aren't all 2 hours: 3 of 6 hours in 3 lessons is hours(3, 6, 3). */
export const hours = (did: number, required: number, lessons: number, over: { booked?: number; standard?: number } = {}) => {
  const { booked = 0, standard = 2 } = over;
  const [toDo, toBook] = [Math.max(0, required - did), Math.max(0, required - did - booked)];
  return {
    ...btw(0, 0),
    progress: {
      ...progress(0, 0), hoursCompleted: did, hoursRequired: required, hoursScheduled: booked, hoursToDo: toDo, hoursToBook: toBook,
      lessonsCompleted: lessons, lessonsToDo: Math.ceil(toDo / standard), lessonsToBook: Math.ceil(toBook / standard),
      percentComplete: required === 0 ? 0 : toDo === 0 ? 100 : Math.min(99, Math.round((did / required) * 100)),
    },
  };
};
export const btw = (done: number, planned: number, track: 'hours' | 'lessons' = 'hours', booked = 0) => ({
  progress: progress(done, planned, track, booked),
  activeEnrollment: { id: 'btw-1', programType: 'driver_training', status: 'active', enrollmentDate: '2026-12-01', completed: false, completionReason: null, withdrawnReason: null },
});
/** Finished behind the wheel (§135): what the server says of them, and that a new lesson is an extra one. */
export const finished = (over: Record<string, unknown> = {}) => ({
  lifecycleStatus: 'completed', group: null, progress: { track: 'completed', displayLabel: 'Completed', percentComplete: 100, needsDateOfBirth: false },
  activeEnrollment: { ...btw(3, 3).activeEnrollment, status: 'completed', completed: true }, closeOutAvailable: false,
  extraLessons: null, lessonBooking: { extra: true, enrollmentId: 'btw-1', reason: null }, ...over,
});
/** The same, while extra lessons are running. */
export const extraRunning = (over: Record<string, unknown> = {}) =>
  finished({ lifecycleStatus: 'active', group: 'track', extraLessons: { enrollmentId: 'btw-x' }, lessonBooking: { extra: true, enrollmentId: 'btw-x', reason: null }, ...over });
export const classroom = (days: number) => ({
  progress: undefined,
  activeEnrollment: null,
  deEnrollment: {
    id: 'de-1', status: 'active', completed: false, deDeliveryMode: 'classroom', manualCompletedHours: null,
    classroomAttendance: { attendedCurriculumDays: [1, 2, 3, 4].slice(0, days), isComplete: days === 4 }, cohortName: 'January class', awaitingCertificate: false,
  },
});
export const online = (hours: number | string | null) => ({
  ...classroom(0),
  deEnrollment: { ...classroom(0).deEnrollment, deDeliveryMode: 'online', classroomAttendance: undefined, manualCompletedHours: hours, cohortName: null },
});
export const lessonOn = (date: string, startTime = '08:00:00') => ({ id: `l-${date}`, date, startTime, endTime: '10:00:00', instructorName: 'Dana Kim' });
/** Money as the server sends it: numbers can be strings. */
export const money = (m: { owed?: number; credit?: number; unknown?: boolean; hasMoneyHistory?: boolean }) =>
  ({ owed: String(m.owed ?? 0), credit: String(m.credit ?? 0), unknown: m.unknown ?? false, hasMoneyHistory: m.hasMoneyHistory ?? true }) as unknown as OverviewStudent['balance'];

/** The same for several lessons at once (§128): `price` is of one, the others are for all of them. */
export const numbersForSeveral = (price: number, count: number, over: Partial<PaymentStatus> = {}): PaymentStatus => {
  const owedAfter = over.owedAfter ?? price * count;
  return { ...lessonNumbers(price), count, owedAfter, dueForLesson: Math.min(price * count, owedAfter), dueForFirst: price, creditAbove: owedAfter, ...over };
};
/** GET /enrollments/:id/payment-status: what a lesson of this price costs and leaves owed. */
export const lessonNumbers = (price: number, over: Partial<PaymentStatus> = {}): PaymentStatus => ({
  covered: false, hasPaymentArrangement: false, price, discount: 0, credit: 0, owedAfter: price, dueForLesson: Math.min(price, over.owedAfter ?? price), creditAbove: over.owedAfter ?? price, ...over,
});

let made = 0;
/** An adult on track, 1 of 3 lessons, paid; everything else is said. */
export function row(fullName: string, over: Record<string, unknown> = {}): Row {
  made += 1;
  const [firstName, ...rest] = fullName.split(' ');
  return {
    id: `s-${fullName.toLowerCase().replace(/\W+/g, '-')}`,
    tenantId: 't',
    fullName, firstName, lastName: rest.join(' '),
    email: `${firstName.toLowerCase()}@example.com`,
    phone: '(555) 010-0001',
    dateOfBirth: '1990-01-01T00:00:00.000Z',
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, made)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, made)).toISOString(),
    lifecycleStatus: 'active',
    closeOutAvailable: true,
    needsGuardian: false,
    hasOutstandingFee: false,
    outstandingFeeAmount: '0',
    outstandingFeeReasons: [],
    canDelete: false,
    balance: money({}),
    deEnrollment: null,
    ...btw(1, 3),
    nextStep: null, attention: false, reason: null, nextLesson: null, group: 'track', noShowAlert: null, scheduledLessons: 0, scheduledDrivingLessons: over.scheduledLessons ?? 0,
    fits: {},
    ...over,
  } as unknown as Row;
}

export const minor = { dateOfBirth: '2010-05-05T00:00:00.000Z' };
export const call = (reason: object, over: object = {}) => ({ nextStep: 'call', attention: true, reason, group: 'next', fits: { call: true, book: true }, ...over });
export const pay = (owed: number, attention: boolean, over: object = {}) => ({
  nextStep: 'pay', attention, reason: { code: 'owes', amount: String(owed) }, group: 'next', balance: money({ owed }), fits: { pay: true }, ...over,
});
/** `reasons`: one per unpaid fee. */
export const fee = (amount: number, over: object = {}, reasons = ['no_show']) => ({
  nextStep: 'pay', attention: true, reason: { code: 'fee', feeAmount: String(amount) }, group: 'next',
  hasOutstandingFee: true, outstandingFeeAmount: String(amount), outstandingFeeReasons: reasons, fits: { pay: true }, ...over,
});
export const book = (over: Record<string, unknown> = {}) => ({ nextStep: 'book', reason: { code: 'no_lesson_booked' }, group: 'next', fits: { book: true }, ...over });
export const add = (code: string, over: object = {}) => ({ nextStep: 'add', reason: { code }, group: 'next', ...over });
export const finish = (over: object = {}) => ({ nextStep: 'finish', reason: { code: 'lessons_done' }, group: 'finish', fits: { finish: true }, ...btw(3, 3), ...over });
/** `days`: of the lessons that are over and nobody marked, oldest first. Other filters they are in go in `fits`. */
export const mark = (days: string[], { fits = {}, ...over }: { fits?: Fits; [field: string]: unknown } = {}) => ({
  nextStep: 'mark', attention: true, reason: { code: 'not_marked', date: days[0], count: days.length }, group: 'next',
  lessonsToMark: days.map((date, n) => ({ id: `m-${n + 1}`, date, startTime: '09:00:00', endTime: '11:00:00', instructorName: 'Dana Kim' })),
  scheduledLessons: days.length, fits: { mark: true, ...fits }, ...over,
});
export const quiet = (days = 75, over: object = {}) => ({ reason: { code: 'quiet', date: '2026-10-10', days }, group: 'quiet', ...over });

const start = () => ({
  role: 'owner' as HomeRole,
  settings: { defaultHoursRequired: 6, defaultLessonCost: '150.00' } as Record<string, unknown>,
  tenantNow: TENANT_NOW as typeof TENANT_NOW | null,
  rows: [] as Row[],
  /** GET /students/numbers (§132): of the whole school, whatever `rows` has. */
  numbers: { newThisMonth: 14, newLastMonth: 9, lessonBooked: 9, finishedThisMonth: 6, finishedLastMonth: 4 } as Record<string, unknown>,
  /** Student id to the people at GET /students/:id/guardians. */
  guardians: {} as Record<string, object[]>,
  /** Guardian id to the students at GET /guardians/:id/students. */
  linked: {} as Record<string, object[]>,
  /** Student id to what the student's own page asks for one by one (§111). */
  lessons: {} as Record<string, object[]>,
  payments: {} as Record<string, object[]>,
  fees: {} as Record<string, object[]>,
  enrollments: {} as Record<string, object[]>,
  certificates: {} as Record<string, object>,
  instructors: [{ id: 'i-dana', fullName: 'Dana Kim', status: 'active' }] as object[],
  people: [] as object[],
  /** "METHOD /path" to an HTTP status to fail it with. */
  fail: {} as Record<string, number>,
  /** What the server adds to such a failure. */
  failWith: {} as object,
  /** "GET /path" to any other answer than an empty list; a function is given what was asked. */
  answers: {} as Record<string, unknown>,
  /** "METHOD /path" whose answer never comes back; the function is what the server did all the same. */
  lost: {} as Record<string, (body: any) => void>,
  /** What stands beside `data` in such an answer. */
  beside: {} as Record<string, object>,
  /** Holds a request back until it settles. */
  holdWhen: (() => undefined) as (call: string, query: Record<string, string>) => Promise<void> | undefined,
  /** What a save changes: "METHOD /path" to what the server then does, and answers. */
  after: {} as Record<string, (body: any) => unknown>,
  /** When a lesson of today ends (GET /students/overview). */
  lessonEndsAt: null as string | null,
  calls: [] as { call: string; query: Record<string, string>; body: any }[],
  refused: [] as string[],
});

export const school = start();
export const resetSchool = () => Object.assign(school, start());
export const change = (name: string, over: object) => {
  school.rows = school.rows.map((r) => (r.fullName === name ? ({ ...r, ...over } as Row) : r));
};

export const authContext = { useAuth: () => ({ user: { id: 'u', role: school.role } }) };
export const tenantContext = { useTenant: () => school };

// From backend/src/__tests__/fixtures/routeRoleMatrix.txt.
const VIEWER_REFUSED = /^(?!GET )|^GET \/(students\/numbers|payments|approvals|availability\/all|students\/[^/]+\/close-out)/;
const STAFF_REFUSED = /^POST \/enrollments\/[^/]+\/reopen$|^DELETE \/students\/[^/]+$|\/close-out$|\/waive$/;

/** What GET /students/overview sends of a row: whether they can be deleted only to who may delete. */
const sentRow = ({ fits: _f, only: _o, canDelete, ...row }: Row) => ({
  ...row,
  ...(['owner', 'admin'].includes(school.role) && { canDelete }),
  group: groupOf(row),
});
/** Only who may finish a program hears that there is one to finish. */
const mayFinish = () => ['owner', 'admin', 'staff'].includes(school.role);
const groupOf = ({ group }: Pick<Row, 'group'>) => (group === 'finish' && !mayFinish() ? 'next' : group);
/** What the server says follows, of each open program; a test can give the student another `finishing`. */
const finishingOf = ({ activeEnrollment: wheel, deEnrollment: de }: Row): FinishingProgram[] => {
  const open = [
    ...(wheel?.status === 'active' && !wheel.completed ? [{ id: wheel.id, type: 'driver_training' as const }] : []),
    ...(de?.status === 'active' && !de.completed ? [{ id: de.id, type: 'driver_education' as const }] : []),
  ];
  return open.map(({ id }) => {
    const otherOpen = open.find((o) => o.id !== id)?.type ?? null;
    return { enrollmentId: id, lifecycle: otherOpen ? 'active' : 'completed', otherOpen, certificateNext: false };
  });
};

const adapter: AxiosAdapter = async (config) => {
  const [path, search = ''] = (config.url ?? '').split('?');
  const called = `${(config.method ?? 'get').toUpperCase()} ${path}`;
  const query = { ...Object.fromEntries(new URLSearchParams(search)), ...(config.params ?? {}) } as Record<string, string>;
  const body = config.data ? JSON.parse(String(config.data)) : undefined;
  school.calls.push({ call: called, query, body });
  const done = (data: unknown, more: object = {}) => ({ data: { success: true, data, ...more }, status: 200, statusText: 'OK', headers: {}, config });
  const fail = (status: number) =>
    new AxiosError('failed', 'ERR_BAD_REQUEST', config, null, { data: { success: false, error: `Refused ${status}`, ...school.failWith }, status, statusText: 'Error', headers: {}, config });

  if ((school.role === 'viewer' && VIEWER_REFUSED.test(called)) || (school.role === 'staff' && STAFF_REFUSED.test(called))) {
    school.refused.push(called);
    throw fail(403);
  }
  const { rows } = school;
  await school.holdWhen(called, query);
  if (school.lost[called]) {
    school.lost[called](body);
    throw new AxiosError('Network Error', 'ERR_NETWORK', config);
  }
  if (school.fail[called]) throw fail(school.fail[called]);

  if (called === 'GET /students/overview') {
    const { status = query.only || query.step === 'mark' ? undefined : 'active', step, program, only, group, sort = 'next_step' } = query;
    const [page, limit] = [Number(query.page ?? 1), Number(query.limit ?? 50)];
    if (limit > 100 || ((step || group) && status && status !== 'active')) throw fail(400);
    if ((step === 'finish' || step === 'mark' || group === 'finish') && !mayFinish()) throw fail(403);
    const inProgram = rows.filter((r) => !program || (program === 'btw' ? r.activeEnrollment : r.deEnrollment));
    const active = inProgram.filter((r) => r.lifecycleStatus === 'active');
    let found = inProgram.filter(
      (r) => (!status || r.lifecycleStatus === status) && (!only || r.only?.includes(only)) && (!step || r.fits[step as keyof Fits])
    );
    const groups = { finish: 0, next: 0, track: 0, quiet: 0 };
    for (const r of found) if (r.group) groups[groupOf(r)!] += 1;
    if (group) found = found.filter((r) => groupOf(r) === group);
    if (sort === 'name') found = [...found].sort((a, b) => a.fullName.localeCompare(b.fullName));
    const size = (test: (r: Row) => unknown) => active.filter(test).length;
    const lifecycle = (s: string) => inProgram.filter((r) => r.lifecycleStatus === s).length;
    return done(found.slice((page - 1) * limit, page * limit).map(sentRow), {
      pagination: { page, limit, total: found.length, totalPages: Math.ceil(found.length / limit) },
      counts: {
        lifecycle: { active: lifecycle('active'), dropped: lifecycle('dropped'), completed: lifecycle('completed'), archived: lifecycle('archived') },
        toBook: size((r) => r.fits.book), toPay: size((r) => r.fits.pay), followUp: size((r) => r.fits.call), toFinish: mayFinish() ? size((r) => r.fits.finish) : null,
        toMark: mayFinish() ? inProgram.filter((r) => r.fits.mark).length : null, groups,
      },
      lessonEndsAt: school.lessonEndsAt,
    });
  }
  if (called === 'GET /students/numbers') return done(school.numbers);
  // What the page used before this endpoint; Home and the forms still do.
  if (called === 'GET /students') {
    const [page, limit] = [Number(query.page ?? 1), Number(query.limit ?? 50)];
    const found = rows.filter((r) => r.lifecycleStatus === (query.status ?? 'active'));
    return done(found.slice((page - 1) * limit, page * limit).map((r) => ({ ...r, outstandingFeeAmount: Number(r.outstandingFeeAmount) })), {
      pagination: { page, limit, total: found.length, totalPages: Math.ceil(found.length / limit) },
    });
  }
  if (school.after[called]) {
    return done(school.after[called](body) ?? {});
  }
  if (called in school.answers) {
    const answer = school.answers[called];
    return done(typeof answer === 'function' ? answer({ query, body }) : answer, school.beside[called]);
  }
  // A program on which nothing else is owed or paid.
  if (/^GET \/enrollments\/[^/]+\/payment-status$/.test(called)) return done(query.count ? numbersForSeveral(Number(query.lessonCost), Number(query.count)) : lessonNumbers(Number(query.lessonCost)));
  if (/^GET \/payments\/student\/[^/]+\/duplicate-check$/.test(called)) return done({ isDuplicate: false, amount: null });
  const guardians = called.match(/^GET \/students\/([^/]+)\/guardians$/);
  if (guardians) return done(school.guardians[guardians[1]] ?? []);
  const fees = called.match(/^GET \/students\/([^/]+)\/fee-flags$/);
  if (fees) {
    const of = rows.find((r) => r.id === fees[1]);
    return done(of?.hasOutstandingFee ? [feeFlag(Number(of.outstandingFeeAmount))] : []);
  }
  const person = called.match(/^GET \/students\/([^/]+)$/);
  if (person) {
    const found = rows.find((r) => r.id === person[1]);
    if (!found) throw fail(404);
    const { progress: p } = found;
    const minutes = Number(query.lessonMinutes);
    return done(minutes && p?.hoursToBook !== undefined ? { ...found, progress: { ...p, lessonsToBookOfLength: Math.ceil((p.hoursToBook * 60) / minutes) } } : found);
  }
  if (called === 'GET /search/people') return done(school.people);
  const own = called.match(/^GET \/(?:students|lessons\/student|payments\/student|guardians)\/([^/]+)(\/.+)?$/);
  if (own) {
    const [, id, what] = own;
    if (called.startsWith('GET /lessons')) return done(what ? (school.lessons[id]?.[0] ?? null) : (school.lessons[id] ?? []));
    if (called.startsWith('GET /payments')) return done(school.payments[id] ?? []);
    if (called.startsWith('GET /guardians')) return done(school.linked[id] ?? []);
    if (what === '/fee-flags/history') return done(school.fees[id] ?? []);
    if (what === '/enrollments') return done(school.enrollments[id] ?? []);
    if (what === '/overview') {
      const found = rows.find((r) => r.id === id);
      if (!found) throw fail(404);
      return done({ ...sentRow(found), ...(mayFinish() && { finishing: found.finishing ?? finishingOf(found) }) });
    }
  }
  if (called === 'GET /certificates/for-enrollments') return done(school.certificates);
  if (called === 'GET /instructors') return done(school.instructors);
  return done(called.startsWith('GET') ? [] : {});
};

export const guardian = (firstName: string, phone: string | null, over: object = {}) => ({
  id: `g-${firstName}`, firstName, lastName: 'Lee', phone, email: null, relationship: 'mother', isPrimary: false, ...over,
});

/** A laptop (1024px), a phone, or a width in px. Whoever is already on the page hears of the change. */
let px = 1024;
const watching = new Set<{ media: string; before: boolean; onChange: () => void }>();
const fits = (media: string) => {
  const from = media.match(/min-width: (\d+)px/);
  return from !== null && px >= Number(from[1]);
};
export function setWidth(width: boolean | number) {
  px = width === true ? 1024 : width === false ? 375 : width;
  window.matchMedia = ((media: string) => ({
    get matches() { return fits(media); },
    media,
    addEventListener: (_: string, onChange: () => void) => void watching.add({ media, before: fits(media), onChange }),
    removeEventListener: (_: string, onChange: () => void) => watching.forEach((w) => w.onChange === onChange && watching.delete(w)),
  })) as unknown as typeof window.matchMedia;
  for (const w of [...watching]) {
    if (fits(w.media) === w.before) continue;
    w.before = !w.before;
    w.onChange();
  }
}

const realAdapter = apiClient.defaults.adapter;
const realMatchMedia = window.matchMedia;
export function installSchool() {
  resetSchool();
  localStorage.clear();
  sessionStorage.clear();
  setWidth(true);
  apiClient.defaults.adapter = adapter;
}
export function removeSchool() {
  apiClient.defaults.adapter = realAdapter;
  window.matchMedia = realMatchMedia;
  watching.clear();
}

/** Where the app is, and with what. */
const At: React.FC = () => {
  const { id } = useParams();
  const { state } = useLocation();
  return <p data-testid="student-page" data-state={JSON.stringify(state)}>Page of {school.rows.find((r) => r.id === id)?.fullName ?? id}</p>;
};

/** Inside a <main>, which is what scrolls in the app. */
export function openStudents(Page: React.ComponentType, state?: object, client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/elsewhere', { pathname: '/students', state }]} initialIndex={1}>
        <main>
          <Routes>
            <Route path="/students" element={<Page />} />
            <Route path="/students/:id" element={<At />} />
            <Route path="*" element={<p>Elsewhere</p>} />
          </Routes>
        </main>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const about = (called: string) => school.calls.filter((c) => c.call === called);
export const asked = () => about('GET /students/overview').map((c) => c.query);
export const lastAsked = () => asked().slice(-1)[0];
export const sent = (called: string) => about(called).map((c) => c.body);
export const writes = () => school.calls.filter((c) => !c.call.startsWith('GET')).map((c) => c.call);

/** The card, or the row, of a student: the <li> or <tr> its name is in. */
export const nameButton = (name: string) => screen.getByRole('button', { name });
// A viewer's name is no button: there is nothing for them to open.
const NAME = { selector: '[data-student]' };
export const findCard = async (name: string) => (await screen.findByText(name, NAME)).closest<HTMLElement>('li, tr')!;
export const card = (name: string) => screen.getByText(name, NAME).closest<HTMLElement>('li, tr')!;
export const section = (name: string) => screen.getByRole('region', { name });
export const inSection = (name: string) =>
  within(section(name)).queryAllByRole('listitem').map((li) => within(li).getAllByRole('button')[0].textContent);

// ---- A student's own page (§111) ----------------------------------------------

const lessonBase = { tenantId: 't', enrollmentId: 'btw-1', instructorId: 'i-dana', vehicleId: null, duration: '120.00', lessonType: 'behind_wheel', cost: '150.00', pickupAddress: null };
/** As GET /lessons/student/:id sends it: numbers are strings, no names. */
export const lesson = (date: string, status: string, over: { lessonType?: string; [field: string]: unknown } = {}) => ({
  ...lessonBase, countsAsDriving: (over.lessonType ?? 'behind_wheel') === 'behind_wheel', id: `l-${date}`, date: `${date}T00:00:00.000Z`, startTime: '09:00:00', endTime: '11:00:00', status, ...over,
});
export const payment = (date: string, amount: number, over: object = {}) => ({
  id: `p-${date}`, date: `${date}T00:00:00.000Z`, amount: amount.toFixed(2), paymentMethod: 'zelle', paymentType: 'lesson_payment',
  status: 'confirmed', displayStatus: 'paid', createdAt: `${date}T18:00:00.000Z`, programType: 'driver_training', ...over,
});
/** As the server sends it: an instructor's fee has the name of who it is owed to, the school's has none; the kind follows from `reason`. */
export const feeFlag = (amount: number, over: { payee?: 'school' | 'instructor'; [field: string]: unknown } = {}) => ({
  owedToName: over.payee === 'instructor' ? 'Maria Lopez' : null, owedToId: over.payee === 'instructor' ? `i-${over.owedToName ?? 'Maria Lopez'}` : null,
  kind: /cancel/i.test(String(over.reason)) ? 'late_cancellation' : 'no_show', id: 'fee-1', amount: amount.toFixed(2), reason: 'no_show', status: 'outstanding', payee: 'school', lessonDate: '2026-12-14', waivedOn: null, paidOn: null, markedByName: null, ...over,
});
export const enrollment = (over: object = {}) => ({
  id: 'btw-1', programType: 'driver_training', status: 'active', enrollmentDate: '2026-12-01T00:00:00.000Z', hoursRequired: '6.00', completed: false,
  completionReason: null, withdrawnReason: null, externalDeCompleted: false, deDeliveryMode: null, completionDate: null, ...over,
});

/** The list and the page, as the app has them; opened at `at`, after `before`. */
export function openAt(pages: Record<string, React.ComponentType>, at: string | { pathname: string; state?: object }, before: string[] = ['/elsewhere'], client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[...before, at]} initialIndex={before.length}>
        <FollowHistory />
        <main>
          <Routes>
            {Object.entries(pages).map(([path, Page]) => <Route key={path} path={path} element={<Page />} />)}
            <Route path="*" element={<p>Elsewhere</p>} />
          </Routes>
        </main>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

// ---- The "…" menu (§126) ------------------------------------------------------

export const menuPanel = () => screen.getByRole('dialog', { name: /^More actions for/ });
/** A button of the menu that is open. */
export const menuButton = (name: string) => within(menuPanel()).getByRole('button', { name });
/** What is in it, from top to bottom; without the X. */
export const menuButtons = () => within(menuPanel()).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent).filter((name) => name !== 'Close');
