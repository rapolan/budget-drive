// Every place that opens the booking form, in one table (docs/ARCHITECTURE.md §130): only a person chooses the instructor.
import React from 'react';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/components/layout/AppLayout';
import { at, INSTRUCTORS, mia, setOpen, settle } from '@/test/booking';
import { book, hours, installSchool, lesson, menuButton, openAt, removeSchool, row, school, sent, setWidth, TODAY } from '@/test/studentsPage';
import { DashboardPage } from './Dashboard';
import { LessonsPage } from './Lessons';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', role: 'owner', fullName: 'Sam Owner' }, logout: () => {} }) }));
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', toggleTheme: () => {} }) }));

const TUE = '2026-12-29';
const TEN = `${TUE} 10:00`;
/** Whoever was there last, or has the lesson now: the first in the server's order too. */
const FIRST = 'Dana Kim';
/** The last name in the list. */
const LAST = 'Ben Ortiz';
const CLICKED = 'Cleo Park';
const NAMES = /Dana Kim|Cleo Park|Ben Ortiz/;

const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getAllByRole('button', { name })[0];
const press = async (name: string | RegExp, inside?: HTMLElement) => {
  await act(async () => { fireEvent.click(button(name, inside)); });
  await settle();
};
const form = () => screen.getByRole('dialog', { name: /(Book|Move) a lesson/ });
const time = () => document.querySelector<HTMLElement>(`[data-time="${TEN}"]`)!;
const asks = () => screen.queryByRole('dialog', { name: /^Who teaches\?/ });
const menu = () => within(form()).getAllByRole('combobox', { name: 'Instructor' })[0] as HTMLSelectElement;
const lessonDetails = () => screen.getByRole('dialog', { name: 'Lesson details' });
const show = async (Page: React.ComponentType, path = '/page', state?: object) => {
  openAt({ [path.replace(/s-.*$/, ':id')]: Page }, { pathname: path, state });
  await settle(60);
};
/** "Who is the lesson for?" */
const chooseMia = () => press(/^Mia Minor/, screen.getByRole('list', { name: 'Ready to book' }));
/** A lesson on the calendar, or in a list, by the name of its student. */
const openLesson = async () => {
  await act(async () => { fireEvent.click(document.querySelector<HTMLElement>('main [data-lesson], main button[aria-label*="Mia Minor"]') ?? button(/Mia Minor/)); });
  await settle();
};
/** What else that lesson has, and the lessons beside it. */
let theLesson: object = {};
let others: object[] = [];
const onCalendar = (status: string) => { school.lessons['s-mia-minor'] = [lesson(TODAY, status, { ...THEIRS, startTime: '14:00:00', endTime: '16:00:00', ...theLesson }), ...others]; };
/** Somebody who is added now, and booked from the same window. */
const addAndBook = async () => {
  school.answers['POST /students'] = { ...school.rows[0], lastLesson: null };
  await press('Add a student');
  const dialog = await screen.findByRole('dialog', { name: 'Add a student' });
  const typed = (placeholder: string, value: string) => fireEvent.change(within(dialog).getAllByPlaceholderText(placeholder)[0], { target: { value } });
  typed('First', 'Mia');
  typed('Last', 'Minor');
  typed('(555) 123-4567', '5550100005');
  await press('Create Student', dialog);
  await screen.findByText('Student Added!');
  await press('Book Lesson', dialog);
};
const THEIRS = { studentId: 's-mia-minor', studentName: 'Mia Minor', instructorName: FIRST };

