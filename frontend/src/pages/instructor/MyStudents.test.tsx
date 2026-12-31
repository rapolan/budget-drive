import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorMyStudentsPage } from './MyStudents';
import { studentsApi, feeFlagsApi, lessonsApi } from '@/api';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import type { InstructorStudent, Lesson, StudentProgress } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    studentsApi: { getMyStudentsAsInstructor: vi.fn() },
    lessonsApi: { getByInstructor: vi.fn() },
    feeFlagsApi: { getForInstructor: vi.fn(), paidToMe: vi.fn() },
  };
});

const INSTRUCTOR_ID = 'instructor-self-1';
const auth = vi.hoisted(() => ({ instructorId: 'instructor-self-1' as string | undefined }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'instructor', instructorId: auth.instructorId } }) }));

const TODAY = '2026-12-09';
const tenantNow = { today: TODAY, currentTime: '10:00', timezone: 'America/Los_Angeles' };
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ tenantNow }) }));

const screenSize = vi.hoisted(() => ({ wide: false }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => screenSize.wide }));

const hours = (more: Partial<StudentProgress> = {}): StudentProgress => ({
  track: 'hours', hoursCompleted: 2, hoursRequired: 6, hoursElsewhere: 0, lessonsCompleted: 1, lessonsToDo: 2, hoursToDo: 4, displayLabel: '2 / 6 hrs', percentComplete: 33, needsDateOfBirth: false, ...more,
});
const lessonsOf = (done: number, booked: number): StudentProgress => ({
  track: 'lessons', lessonsCompleted: done, lessonsBooked: booked, lessonsRequired: booked, displayLabel: '', percentComplete: booked ? Math.round((done / booked) * 100) : 0, needsDateOfBirth: false,
});

const student = (more: Partial<InstructorStudent> = {}): InstructorStudent => ({
  id: 'mia', fullName: 'Mia Torres', firstName: 'Mia', lastName: 'Torres', phone: '5556031111', pickupAddress: null, permitStatus: 'none', permitExpiration: null,
  isMinor: true, primaryGuardian: { firstName: 'Rosa', lastName: 'Torres', phone: '5556032222' }, progress: hours(), lastLessonNote: null, lastLessonWithYou: '2026-12-01', contactOpen: true,
  activeEnrollment: { id: 'e-1', programType: 'driver_training', status: 'active' }, enrollments: [], ...more,
});
const adult = (more: Partial<InstructorStudent> = {}) =>
  student({ id: 'jordan', fullName: 'Jordan Vance', firstName: 'Jordan', lastName: 'Vance', phone: '5556081111', isMinor: false, primaryGuardian: null, progress: lessonsOf(2, 3), ...more });

const lesson = (more: Partial<Omit<Lesson, 'date'>> & { date?: string } = {}): Lesson =>
  ({ id: 'l-1', studentId: 'mia', studentName: 'Mia Torres', enrollmentId: 'e-1', instructorId: INSTRUCTOR_ID, date: `${TODAY}T00:00:00.000Z`, startTime: '19:00', endTime: '21:00', status: 'scheduled', ...more }) as unknown as Lesson;

const flag = (more: Partial<FeeFlagForInstructor> = {}): FeeFlagForInstructor => ({
  id: 'flag-1', studentId: 'mia', studentName: 'Mia Torres', studentPhone: null, lessonId: 'lesson-1', lessonDate: '2026-12-03', reason: 'Late cancellation', amount: 50, status: 'outstanding',
  waivedOn: null, paidOn: null, paidMethod: null, ...more,
});

const getStudents = vi.mocked(studentsApi.getMyStudentsAsInstructor);
const getLessons = vi.mocked(lessonsApi.getByInstructor);
const getFees = vi.mocked(feeFlagsApi.getForInstructor);
const paidToMe = vi.mocked(feeFlagsApi.paidToMe);

