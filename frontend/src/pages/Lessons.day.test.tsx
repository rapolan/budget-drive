import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNavigate } from 'react-router-dom';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installSchool, lessonOn, place, quiet, removeSchool, renderLessons, school, sent, slot, THURSDAY } from '@/test/lessonsPage';
import type { HomeRole } from '@/test/homePage';
import { LessonsPage } from './Lessons';

// Day, its panel and the open times (docs/ARCHITECTURE.md §105).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);

beforeEach(() => installSchool());
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

const openDay = async (day = THURSDAY) => {
  const view = renderLessons(<LessonsPage />, { openDay: day });
  await screen.findByTestId('day-grid');
  return view;
};
const block = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name},`) });
const panel = () => screen.findByRole('region', { name: 'Lesson details' });
const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });
const press = (name: string | RegExp, where: HTMLElement = document.body) => fireEvent.click(within(where).getByRole('button', { name }));

const NORA = () => lessonOn(THURSDAY, 'Nora Hayes', '10:15', '12:15');

describe('Day', () => {
  it('shows the day of every instructor, with city and how many are done', async () => {
    school.lessons = [
      lessonOn(THURSDAY, 'Eli Foster', '08:00', '10:00', { status: 'completed' }),
      NORA(),
      lessonOn(THURSDAY, 'Max Hill', '12:30', '14:30', { status: 'cancelled', pickupAddress: 'Lincoln High School' }),
      lessonOn('2027-01-15', 'Other Day', '08:00', '10:00'),
    ];
    await openDay();
    expect(await block('Eli Foster')).toHaveTextContent('Chula Vista');
    expect(await block('Nora Hayes')).toHaveTextContent('10:15, Mark this');
    // No guess where the address does not clearly name a city.
    expect(await block('Max Hill')).not.toHaveTextContent('Lincoln');
    expect(screen.queryByText('Other Day')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('grid-row').map((r) => r.textContent)).toEqual(['Dana Kim1 of 2 done', 'Luis OrtegaNo lessons']);
    expect(screen.getByRole('list', { name: 'Lessons on Thursday, January 14' })).toBeInTheDocument();
    expect(screen.getByTestId('now-line')).toBeInTheDocument();
  });

  it('fits 13 hours in the width, and scrolls when the day is longer', async () => {
    school.lessons = [lessonOn(THURSDAY, 'Ruby Chen', '19:00', '21:00')];
    const { unmount } = await openDay();
    await block('Ruby Chen');
    expect((screen.getByTestId('day-grid').firstElementChild as HTMLElement).style.minWidth).toBe('');
    unmount();
    school.lessons = [lessonOn(THURSDAY, 'Ruby Chen', '20:30', '21:30')];
    await openDay();
    await block('Ruby Chen');
    expect((screen.getByTestId('day-grid').firstElementChild as HTMLElement).style.minWidth).not.toBe('');
  });

  it('another day has no line for now, and its unmarked lessons are to mark or upcoming by date', async () => {
    school.lessons = [lessonOn('2027-01-13', 'Zoe Adams', '19:00', '21:00'), lessonOn('2027-01-15', 'Ava Mitchell', '08:00', '10:00')];
    await openDay('2027-01-13');
    expect(await block('Zoe Adams')).toHaveAccessibleName(/mark this$/);
    expect(screen.queryByTestId('now-line')).not.toBeInTheDocument();
    press('Next day');
    press('Next day');
    expect(await block('Ava Mitchell')).toHaveAccessibleName(/upcoming$/);
    // All of it from one load of the week.
    expect(sent('GET /lessons/date-range')).toHaveLength(1);
  });
});

describe('the panel beside the day', () => {
  it('opens beside the calendar, marks the lesson, and gives the focus back', async () => {
    school.lessons = [NORA()];
    school.lastNote = { date: '2027-01-07', notes: null, instructorNote: 'smooth stops' };
    await openDay();
    const lesson = await block('Nora Hayes');
    fireEvent.click(lesson);
    const beside = await panel();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(lesson).toHaveAttribute('aria-current', 'true');
    expect(await within(beside).findByRole('heading', { name: 'Nora Hayes' })).toBeInTheDocument();
    expect(beside).toHaveTextContent('10:15 AM to 12:15 PM');
    expect(beside).toHaveTextContent('This lesson ended. What happened?');
    expect(await within(beside).findByText('Dana Kim')).toBeInTheDocument();
    expect(beside).toHaveTextContent('512 Third Ave, Chula Vista, CA 91910');
    expect(within(beside).getByRole('link', { name: '(555) 607-1144' })).toHaveAttribute('href', 'tel:(555) 607-1144');
    expect(beside).toHaveTextContent('2 of 3, behind the wheel');
    expect(beside).toHaveTextContent('$150 left to pay');
    expect(await within(beside).findByText(/smooth stops/)).toBeInTheDocument();
    await waitFor(() => expect(beside).toHaveFocus());
    press('Close panel', beside);
    await waitFor(() => expect(lesson).toHaveFocus());
    expect(screen.queryByRole('region', { name: 'Lesson details' })).not.toBeInTheDocument();
  });

  it('leaves money out when the student call gives none', async () => {
    school.lessons = [NORA()];
    school.enrollment = { id: 'e1' };
    await openDay();
    fireEvent.click(await block('Nora Hayes'));
    const beside = await panel();
    await within(beside).findByText('(555) 607-1144');
    expect(beside).not.toHaveTextContent('Money');
    expect(school.calls.some((c) => c.call.includes('/payments'))).toBe(false);
  });

  it('closes when the day changes', async () => {
    school.lessons = [NORA()];
    await openDay();
    fireEvent.click(await block('Nora Hayes'));
    await panel();
    press('Next day');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Lesson details' })).not.toBeInTheDocument());
    press('Previous day');
    await block('Nora Hayes');
    expect(screen.queryByRole('region', { name: 'Lesson details' })).not.toBeInTheDocument();
  });

  it('is the normal sheet below 1280px', async () => {
    installSchool({ width: 1279 });
    school.lessons = [NORA()];
    await openDay();
    const lesson = await block('Nora Hayes');
    lesson.focus();
    fireEvent.click(lesson);
    const sheet = await dialog('Lesson details');
    expect(sheet).toHaveTextContent('This lesson ended. What happened?');
    press('Close panel', sheet);
    await waitFor(() => expect(lesson).toHaveFocus());
  });

  it('opens the student', async () => {
    school.lessons = [NORA()];
    await openDay();
    fireEvent.click(await block('Nora Hayes'));
    press('Open student', await panel());
    expect(place).toEqual({ path: '/students/s-Nora Hayes', state: null });
  });

  it('Back from the student is the same day again, with the same filters', async () => {
    const TheirPage = () => {
      const navigate = useNavigate();
      return place.path.startsWith('/students/') ? <button onClick={() => navigate(-1)}>Back</button> : <LessonsPage />;
    };
    school.lessons = [lessonOn('2027-01-13', 'Zoe Adams', '19:00', '21:00')];
    renderLessons(<main><TheirPage /></main>, { openDay: '2027-01-13' });
    fireEvent.click(await block('Zoe Adams'));
    press('Open student', await panel());
    press('Back');
    expect(await block('Zoe Adams')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Lessons on Wednesday, January 13' })).toBeInTheDocument();
  });
});

describe.each(['owner', 'admin', 'staff'] as HomeRole[])('what %s can do in the panel', (role) => {
  beforeEach(() => {
    school.role = role;
  });

  describe.each([
    ['Completed', 'Mark as completed?', 'Mark completed', 'complete', 'done'],
    ['No-show', 'Mark as a no-show?', 'Mark no-show', 'no-show', 'no-show'],
    ['Cancel', 'Cancel this lesson?', 'Cancel lesson', 'cancel', 'cancelled'],
  ])('%s', (choice, question, confirm, path, word) => {
    it('asks first, sends one call for a double click, and refreshes', async () => {
      const lesson = NORA();
      school.lessons = [lesson];
      await openDay();
      fireEvent.click(await block('Nora Hayes'));
      press(choice, await panel());
      const ask = await dialog(question);
      expect(sent(`POST /lessons/${lesson.id}/${path}`)).toHaveLength(0);
      const yes = within(ask).getByRole('button', { name: confirm });
      const slotsBefore = sent('POST /availability/find-slots').length;
      fireEvent.click(yes);
      fireEvent.click(yes);
      await waitFor(async () => expect(await block('Nora Hayes')).toHaveAccessibleName(new RegExp(`${word}$`)));
      expect(sent(`POST /lessons/${lesson.id}/${path}`).map((c) => c.body)).toEqual([{ allowCorrection: false }]);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      // The open times can have changed too.
      await waitFor(() => expect(sent('POST /availability/find-slots').length).toBeGreaterThan(slotsBefore));
    });

    it('a failure stays on screen and can be tried again', async () => {
      const lesson = NORA();
      school.lessons = [lesson];
      school.fail[`POST /lessons/${lesson.id}/${path}`] = 409;
      await openDay();
      fireEvent.click(await block('Nora Hayes'));
      press(choice, await panel());
      const ask = await dialog(question);
      press(confirm, ask);
      expect(await within(ask).findByRole('alert')).toHaveTextContent('Refused 409');
      expect(await block('Nora Hayes')).toHaveAccessibleName(/mark this$/);
      school.fail = {};
      press(confirm, ask);
      await waitFor(async () => expect(await block('Nora Hayes')).toHaveAccessibleName(new RegExp(`${word}$`)));
    });
  });

  it('corrects a completed lesson', async () => {
    const lesson = lessonOn(THURSDAY, 'Eli Foster', '08:00', '10:00', { status: 'completed' });
    school.lessons = [lesson];
    await openDay();
    fireEvent.click(await block('Eli Foster'));
    const beside = await panel();
    expect(beside).not.toHaveTextContent('What happened?');
    press('Correct', beside);
    press('No-show', await dialog('Correct this lesson'));
    // First the lesson's fees are looked up (§107).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark no-show' })).toBeEnabled());
    press('Mark no-show');
    await waitFor(() => expect(sent(`POST /lessons/${lesson.id}/no-show`).map((c) => c.body)).toEqual([{ allowCorrection: true }]));
  });

  it('writes the note for the instructor, and the other details', async () => {
    const lesson = lessonOn(THURSDAY, 'Leo Grant', '14:45', '16:45', { notes: 'Bring glasses' });
    school.lessons = [lesson];
    await openDay();
    fireEvent.click(await block('Leo Grant'));
    const beside = await panel();
    expect(beside).toHaveTextContent('Bring glasses');
    press('Edit', beside);
    const note = within(beside).getByRole('textbox', { name: /note for the instructor/i });
    expect(note).toHaveValue('Bring glasses');
    fireEvent.change(note, { target: { value: 'New note' } });
    expect(within(beside).getByDisplayValue('512 Third Ave, Chula Vista, CA 91910')).toBeInTheDocument();
    press('Admin details', beside);
    expect(within(beside).getByTitle('Select Lesson Type')).toHaveValue('behind_wheel');
    press('Save changes', beside);
    await waitFor(() => expect(sent(`PUT /lessons/${lesson.id}`)).toHaveLength(1));
    expect(sent(`PUT /lessons/${lesson.id}`)[0].body).toEqual({
      lessonType: 'behind_wheel', cost: 150, pickupAddress: '512 Third Ave, Chula Vista, CA 91910', vehicleId: null, notes: 'New note', lessonNumber: 2,
    });
  });

  it('a save that fails keeps what was typed', async () => {
    const lesson = lessonOn(THURSDAY, 'Eli Foster', '08:00', '10:00', { status: 'completed' });
    school.lessons = [lesson];
    school.fail[`PUT /lessons/${lesson.id}`] = 500;
    await openDay();
    fireEvent.click(await block('Eli Foster'));
    const beside = await panel();
    press('Edit', beside);
    fireEvent.change(within(beside).getByRole('textbox', { name: /note for the instructor/i }), { target: { value: 'Late note' } });
    press('Save changes', beside);
    expect(await within(beside).findByText('Refused 500')).toBeInTheDocument();
    expect(within(beside).getByRole('textbox', { name: /note for the instructor/i })).toHaveValue('Late note');
    // A closed lesson takes only its note.
    expect(sent(`PUT /lessons/${lesson.id}`)[0].body).toEqual({ notes: 'Late note' });
  });

  it('reschedules a lesson that has not started, and only such a lesson', async () => {
    school.lessons = [lessonOn(THURSDAY, 'Leo Grant', '14:45', '16:45'), lessonOn(THURSDAY, 'Omar Reed', '12:30', '14:30')];
    await openDay();
    fireEvent.click(await block('Omar Reed'));
    expect(within(await panel()).queryByRole('button', { name: 'Reschedule' })).not.toBeInTheDocument();
    fireEvent.click(await block('Leo Grant'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reschedule' })).toBeInTheDocument());
    press('Reschedule', await panel());
    const form = await dialog('Move a lesson for Leo Grant');
    expect(form).toHaveTextContent('Now booked');
    expect(within(form).queryByPlaceholderText('Name, phone or email')).not.toBeInTheDocument();
    expect(sent('GET /students/s-Leo Grant').length).toBeGreaterThan(0);
  });

  it('books a cancelled lesson again, for a student read by id', async () => {
    school.lessons = [lessonOn(THURSDAY, 'Max Hill', '14:45', '16:45', { status: 'cancelled', cancelReason: 'weather' })];
    await openDay();
    fireEvent.click(await block('Max Hill'));
    press('Book Again', await panel());
    expect(await dialog('Book a lesson for Max Hill')).toBeInTheDocument();
  });
});

describe('a viewer', () => {
  beforeEach(() => {
    school.role = 'viewer';
    school.slots = [slot('i-luis', THURSDAY, '14:45', '16:45')];
    school.lessons = [NORA()];
  });

  it('sees every view and no buttons that write, and is refused nothing', async () => {
    await openDay();
    expect(await block('Nora Hayes')).toHaveAccessibleName(/to mark$/);
    fireEvent.click(await block('Nora Hayes'));
    const seen = await dialog('Lesson');
    expect(seen).not.toHaveTextContent('607-1144');
    expect(within(seen).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
    press('Close', seen);
    for (const view of ['Week', 'Month', 'List']) {
      press(view);
      await quiet();
      expect(screen.queryByRole('button', { name: /book|mark lesson|cancel lesson|reschedule|edit lesson|open time/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/open$/)).not.toBeInTheDocument();
    }
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(school.refused).toEqual([]);
    expect(sent('POST /availability/find-slots')).toEqual([]);
  });
});

describe('open times', () => {
  const open = () => screen.queryAllByRole('button', { name: /open time/ }).map((b) => b.getAttribute('aria-label'));

  it('come from one call for the days shown, at the school lesson length', async () => {
    school.scheduling.defaultLessonDuration = 90;
    school.slots = [slot('i-dana', THURSDAY, '14:45', '16:15'), slot('i-luis', '2027-01-16', '10:00', '11:30')];
    renderLessons(<LessonsPage />);
    expect(await screen.findAllByText('1 open')).toHaveLength(2);
    await quiet();
    // From today: a day that is over has nothing open.
    expect(sent('POST /availability/find-slots').map((c) => c.body)).toEqual([
      { startDate: '2027-01-14T00:00:00Z', endDate: '2027-01-16T23:59:59Z', duration: 90 },
    ]);
  });

  it('follow a change of hours or time off made on another page', async () => {
    let show: (page: boolean) => void = () => undefined;
    const App = () => {
      const [lessons, setLessons] = useState(true);
      show = setLessons;
      return lessons ? <LessonsPage /> : <p>Instructors</p>;
    };
    school.slots = [slot('i-dana', '2027-01-15', '08:00', '10:00'), slot('i-dana', '2027-01-15', '14:45', '16:45')];
    renderLessons(<App />);
    expect(await screen.findByText('2 open')).toBeInTheDocument();
    act(() => show(false));
    school.slots = [...school.slots, slot('i-luis', '2027-01-15', '08:00', '10:00')];
    school.timeOff = [{ id: 'o', instructorId: 'i-dana', startDate: '2027-01-15', endDate: '2027-01-15', startTime: '14:00', endTime: '17:00', isApproved: true } as never];
    act(() => show(true));
    await waitFor(() => expect(screen.getAllByText('1 open')).toHaveLength(2));
    expect(screen.queryByText('2 open')).not.toBeInTheDocument();
  });

  it('are not asked for in a week that is over', async () => {
    renderLessons(<LessonsPage />, { openDay: '2027-01-06' });
    await screen.findByTestId('day-grid');
    await quiet();
    expect(sent('POST /availability/find-slots')).toEqual([]);
  });

  it('leave out what has started, what is too close to a lesson, and time off', async () => {
    school.tenantNow.currentTime = '13:15';
    school.lessons = [
      lessonOn('2027-01-15', 'Ann A', '07:00', '08:50'),
      lessonOn('2027-01-15', 'Ben B', '11:15', '13:00', { instructorId: 'i-luis' }),
      // Not in the way: cancelled, no-show, another day.
      lessonOn('2027-01-16', 'Cal C', '09:00', '11:00', { status: 'cancelled' }),
      lessonOn('2027-01-16', 'Dee D', '09:00', '11:00', { status: 'no_show' }),
    ];
    school.timeOff = [
      { instructorId: 'i-luis', startDate: '2027-01-16T00:00:00.000Z', endDate: '2027-01-17T00:00:00.000Z', startTime: null, endTime: null, isApproved: true },
      { instructorId: 'i-dana', startDate: '2027-01-15T00:00:00.000Z', endDate: '2027-01-15T00:00:00.000Z', startTime: '13:00:00', endTime: '15:00:00', isApproved: true },
      { instructorId: 'i-dana', startDate: '2027-01-16T00:00:00.000Z', endDate: '2027-01-16T00:00:00.000Z', startTime: null, endTime: null, isApproved: false },
    ];
    school.slots = [
      slot('i-dana', '2027-01-13', '14:00', '16:00'), // find-slots also gives the day before
      slot('i-dana', THURSDAY, '13:15', '15:15'), // starts right now
      slot('i-dana', THURSDAY, '13:16', '15:16'), // still ahead
      slot('i-dana', '2027-01-15', '09:00', '11:00'), // 10 minutes after Ann
      slot('i-dana', '2027-01-15', '09:05', '11:05'), // exactly the buffer
      slot('i-dana', '2027-01-15', '14:30', '16:30'), // into the partial time off
      slot('i-dana', '2027-01-15', '15:00', '17:00'), // right after it
      slot('i-luis', '2027-01-15', '09:01', '11:01'), // 14 minutes before Ben
      slot('i-luis', '2027-01-15', '09:00', '11:00'), // exactly the buffer
      slot('i-dana', '2027-01-16', '09:00', '11:00'), // asked for time off, not approved
      slot('i-luis', '2027-01-16', '09:00', '11:00'), // whole day off
    ];
    renderLessons(<LessonsPage />);
    await screen.findByText('2 open');
    expect(open()).toEqual([
      '1 open time for Dana Kim on Thursday, January 14: 1:16 PM. Book it',
      '2 open times for Dana Kim on Friday, January 15: 9:05 AM and 3:00 PM. Open this day',
      '1 open time for Dana Kim on Saturday, January 16: 9:00 AM. Book it',
      '1 open time for Luis Ortega on Friday, January 15: 9:00 AM. Book it',
    ]);
  });

  it('an instructor with none shows nothing, never "0 open"', async () => {
    renderLessons(<LessonsPage />);
    await screen.findByText('No lessons this week');
    await quiet();
    expect(open()).toEqual([]);
    expect(screen.queryByText(/0 open/)).not.toBeInTheDocument();
  });

  it.each(['POST /availability/find-slots', 'GET /availability/settings', 'GET /availability/instructor/i-dana/time-off'])(
    'when %s fails, the lessons are as normal with one small line',
    async (call) => {
      school.lessons = [NORA()];
      school.slots = [slot('i-dana', THURSDAY, '14:45', '16:45')];
      school.fail[call] = 500;
      renderLessons(<LessonsPage />);
      expect(await screen.findByText("Open times couldn't be loaded")).toBeInTheDocument();
      expect(screen.getByText('Nora H.')).toBeInTheDocument();
      expect(open()).toEqual([]);
    }
  );

  const forNewStudent = async (form: HTMLElement) => {
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'New' } });
    fireEvent.click(await within(form).findByRole('button', { name: /^New Student/ }));
    await within(form).findByRole('heading', { name: 'Check and book' });
  };

  it('one in a week cell opens the booking form with that instructor, date and time', async () => {
    school.slots = [slot('i-luis', '2027-01-15', '14:45', '16:45')];
    renderLessons(<LessonsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^1 open time/ }));
    const form = await dialog('Book a lesson');
    await forNewStudent(form);
    expect(form).toHaveTextContent('Luis Ortega');
    expect(form).toHaveTextContent('Fri, Jan 15, 2:45 PM');
    expect(form).toHaveTextContent('2-hour drive');
  });

  it('more than one opens that day, where each is a block', async () => {
    school.slots = [slot('i-luis', '2027-01-15', '08:00', '10:00'), slot('i-luis', '2027-01-15', '14:45', '16:45')];
    renderLessons(<LessonsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^2 open times/ }));
    expect(screen.getByTestId('shown-dates')).toHaveTextContent('Fri, Jan 15');
    expect(await screen.findByText('2:45 open')).toBeInTheDocument();
    expect(sent('POST /availability/find-slots')).toHaveLength(1);
  });

  it('a block books exactly that time, and the calendar shows it', async () => {
    school.slots = [slot('i-luis', THURSDAY, '14:45', '16:45')];
    await openDay();
    fireEvent.click(await screen.findByRole('button', { name: 'Open time, 2:45 PM to 4:45 PM, Luis Ortega. Book it' }));
    const form = await dialog('Book a lesson');
    await forNewStudent(form);
    expect(sent('POST /availability/find-slots-ranked')).toEqual([]);
    const slotsBefore = sent('POST /availability/find-slots').length;
    fireEvent.click(within(form).getByRole('button', { name: 'Book lesson' }));
    await waitFor(() => expect(sent('POST /lessons')).toHaveLength(1));
    expect(sent('POST /lessons')[0].body).toMatchObject({
      studentId: 's-New Student', instructorId: 'i-luis', date: THURSDAY, startTime: '14:45:00', endTime: '16:45:00', duration: 120,
    });
    await waitFor(() => expect(sent('POST /availability/find-slots').length).toBeGreaterThan(slotsBefore));
    expect(await screen.findByRole('button', { name: /^New Booking, 2:45 PM/ })).toBeInTheDocument();
  });

  it('are hidden once they have started, without a new call', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    school.tenantNow.currentTime = '14:44';
    school.slots = [slot('i-luis', THURSDAY, '14:45', '16:45')];
    await openDay();
    await screen.findByText('2:45 open');
    await act(async () => void vi.advanceTimersByTime(61000));
    expect(screen.queryByText('2:45 open')).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});