interface Place {
  file: string;
  kind: 'new' | 'clicked' | 'moving';
  phone?: boolean;
  open: () => Promise<void>;
}
const FORMS = 'components/students/overview/useStudentForms.tsx';
const PLACES: Record<string, Place> = {
  'Book in the bar of a phone': {
    file: 'components/layout/AppLayout.tsx', kind: 'new', phone: true,
    open: async () => { await show(() => <AppLayout><p>A page</p></AppLayout>); await press(/^Book/); await chooseMia(); },
  },
  'Home, a new one': { file: 'pages/Dashboard.tsx', kind: 'new', open: async () => { await show(DashboardPage); await press(/^Book a lesson/); await chooseMia(); } },
  'Home, Book Lesson after "Add a student"': { file: 'pages/Dashboard.tsx', kind: 'new', open: async () => { await show(DashboardPage); await addAndBook(); } },
  'Home, Book Again': {
    file: 'pages/Dashboard.tsx', kind: 'new',
    open: async () => { onCalendar('cancelled'); await show(DashboardPage); await openLesson(); await press('Book Again', lessonDetails()); },
  },
  'Home, a time clicked in the calendar': {
    file: 'pages/Dashboard.tsx', kind: 'clicked',
    open: async () => { await show(DashboardPage); await screen.findByRole('button', { name: /^Open time/ }); await press(/^Open time, .*Cleo Park/); await chooseMia(); },
  },
  'Home, Reschedule': {
    file: 'pages/Dashboard.tsx', kind: 'moving',
    open: async () => { onCalendar('scheduled'); await show(DashboardPage); await openLesson(); await press('Reschedule', lessonDetails()); },
  },
  'Lessons, a new one': { file: 'pages/Lessons.tsx', kind: 'new', open: async () => { await show(LessonsPage); await press(/^Book a lesson/); await chooseMia(); } },
  'Lessons, opened by a link': { file: 'pages/Lessons.tsx', kind: 'new', open: async () => { await show(LessonsPage, '/page', { openSmartBooking: true }); await chooseMia(); } },
  'Lessons, Book Again': {
    file: 'pages/Lessons.tsx', kind: 'new',
    open: async () => { onCalendar('cancelled'); await show(LessonsPage); await openLesson(); await press('Book Again', lessonDetails()); },
  },
  'Lessons, a time clicked in the calendar': {
    file: 'pages/Lessons.tsx', kind: 'clicked',
    open: async () => { await show(LessonsPage); await screen.findByRole('button', { name: /1 open time for Cleo Park/ }); await press(/^1 open time for Cleo Park/); await chooseMia(); },
  },
  'Lessons, Reschedule': {
    file: 'pages/Lessons.tsx', kind: 'moving',
    open: async () => { onCalendar('scheduled'); await show(LessonsPage); await openLesson(); await press('Reschedule', lessonDetails()); },
  },
  "A student's page, Book": { file: FORMS, kind: 'new', open: async () => { await show(StudentPage, '/students/s-mia-minor'); await press(/^Book lesson \d/); } },
  // "Book Again" of a cancelled lesson on this page is the same bookLesson() with that lesson. Only the next lesson opens its details here.
  "A student's page, Reschedule": {
    file: FORMS, kind: 'moving',
    open: async () => { school.lessons['s-mia-minor'] = [lesson('2026-12-26', 'scheduled', THEIRS)]; await show(StudentPage, '/students/s-mia-minor'); await press(/^Reschedule/); },
  },
  'Students, the next step of a card': { file: FORMS, kind: 'new', open: async () => { await show(StudentsPage); await press(/^Book/, screen.getByText('Mia Minor').closest<HTMLElement>('li, tr')!); } },
  'Students, Book in the "…" menu': {
    file: FORMS, kind: 'new',
    open: async () => {
      school.rows = school.rows.map((r) => ({ ...r, nextStep: null }));
      await show(StudentsPage);
      await press('More actions for Mia Minor');
      await act(async () => { fireEvent.click(menuButton('Book a lesson')); });
      await settle();
    },
  },
  'Students, Book Lesson after "Add a student"': { file: FORMS, kind: 'new', open: async () => { await show(StudentsPage); await addAndBook(); } },
  'Students, Book Lesson in the full record': {
    file: FORMS, kind: 'new',
    open: async () => { await show(StudentsPage); await press('More actions for Mia Minor'); await act(async () => { fireEvent.click(menuButton('Full record')); }); await settle(60); await press(/book lesson/i); await settle(); },
  },
};