/** `past`: the past students, none of whom is among the active ones. */
function server({ active = [student()], past = [], lessons = [], fees = [] }: { active?: InstructorStudent[]; past?: InstructorStudent[]; lessons?: Lesson[]; fees?: FeeFlagForInstructor[] } = {}) {
  getStudents.mockImplementation(async (_id, options) => ({ success: true, data: options?.includeHistory ? past : active }));
  getLessons.mockResolvedValue({ success: true, data: lessons } as never);
  getFees.mockResolvedValue({ success: true, data: fees } as never);
}

const Where = () => {
  const navigate = useNavigate();
  return <><output data-testid="where">{useLocation().pathname}</output><button onClick={() => navigate(-1)}>browser back</button></>;
};
function open(path = '/my/students') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/my/today', path]} initialIndex={1}>
        <main><Routes><Route path="/my/students/:id?" element={<InstructorMyStudentsPage />} /><Route path="*" element={null} /></Routes></main>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const where = () => screen.getByTestId('where').textContent;
const heading = (name: string | RegExp, level = 1) => screen.findByRole('heading', { name, level });
const row = async (name: string) => (await screen.findByRole('link', { name })).closest('li')!;
const words = (element: Element | null) => (element?.textContent ?? '').replace(/\u00a0/g, ' ');

beforeEach(() => {
  vi.clearAllMocks();
  screenSize.wide = false;
  auth.instructorId = INSTRUCTOR_ID;
  server();
});
afterEach(cleanup);