beforeEach(() => {
  installSchool();
  theLesson = {};
  others = [];
  sessionStorage.setItem('lessons-view-mode', 'week');
  school.rows = [mia({ ...hours(2, 6, 1), ...book() }) as never, row('Ada Chen')];
  school.instructors = INSTRUCTORS;
  school.lessons['s-mia-minor'] = [lesson('2026-12-19', 'completed', THEIRS)];
  const three = (date: string, start: string) => [at(date, start, 'dana'), at(date, start, 'cleo'), at(date, start, 'ben')];
  setOpen([...three(TUE, '10:00'), ...three('2026-12-30', '10:00')]);
  const free = { instructorId: 'i-cleo', date: TODAY, startTimeLocal: '12:00', endTimeLocal: '14:00', startTime: '', endTime: '', vehicleId: null, available: true };
  Object.assign(school.answers, {
    'GET /availability/settings': { defaultLessonDuration: 120, bufferTimeBetweenLessons: 0, defaultMaxStudentsPerDay: 9 },
    'POST /availability/find-slots': [free],
    'GET /availability/all': [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ instructorId: 'i-cleo', dayOfWeek, startTime: '08:00:00', endTime: '18:00:00', isActive: true })),
    'GET /lessons/date-range': () => school.lessons['s-mia-minor'],
    'GET /lessons/numbers': { today: 0, thisWeek: 0, doneThisMonth: 0, doneMinutesThisMonth: 0 },
    'GET /dashboard/review-queue': { totalCount: 0, days: [] },
    'GET /dashboard/getting-started-counts': { instructorCount: 1, vehicleCount: 1, studentCount: 1, lessonCount: 1 },
    'GET /approvals/summary': { waiting: 0, myPending: 0 },
    'GET /certificate-stock/held-too-long': { count: 0, days: 45, instructors: [] },
  });
});
afterEach(() => {
  cleanup();
  removeSchool();
  document.documentElement.style.overflow = '';
});

const only = (kind: Place['kind']) => Object.entries(PLACES).filter(([, p]) => p.kind === kind).map(([name, p]) => [name, p] as const);
const open = async (place: Place) => { setWidth(place.phone ? 375 : 1366); await place.open(); await settle(60); };
const pressTime = async () => { await act(async () => { time().click(); }); await settle(); };
const save = async (name: string) => { await press(name, form()); };

describe('a new lesson', () => {
  it.each(only('new'))('%s: nobody is on it until a name is pressed, and that is who is saved', async (_, place) => {
    await open(place);
    expect(menu()).toHaveDisplayValue('Any instructor');
    expect(time()).toHaveAccessibleName(/3 instructors/);
    await pressTime();
    expect(asks()).toBeInTheDocument();
    expect(time()).toHaveAccessibleName(/3 instructors$/);
    expect(time()).not.toHaveAccessibleName(NAMES);
    expect(within(form()).queryByRole('list', { name: 'Lessons' })).toBeNull();
    const names = within(within(asks()!).getByRole('list')).getAllByRole('button');
    expect(names[names.length - 1]).toHaveAccessibleName(new RegExp(`^${LAST}`));
    await act(async () => { fireEvent.click(names[names.length - 1]); });
    await settle();
    expect(time()).toHaveAccessibleName(new RegExp(`picked, lesson 1, ${LAST}$`));
    if (place.phone) await press('Continue');
    await save('Book without payment');
    expect(sent('POST /lessons')).toEqual([expect.objectContaining({ instructorId: 'i-ben', studentId: 's-mia-minor', date: TUE })]);
  });
});

describe('Book Again starts with that lesson, as on the student\'s page', () => {
  const start = async (name: string, over: object) => {
    // Numbers come as text. The lesson after it is another length, from another place.
    theLesson = { duration: '90.00', endTime: '15:30:00', cost: '75.00', notes: 'Only of that lesson', pickupAddress: '88 Sample Rd, National City, CA 91950', ...over };
    others = [lesson('2026-12-19', 'completed', { ...THEIRS, duration: '60.00', pickupAddress: '5 Other St, San Diego, CA 92101' })];
    await open(PLACES[name]);
    await pressTime();
    await press(new RegExp(`^${LAST}`), asks()!);
    await save('Book without payment');
    return sent('POST /lessons')[0] as Record<string, unknown>;
  };
  const PLACES_AGAIN = ['Home, Book Again', 'Lessons, Book Again'];

  it.each(PLACES_AGAIN)('%s: its length and its pickup address, and nothing else of it', async (name) => {
    const body = await start(name, {});
    expect(JSON.stringify(body)).not.toContain('Only of that lesson');
    expect(body).toMatchObject({
      duration: 90, startTime: '10:00:00', endTime: '11:30:00', pickupAddress: '88 Sample Rd, National City, CA 91950', instructorId: 'i-ben',
      cost: 150,
    });
  });

  it.each(PLACES_AGAIN)('%s: a lesson without an address starts from home, one without a length lasts two hours', async (name) => {
    expect(await start(name, { duration: null, pickupAddress: null })).toMatchObject({ duration: 120, pickupAddress: '342 Test Ave, San Diego, CA, 92101' });
  });
});

describe('a time that was clicked in the calendar', () => {
  it.each(only('clicked'))('%s: with whose row it was in', async (_, place) => {
    await open(place);
    expect(asks()).toBeNull();
    expect(within(form()).getByRole('group', { name: 'Instructor' })).toHaveTextContent(CLICKED);
    await save('Book without payment');
    expect(sent('POST /lessons')).toEqual([expect.objectContaining({ instructorId: 'i-cleo', date: TODAY, startTime: '12:00:00' })]);
  });
});

describe('moving a lesson', () => {
  it.each(only('moving'))('%s: its own instructor is in the menu; with "Any instructor" it asks', async (_, place) => {
    await open(place);
    expect(menu()).toHaveDisplayValue(FIRST);
    await act(async () => { fireEvent.change(menu(), { target: { value: '' } }); });
    await settle();
    await pressTime();
    expect(asks()).toBeInTheDocument();
    expect(within(form()).getByRole('button', { name: 'Move the lesson' })).toBeDisabled();
    await press(new RegExp(`^${LAST}`), asks()!);
    await save('Move the lesson');
    const [{ id }] = school.lessons['s-mia-minor'] as { id: string }[];
    expect(sent(`PUT /lessons/${id}`)).toEqual([expect.objectContaining({ instructorId: 'i-ben', date: TUE })]);
  });
});

describe('no place is forgotten', () => {
  const sources = Object.entries(import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
    .filter(([file]) => !/\.test\.tsx?$|^\/src\/test\//.test(file))
    .map(([file, text]) => [file.replace('/src/', ''), text] as const);
  const using = (what: RegExp) => sources.flatMap(([file, text]) => [...text.matchAll(what)].map(() => file)).sort();

  it('every use of <SmartBookingForm is in the table above', () => {
    expect(using(/<SmartBookingForm\b/g)).toEqual([...new Set(Object.values(PLACES).map((p) => p.file))].sort());
  });

  it('nobody gives it another name, and it is not made without JSX', () => {
    expect(using(/SmartBookingForm\s+as\s|createElement\(\s*SmartBookingForm|=\s*SmartBookingForm\b|import\([^)]*SmartBookingForm/g)).toEqual([]);
  });

  it('the forms of a student are on these pages, and each of them opens the booking form in the table above', () => {
    // StudentRecord is the student's own page, and the same beside the list.
    expect(using(/\buseStudentForms\((?!\{ pageRef, today, viewer, findNow, onOpenStudent, onClosed)/g)).toEqual(['components/students/page/StudentRecord.tsx', 'pages/Students.tsx']);
  });
});