describe('Students: the list', () => {
  it('has the title, how many there are, and for each the ring, what is done and to go, and the next lesson', async () => {
    server({ active: [student(), student({ id: 'ivy', fullName: 'Ivy Delgado', progress: hours({ hoursCompleted: 0, lessonsCompleted: 0, lessonsToDo: 3, percentComplete: 0 }) }), adult()], lessons: [lesson()] });
    open();
    await heading('Students');
    expect(await heading('Your students 3', 2)).toBeInTheDocument();
    const mia = await row('Mia Torres');
    expect(within(mia).getByRole('img', { name: '2 of 6 driving hours' })).toBeInTheDocument();
    await waitFor(() => expect(words(mia)).toContain('1 lesson done, 2 to goToday, 7:00 PM'));
    expect(words(await row('Ivy Delgado'))).toContain('No lessons yet, 3 to goNo lesson with you booked');
    const jordan = await row('Jordan Vance');
    expect(within(jordan).getByRole('img', { name: '2 of 3 lessons done' })).toBeInTheDocument();
    expect(words(jordan)).toContain('2 of 3 lessons done');
    // What was booked, a no-show too, is no goal: nothing is "to go" for an adult.
    expect(words(jordan)).not.toContain('to go');
  });

  it('never says "No lesson booked": a colleague may have one', async () => {
    open();
    await screen.findByText('No lesson with you booked');
    expect(screen.queryByText(/No lesson booked/)).toBeNull();
  });

  it.each([
    ['the first of several, whatever the order', [lesson({ id: 'b', date: '2026-12-20' }), lesson({ id: 'a', date: '2026-12-12' })], 'Sat, 7:00 PM'],
    ['on now', [lesson({ startTime: '09:00', endTime: '11:00' }), lesson({ id: 'b', date: '2026-12-12' })], 'Now, until 11:00 AM'],
    ['ended and not marked yet: the one after it', [lesson({ startTime: '07:00', endTime: '09:00' }), lesson({ id: 'b', date: '2026-12-10' })], 'Tomorrow, 7:00 PM'],
    ['cancelled, completed or a no-show', [lesson({ status: 'cancelled' }), lesson({ status: 'completed' }), lesson({ status: 'no_show' })], 'No lesson with you booked'],
    ["another student's", [lesson({ studentId: 'someone' })], 'No lesson with you booked'],
  ])('the next lesson: %s', async (_name, lessons, said) => {
    server({ lessons });
    open();
    const mia = await row('Mia Torres');
    await waitFor(() => expect(words(mia)).toContain(said));
  });

  it('says nothing about lessons when they did not load', async () => {
    getLessons.mockRejectedValue(new Error('500'));
    open();
    const mia = await row('Mia Torres');
    await waitFor(() => expect(getLessons).toHaveBeenCalled());
    expect(words(mia)).not.toMatch(/lesson with you|PM|AM/);
  });

  describe('Call, by the rule of Today', () => {
    it('an adult directly', async () => {
      server({ active: [adult()] });
      open();
      expect(within(await row('Jordan Vance')).getByRole('link', { name: 'Call Jordan Vance' })).toHaveAttribute('href', 'tel:5556081111');
    });
    it('under 18: the student or the guardian', async () => {
      open();
      fireEvent.click(within(await row('Mia Torres')).getByRole('button', { name: 'Call, Mia or Rosa Torres' }));
      const items = screen.getAllByRole('menuitem');
      expect(items.map((i) => [i.textContent, i.getAttribute('href')])).toEqual([
        ['MiaStudent, 5556031111', 'tel:5556031111'],
        ['Rosa TorresGuardian, 5556032222', 'tel:5556032222'],
      ]);
    });
    it('no date of birth counts as under 18, and an adult is never offered a guardian', async () => {
      server({ active: [student({ isMinor: null }), adult({ primaryGuardian: { firstName: 'Old', lastName: 'Contact', phone: '5550000000' } })] });
      open();
      expect(within(await row('Mia Torres')).getByRole('button', { name: /^Call, Mia or Rosa/ })).toBeInTheDocument();
      expect(within(await row('Jordan Vance')).getByRole('link', { name: 'Call Jordan Vance' })).toBeInTheDocument();
    });
    it("only the guardian's number: the button says whose it is", async () => {
      server({ active: [student({ phone: null })] });
      open();
      const call = within(await row('Mia Torres')).getByRole('link', { name: 'Call guardian Rosa Torres' });
      expect(call).toHaveTextContent('Call guardian');
      expect(call).toHaveAttribute('href', 'tel:5556032222');
    });
    it('without a guardian directly, and without a number no button', async () => {
      server({ active: [student({ primaryGuardian: null }), student({ id: 'x', fullName: 'No Phone', phone: null, primaryGuardian: null })] });
      open();
      expect(within(await row('Mia Torres')).getByRole('link', { name: 'Call Mia Torres' })).toBeInTheDocument();
      const none = await row('No Phone');
      expect(within(none).getAllByRole('link')).toHaveLength(1);
      expect(within(none).queryByRole('button')).toBeNull();
    });
  });

  it('nobody: says so, and Past students is still there', async () => {
    server({ active: [] });
    open();
    expect(await screen.findByText('No students right now. Students show here when a lesson with you is booked.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Past students' })).toBeInTheDocument();
  });

  it('a sign-in without an instructor record asks for nobody', async () => {
    auth.instructorId = undefined;
    open();
    expect(await screen.findByText('No students right now. Students show here when a lesson with you is booked.')).toBeInTheDocument();
    expect(getStudents).not.toHaveBeenCalled();
  });

  it('says that it is loading; and after a failure says that and tries again', async () => {
    getStudents.mockRejectedValueOnce(new Error('500'));
    open();
    expect(screen.getByRole('status', { name: 'Loading your students' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent("Your students didn't load.");
    expect(screen.queryByText(/No students/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await row('Mia Torres');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('forty students are all there', async () => {
    server({ active: Array.from({ length: 40 }, (_, i) => student({ id: `s${i}`, fullName: `Student ${i}` })) });
    open();
    await heading('Your students 40', 2);
    expect(within(screen.getByRole('region', { name: 'Your students' })).getAllByRole('listitem')).toHaveLength(40);
  });

  it('sends the requests of before, and that of Today for the lessons', async () => {
    open();
    await row('Mia Torres');
    await waitFor(() => expect(getLessons).toHaveBeenCalledTimes(1));
    expect(getStudents.mock.calls).toEqual([[INSTRUCTOR_ID, { includeHistory: false }]]);
    expect(getLessons.mock.calls).toEqual([[INSTRUCTOR_ID]]);
    expect(getFees.mock.calls).toEqual([[INSTRUCTOR_ID]]);
  });
});

describe('Past students', () => {
  const ruby = student({ id: 'ruby', fullName: 'Ruby Sandoval', progress: { track: 'completed', displayLabel: 'Completed', percentComplete: 100, needsDateOfBirth: false }, activeEnrollment: { id: 'e-9', programType: 'driver_training', status: 'completed' } });

  it('says what it shows, each with the last lesson, and Call only where there is contact', async () => {
    const ella = student({ id: 'ella', fullName: 'Ella Shaw', phone: null, primaryGuardian: null, permitStatus: null, progress: ruby.progress, lastLessonWithYou: '2026-09-01', contactOpen: false });
    const finn = student({ id: 'finn', fullName: 'Finn Doyle', phone: null, primaryGuardian: null, permitStatus: null, lastLessonWithYou: '2025-12-20', contactOpen: false });
    server({ past: [ruby, ella, finn], lessons: [lesson()] });
    open();
    fireEvent.click(await screen.findByRole('link', { name: 'Past students' }));
    expect(await heading('Past students')).toHaveFocus();
    expect(screen.getByText('Your lessons of the last 12 months. For older ones, ask the office.')).toBeInTheDocument();
    expect(where()).toBe('/my/students/past');
    expect(getStudents).toHaveBeenLastCalledWith(INSTRUCTOR_ID, { includeHistory: true });
    expect(words(await row('Ruby Sandoval'))).toContain('CompletedLast lesson with you Dec 1Call');
    expect(words(await row('Ella Shaw'))).toMatch(/CompletedLast lesson with you Sep 1$/);
    // Nothing is "to go" with this instructor, and another year is said.
    expect(words(await row('Finn Doyle'))).toMatch(/1 lesson doneLast lesson with you Dec 20, 2025$/);
    // In the order of the server.
    expect(within(screen.getByRole('region', { name: 'Your past students' })).getAllByRole('link').map((l) => l.textContent)).toEqual(['Ruby Sandoval', 'Ella Shaw', 'Finn Doyle']);
  });

  it('goes back to the list, and the focus to the link', async () => {
    open();
    fireEvent.click(await screen.findByRole('link', { name: 'Past students' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back to your students' }));
    await heading('Students');
    expect(where()).toBe('/my/students');
  });

  it('a past student opens, says how the program stands, and Back leads to the past students', async () => {
    server({ past: [ruby] });
    open('/my/students/past');
    fireEvent.click(await screen.findByRole('link', { name: 'Ruby Sandoval' }));
    await heading('Ruby Sandoval');
    expect(where()).toBe('/my/students/ruby');
    expect(screen.getByText('Behind the wheel, completed')).toBeInTheDocument();
    // Of somebody who isn't their student now: the last lesson, not the next one.
    expect(screen.getByText('Last lesson with you Dec 1')).toBeInTheDocument();
    expect(screen.queryByText('No lesson with you booked')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await heading('Past students');
  });

  it('nobody yet, and a failure', async () => {
    server({ active: [] });
    open('/my/students/past');
    expect(await screen.findByText('No past students yet.')).toBeInTheDocument();
    cleanup();
    getStudents.mockImplementation(async (_id, options) => {
      if (options?.includeHistory) throw new Error('500');
      return { success: true, data: [] };
    });
    open('/my/students/past');
    expect(await screen.findByRole('alert')).toHaveTextContent("Your past students didn't load.");
  });
});

describe('One student', () => {
  const full = student({
    pickupAddress: { line1: '1240 Palm Avenue', line2: 'Gate 2', city: 'National City', state: 'CA', zipCode: '91950' }, permitStatus: 'valid', permitExpiration: '2027-06-01',
    lastLessonNote: { date: '2026-12-01', note: 'Work on left turns' },
  });

  // Every field the page showed before, for a current and for a past student.
  it.each([['a current', true], ['a past', false]])('%s student has every fact that was there before', async (_name, current) => {
    const leaked = { email: 'mia@example.com', dateOfBirth: '2010-01-01', notes: 'Office only: payment plan', learnerPermitNumber: 'Y1234567', paymentSummary: { outstandingBalance: 100 } };
    const who = { ...full, ...leaked, activeEnrollment: { id: 'e-1', programType: 'driver_training', status: current ? 'active' : 'withdrawn' } } as InstructorStudent;
    server({ active: current ? [who] : [], past: current ? [] : [who], fees: [flag(), flag({ id: 'f2', status: 'waived', waivedOn: '2026-12-04', reason: 'No-show' })] });
    open('/my/students/mia');
    await heading('Mia Torres');
    const page = within(screen.getByRole('region', { name: 'Mia Torres' }));
    expect(page.getByText('Under 18')).toBeInTheDocument();
    expect(page.getByRole('img', { name: '2 of 6 driving hours' })).toBeInTheDocument();
    expect(page.getByText(current ? /^1 lesson done, 2.to.go$/ : /^1 lesson done$/)).toBeInTheDocument();
    expect(page.getByText('(555) 603-1111')).toBeInTheDocument();
    expect(page.getByRole('link', { name: 'Call Mia' })).toHaveAttribute('href', 'tel:5556031111');
    expect(page.getAllByText('Guardian, Rosa Torres')).not.toHaveLength(0);
    expect(page.getByText('(555) 603-2222')).toBeInTheDocument();
    expect(page.getByRole('link', { name: 'Call Rosa Torres' })).toHaveAttribute('href', 'tel:5556032222');
    const address = '1240 Palm Avenue, Gate 2, National City, CA, 91950';
    expect(page.getByText(address)).toBeInTheDocument();
    expect(page.getByRole('link', { name: `Directions to ${address}` })).toHaveAttribute('href', `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`);
    expect(page.getByText('Valid until Jun 1, 2027')).toBeInTheDocument();
    const note = page.getByRole('region', { name: current ? 'Last note' : 'Your last note' });
    expect(note).toHaveTextContent('Dec 1Work on left turns');
    const owes = await waitFor(() => page.getByText('Owes you $50'));
    expect(owes.parentElement).toHaveTextContent(/^Owes you \$50Late cancel, Dec 3$/);
    expect(page.getByText('Waived').closest('li')).toHaveTextContent('$50 no-show, Dec 3 - Waived Dec 4');
    expect(Boolean(page.queryByText('Behind the wheel, withdrawn'))).toBe(!current);
    expect(document.body.textContent).not.toMatch(/example\.com|2010|payment plan|Y1234567|\$100/);
  });

  it.each([
    ['valid', '2027-06-01', 'Valid until Jun 1, 2027', 'text-tx-primary'],
    ['expiring', '2026-12-20', 'Expires Dec 20, 2026', 'text-status-warning-text'],
    ['expired', '2026-12-01', 'Expired Dec 1, 2026', 'text-status-danger-text'],
    ['none', null, 'Not on file', 'text-tx-primary'],
  ] as const)('permit %s', async (permitStatus, permitExpiration, said, color) => {
    server({ active: [student({ permitStatus, permitExpiration })] });
    open('/my/students/mia');
    expect(await screen.findByText(said)).toHaveClass(color);
  });

  it('leaves out what is not known: phone, guardian, pickup, note, fees', async () => {
    server({ active: [adult({ phone: null, lastLessonWithYou: null })] });
    open('/my/students/jordan');
    await heading('Jordan Vance');
    expect(screen.getAllByRole('term').map((t) => t.textContent)).toEqual(['Permit']);
    expect(screen.queryByText('Under 18')).toBeNull();
    await waitFor(() => expect(screen.queryByRole('heading', { level: 2 })).toBeNull());
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('a guardian without a number is named, without a button', async () => {
    server({ active: [student({ primaryGuardian: { firstName: 'Rosa', lastName: 'Torres', phone: null } })] });
    open('/my/students/mia');
    await heading('Mia Torres');
    expect(screen.getByText('Rosa Torres')).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('no birth date: not called "Under 18"', async () => {
    server({ active: [student({ isMinor: null })] });
    open('/my/students/mia');
    await heading('Mia Torres');
    expect(screen.queryByText('Under 18')).toBeNull();
    expect(screen.getByRole('link', { name: 'Call Rosa Torres' })).toBeInTheDocument();
  });

  it.each([
    [{}, 'Next: today, 7:00 to 9:00 PM'],
    [{ date: '2026-12-10', startTime: '11:00', endTime: '13:00' }, 'Next: tomorrow, 11:00 AM to 1:00 PM'],
    [{ date: '2027-01-16' }, 'Next: Sat, Jan 16, 2027, 7:00 to 9:00 PM'],
  ])('the next lesson with its time %#', async (more, said) => {
    server({ lessons: [lesson(more)] });
    open('/my/students/mia');
    expect(await screen.findByText(said)).toBeInTheDocument();
  });

  it('another program than behind the wheel is named', async () => {
    server({ active: [student({ activeEnrollment: { id: 'e', programType: 'driver_education', status: 'active' } })] });
    open('/my/students/mia');
    expect(await screen.findByText('Driver education')).toBeInTheDocument();
    cleanup();
    server();
    open('/my/students/mia');
    await heading('Mia Torres');
    expect(screen.queryByText(/Behind the wheel/)).toBeNull();
  });

  it('opens from the list with the focus on the name; Back gives it back to the student', async () => {
    open();
    fireEvent.click(await screen.findByRole('link', { name: 'Mia Torres' }));
    expect(await heading('Mia Torres')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await heading('Students');
    expect(where()).toBe('/my/students');
    fireEvent.click(screen.getByRole('button', { name: 'browser back' }));
    expect(where()).toBe('/my/today');
  });

  it('by its address: works, and Back leads to the list', async () => {
    open('/my/students/mia');
    await heading('Mia Torres');
    expect(getStudents.mock.calls).toEqual([[INSTRUCTOR_ID, { includeHistory: false }]]);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await heading('Students');
    expect(where()).toBe('/my/students');
  });

  it.each([false, true])("somebody else's student can't be opened, and nothing is asked about them (laptop: %s)", async (wide) => {
    screenSize.wide = wide;
    open('/my/students/colleagues-student');
    expect(await screen.findByText("This student isn't on your list")).toBeInTheDocument();
    expect(getStudents.mock.calls).toEqual([[INSTRUCTOR_ID, { includeHistory: false }], [INSTRUCTOR_ID, { includeHistory: true }]]);
    fireEvent.click(screen.getByRole('button', { name: 'Back to your students' }));
    await heading('Students');
    expect(where()).toBe('/my/students');
  });

  it('more than 90 days ago: the message in place of the contact, and the rest of the page', async () => {
    const ella = student({
      id: 'ella', fullName: 'Ella Shaw', phone: null, primaryGuardian: null, permitStatus: null, contactOpen: false, lastLessonWithYou: '2026-09-01',
      lastLessonNote: { date: '2026-09-01', note: 'Ready for the test.' }, activeEnrollment: { id: 'e', programType: 'driver_training', status: 'completed' },
    });
    server({ active: [], past: [ella], lessons: [lesson({ studentId: 'ella', status: 'completed', date: '2026-09-01', startTime: '09:00', duration: 120 })] });
    open('/my/students/ella');
    await heading('Ella Shaw');
    expect(await screen.findByText('More than 90 days ago. Ask the office for contact details.')).toBeInTheDocument();
    expect(screen.queryAllByRole('term')).toEqual([]);
    expect(screen.queryByText(/Under 18|Permit|Not on file/)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(await screen.findByRole('region', { name: 'Lessons with you' })).toHaveTextContent('Sep 1, 9:00 AM2 hours');
    expect(screen.getByRole('region', { name: 'Your last note' })).toHaveTextContent('Sep 1Ready for the test.');
  });

  describe('Lessons with you', () => {
    const done = (id: string, date: string, more: Partial<Lesson> = {}) => lesson({ id, date, status: 'completed', startTime: '09:00', duration: 120, ...more } as never);
    const card = () => screen.findByRole('region', { name: 'Lessons with you' });
    const listed = async () => within(await card()).getAllByRole('listitem').map((li) => li.textContent);

    it('only completed driving lessons of this student, newest first', async () => {
      server({
        lessons: [
          done('a', '2026-11-20', { duration: 90 }), done('b', '2026-12-01', { startTime: '13:30' }), done('c', '2025-12-15', { duration: 60 }),
          done('x', '2026-11-21', { studentId: 'someone' }), done('y', '2026-11-22', { countsAsDriving: false }), done('z', '2026-11-23', { status: 'no_show' }), done('w', '2026-11-24', { status: 'cancelled' }), lesson(),
        ],
      });
      open('/my/students/mia');
      expect(await listed()).toEqual(['Dec 1, 1:30 PM2 hours', 'Nov 20, 9:00 AM1.5 hours', 'Dec 15, 2025, 9:00 AM1 hour']);
      expect(screen.queryByRole('button', { name: 'All lessons' })).toBeNull();
    });

    it('the latest five, then all of them, and back', async () => {
      server({ lessons: Array.from({ length: 7 }, (_, i) => done(`l${i}`, `2026-11-0${i + 1}`)) });
      open('/my/students/mia');
      expect(await listed()).toHaveLength(5);
      fireEvent.click(screen.getByRole('button', { name: 'All lessons' }));
      expect(await listed()).toHaveLength(7);
      fireEvent.click(screen.getByRole('button', { name: 'Fewer lessons' }));
      expect((await listed())[0]).toBe('Nov 7, 9:00 AM2 hours');
      expect(await listed()).toHaveLength(5);
    });

    it('none yet: no card; not loaded: says so and tries again', async () => {
      server({ active: [student({ lastLessonWithYou: null })], lessons: [lesson()] });
      open('/my/students/mia');
      await screen.findByText(/^Next: today/);
      expect(screen.queryByRole('region', { name: 'Lessons with you' })).toBeNull();
      cleanup();
      server({ lessons: [done('a', '2026-12-01')] });
      getLessons.mockRejectedValueOnce(new Error('500'));
      open('/my/students/mia');
      expect(await within(await card()).findByRole('alert')).toHaveTextContent("Your lessons didn't load.");
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(async () => expect(await listed()).toEqual(['Dec 1, 9:00 AM2 hours']));
    });
  });

  it('a failure is not "not on your list"', async () => {
    getStudents.mockRejectedValueOnce(new Error('500'));
    open('/my/students/mia');
    expect(await screen.findByRole('alert')).toHaveTextContent("This student didn't load.");
    expect(screen.queryByText(/isn't on your list/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await heading('Mia Torres');
  });
});

describe('On a laptop: the student beside the list', () => {
  beforeEach(() => {
    screenSize.wide = true;
    server({ active: [student(), adult()], past: [student({ id: 'ruby', fullName: 'Ruby Sandoval' })] });
  });

  it('the first one is open when none is chosen, one level of heading lower', async () => {
    open();
    expect(await heading('Mia Torres', 2)).toBeInTheDocument();
    expect(where()).toBe('/my/students');
    expect(screen.getByRole('link', { name: 'Mia Torres' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('another one opens at their own address, is said to a screen reader, and Back returns', async () => {
    open();
    fireEvent.click(await screen.findByRole('link', { name: 'Jordan Vance' }));
    await heading('Jordan Vance', 2);
    expect(where()).toBe('/my/students/jordan');
    expect(screen.getByRole('link', { name: 'Jordan Vance' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('Jordan Vance is open')).toHaveAttribute('role', 'status');
    fireEvent.click(screen.getByRole('button', { name: 'browser back' }));
    await heading('Mia Torres', 2);
  });

  it('a past student stays beside the past students', async () => {
    open('/my/students/past');
    fireEvent.click(await screen.findByRole('link', { name: 'Ruby Sandoval' }));
    await heading('Ruby Sandoval', 2);
    await heading('Past students');
  });

  it('nobody: only the list', async () => {
    server({ active: [] });
    open();
    await screen.findByText('No students right now. Students show here when a lesson with you is booked.');
    expect(screen.queryByText(/isn't on your list/)).toBeNull();
  });
});

describe('Fees owed to the instructor (§72)', () => {
  const diego = flag({ id: 'f-diego', studentId: 'diego', studentName: 'Diego Fuentes', studentPhone: '2135550100', lessonDate: '2026-11-30', reason: 'No-show' });
  const owed = () => screen.findByRole('region', { name: 'Owed to you' });

  it.each(['/my/students', '/my/students/past'])('on top of %s: also of somebody who is not their student, and Paid to me saves it', async (path) => {
    server({ active: [], fees: [diego] });
    paidToMe.mockResolvedValue({ success: true, data: {} } as never);
    open(path);
    const card = await owed();
    expect(card).toHaveTextContent('Diego Fuentes owes you $50No-show, Nov 30');
    // The phone, and no way into the record.
    expect(within(card).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['tel:2135550100']);
    fireEvent.click(within(card).getByRole('button', { name: /^Paid to me, Diego Fuentes/ }));
    expect(screen.getByText(/can't undo this yourself/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark paid to me' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Cash'));
    getFees.mockResolvedValue({ success: true, data: [{ ...diego, status: 'paid_to_instructor', studentPhone: null, paidOn: TODAY, paidMethod: 'cash' }] } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Mark paid to me' }));
    await waitFor(() => expect(paidToMe).toHaveBeenCalledWith('f-diego', { method: 'cash', paidOn: TODAY }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Owed to you' })).toBeNull());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Its button is gone: the focus isn't lost with it.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  it('several are all there; a settled one is behind "Settled fees" with how and when', async () => {
    server({
      fees: [
        flag({ id: 'p', studentName: 'Paid Student', status: 'paid_to_instructor', paidOn: '2026-12-05', paidMethod: 'zelle' }),
        diego, flag({ id: 'o2', studentName: 'Late Student', amount: 35.5 }),
        flag({ id: 'w', studentName: 'Waived Student', status: 'waived', waivedOn: '2026-12-04' }), flag({ id: 'c', studentName: 'Cleared Student', status: 'cleared' }),
      ],
    });
    open();
    const card = await owed();
    expect(within(card).getAllByRole('listitem').map((li) => li.querySelector('p')!.textContent)).toEqual(['Diego Fuentes owes you $50', 'Late Student owes you $35.50']);
    fireEvent.click(screen.getByRole('button', { name: 'Settled fees' }));
    const items = within(screen.getByRole('dialog', { name: 'Settled fees' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
      'Paid Student, $50Late cancel, Dec 3Paid to you Dec 5 (Zelle)',
      'Waived Student, $50Late cancel, Dec 3Waived Dec 4',
      'Cleared Student, $50Late cancel, Dec 3Cleared (assumed paid)',
    ]);
  });

  it('none: no card and no "Settled fees"', async () => {
    open();
    await row('Mia Torres');
    expect(screen.queryByRole('region', { name: 'Owed to you' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Settled fees' })).toBeNull();
  });

  it("on the student's own page: Paid to me, and the history", async () => {
    server({ fees: [flag(), flag({ id: 'v', status: 'paid_to_instructor', paidOn: '2026-12-05', paidMethod: 'venmo' }), diego] });
    paidToMe.mockResolvedValue({ success: true, data: {} } as never);
    open('/my/students/mia');
    const fees = await screen.findByRole('region', { name: 'Fees' });
    expect(fees).toHaveTextContent('Paid to you Dec 5 (Venmo)');
    expect(fees).not.toHaveTextContent('Diego');
    fireEvent.click(within(fees).getByRole('button', { name: 'Paid to me' }));
    fireEvent.click(screen.getByLabelText('Zelle'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark paid to me' }));
    await waitFor(() => expect(paidToMe).toHaveBeenCalledWith('flag-1', { method: 'zelle', paidOn: TODAY }));
  });

  it('a refused save stays in the window', async () => {
    server({ fees: [diego] });
    paidToMe.mockRejectedValue(new Error('409'));
    open();
    fireEvent.click(within(await owed()).getByRole('button', { name: /^Paid to me/ }));
    fireEvent.click(screen.getByLabelText('Cash'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark paid to me' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save. Try again.");
    expect(screen.getByRole('region', { name: 'Owed to you' })).toBeInTheDocument();
  });
});
