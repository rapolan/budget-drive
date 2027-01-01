// Finishing a student is easy to find (docs/ARCHITECTURE.md §108, §111, §122): right after the last lesson, on Students, and on the student's page.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkLessonDialog } from '@/components/home/MarkLessonDialog';
import { MarkLessons } from '@/components/home/MarkLessons';
import { BadgeMomentProvider } from '@/contexts/BadgeMomentContext';
import {
  TODAY, asked, book, btw, change, classroom, enrollment, fee, findCard, finish, hours, inSection, installSchool, lesson, lessonOn, menuButtons, minor, money, online, openAt, pay, quiet, removeSchool, row, school, section, setWidth, writes, type Row,
} from '@/test/studentsPage';
import type { BadgesEarned, ReadyToFinish } from '@/types';
import { ReviewQueuePage } from './ReviewQueue';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);
vi.mock('@/components/scheduling/SmartBookingForm', () => ({ SmartBookingForm: ({ preselectedStudent }: { preselectedStudent?: { fullName: string } }) => <p>Booking for {preselectedStudent?.fullName}</p> }));

const pages = { '/students': StudentsPage, '/students/:id': StudentPage };
const COMPLETE = 'POST /enrollments/btw-1/complete';
const settle = (ms = 20) => act(async () => { await new Promise((ready) => setTimeout(ready, ms)); });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const question = (name: string) => screen.findByRole('dialog', { name: `Finish ${name}'s program?` });
const isla = (over: object = {}) => row('Isla Brown', finish({ ...minor, ...over }));

beforeEach(() => {
  installSchool();
  school.settings.businessName = 'Test Driving';
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe('right after the last lesson', () => {
  const ready = (over: Partial<ReadyToFinish> = {}): ReadyToFinish => ({ studentId: 's-isla-brown', firstName: 'Isla', fullName: 'Isla Brown', enrollmentId: 'btw-1', hoursRequired: 6, ...over });
  const golden: BadgesEarned = { studentId: 's-isla-brown', firstName: 'Isla', hoursRequired: 6, badges: [{ badge: 'golden_ticket', how: 'all_hours' }], textTo: { who: 'guardian', firstName: 'Megan', phone: '(555) 607-2222' } };
  const marks = (id: string, beside: object) => {
    school.answers[`POST /lessons/${id}/complete`] = {};
    school.beside[`POST /lessons/${id}/complete`] = beside;
  };
  const nowhere = { current: null };
  const clock = { today: TODAY, minutes: 720 } as unknown as React.ComponentProps<typeof MarkLessonDialog>['clock'];
  const inQueue = (id: string, studentName: string) => ({ id, studentId: `s-${id}`, studentName, instructorId: 'i', instructorName: 'Dana Kim', date: TODAY, startTime: '09:00', endTime: '11:00' });
  const page = (of: React.ReactElement) =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        <MemoryRouter><BadgeMomentProvider><main>{of}</main></BadgeMomentProvider></MemoryRouter>
      </QueryClientProvider>
    );
  const Marking = () => {
    const [open, setOpen] = useState(true);
    const shut = () => setOpen(false);
    return open ? <MarkLessonDialog lesson={{ id: 'l-1', student: 'Isla Brown', instructor: 'Dana Kim', date: TODAY, startTime: '09:00', endTime: '11:00' } as never} action="complete" clock={clock} fallbackRef={nowhere} onClose={shut} onMarked={shut} /> : <p>closed</p>;
  };
  const moment = (title = 'Lesson completed') => screen.findByRole('dialog', { name: title });

  beforeEach(() => {
    setWidth(false);
    school.rows = [isla()];
  });

  it('with a badge: the badge, the card, and the text to the parent', async () => {
    marks('l-1', { badges: [golden], ready: [ready()] });
    page(<Marking />);
    press('Mark completed');
    const dialog = await moment();
    expect(dialog).toHaveTextContent('The Golden Ticket');
    expect(within(dialog).getByTestId('ready')).toHaveTextContent('All 6 hours are doneIsla is ready to finish behind the wheel.Finish program');
    expect(within(dialog).getByRole('link', { name: 'Text Megan' })).toBeInTheDocument();
  });

  it("without a badge: the same window with only the card, and the student's own hours", async () => {
    marks('l-1', { ready: [ready({ hoursRequired: 10 })] });
    page(<Marking />);
    press('Mark completed');
    const dialog = await moment();
    expect(dialog).toHaveTextContent('All 10 hours are done');
    expect(dialog).not.toHaveTextContent('6 hours');
    expect(within(dialog).queryByText(/Mile One|Cali Cruiser|Golden Ticket/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes()).toEqual(['POST /lessons/l-1/complete']);
  });

  it('no answer about it, or an empty one: the lesson is saved and nothing opens', async () => {
    marks('l-1', { ready: [] });
    page(<Marking />);
    press('Mark completed');
    await screen.findByText('closed');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"Finish program" asks first; Cancel comes back to the card, and finishing saves once', async () => {
    marks('l-1', { badges: [golden], ready: [ready()] });
    school.answers[COMPLETE] = {};
    school.beside[COMPLETE] = { badges: [{ ...golden, badges: [{ badge: 'golden_ticket', how: 'program' }] }] };
    page(<Marking />);
    press('Mark completed');
    await moment();
    await settle(450);
    press('Finish program');
    const asks = await question('Isla Brown');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.click(within(asks).getByRole('button', { name: 'Cancel' }));
    await moment();
    await settle(450);
    press('Finish program');
    await within(await question('Isla Brown')).findByTestId('follows');
    await settle(450);
    press('Finish program');
    press('Finish program');
    expect(await moment('Program completed')).toHaveTextContent('Isla completed the program.');
    expect(screen.getAllByText('The Golden Ticket')).toHaveLength(1);
    expect(screen.queryByTestId('ready')).toBeNull();
    expect(writes().filter((c) => c === COMPLETE)).toHaveLength(1);
  });

  it('finished by somebody else meanwhile: said once, and the card does not come back', async () => {
    marks('l-1', { ready: [ready()] });
    page(<Marking />);
    press('Mark completed');
    await moment();
    await settle(450);
    change('Isla Brown', { lifecycleStatus: 'completed', activeEnrollment: null, finishing: [] });
    press('Finish program');
    const asks = await question('Isla Brown');
    await within(asks).findByText('Already finished');
    await settle(450);
    fireEvent.click(within(asks).getByRole('button', { name: 'Done' }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes()).not.toContain(COMPLETE);
  });

  it('several at once: one window at the end, a card for each who is ready', async () => {
    marks('l-0', { badges: [{ ...golden, studentId: 's-mia', firstName: 'Mia' }] });
    marks('l-1', { badges: [golden], ready: [ready()] });
    marks('l-2', { ready: [ready({ studentId: 's-owen', firstName: 'Owen', fullName: 'Owen Castillo', enrollmentId: 'btw-2', hoursRequired: 8 })] });
    const Series = () => {
      const [open, setOpen] = useState(true);
      return open ? <MarkLessons lessons={[inQueue('l-0', 'Mia Minor'), inQueue('l-1', 'Isla Brown'), inQueue('l-2', 'Owen Castillo')] as never[]} waiting={() => true} readAt={0} left={0} clock={clock} busyRef={{ current: false }} hasPlace fallbackRef={nowhere} onMarked={() => {}} onClose={() => setOpen(false)} /> : null;
    };
    page(<Series />);
    for (let n = 1; n <= 3; n += 1) {
      await settle(450);
      press('Completed');
      await settle(450);
      press('Mark completed');
      await waitFor(() => expect(writes()).toHaveLength(n));
      expect(screen.queryByTestId('ready')).toBeNull();
    }
    await screen.findByText('All done');
    await settle(450);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).slice(-1)[0]);
    const dialog = await moment('Lessons completed');
    expect(within(dialog).getAllByTestId('ready').map((card) => card.textContent)).toEqual([
      'All 6 hours are doneIsla is ready to finish behind the wheel.Finish program',
      'All 8 hours are doneOwen is ready to finish behind the wheel.Finish program',
    ]);
    expect(within(dialog).getByRole('button', { name: 'Finish program, Owen Castillo' })).toBeInTheDocument();
    // Who is ready comes first, also when somebody else was marked before them.
    expect(within(dialog).getAllByTestId('ready')[0].compareDocumentPosition(within(dialog).getByText('Mia finished all 6 hours.')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a whole day in the Review Queue', async () => {
    school.answers['GET /dashboard/review-queue'] = { days: [{ date: TODAY, overdue: false, lessons: [inQueue('l-1', 'Isla Brown')] }] };
    school.answers[`POST /dashboard/review-queue/${TODAY}/complete-all`] = [];
    school.beside[`POST /dashboard/review-queue/${TODAY}/complete-all`] = { ready: [ready()] };
    page(<ReviewQueuePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all completed' }));
    press('Mark 1 completed');
    expect(await moment()).toHaveTextContent('Isla is ready to finish behind the wheel.');
  });
});

describe('on Students', () => {
  const everybody = (): Row[] => [
    isla({ balance: money({ credit: 200 }) }),
    row('Carl Class', finish({ ...classroom(4), progress: undefined, activeEnrollment: null, reason: { code: 'class_done' } })),
    row('Owen Castillo', book({ ...minor, ...hours(2, 6, 1) })),
    row('Tia Track', { nextLesson: lessonOn('2026-12-30') }),
    row('Quinn Quiet', quiet()),
  ];
  const open = (state?: object) => openAt(pages, { pathname: '/students', state });
  const pill = (name: RegExp) => within(screen.getByRole('group', { name: 'Show' })).queryByRole('button', { name });
  const pills = () => within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button').map((b) => b.textContent);
  const view = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name }));

  it.each([true, false])('the group stands on top with its number, and nobody is in two (laptop: %s)', async (laptop) => {
    setWidth(laptop);
    school.rows = everybody();
    open();
    await findCard('Isla Brown');
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['Ready to finish', 'Next step', 'On track', 'Quiet']));
    expect(within(section('Ready to finish')).getByRole('heading').textContent).toBe('Ready to finish 2');
    expect(inSection('Ready to finish')).toEqual(['Isla Brown', 'Carl Class']);
    expect(inSection('Next step')).toEqual(['Owen Castillo']);
    expect(pills()).toEqual(['Active 5', 'To finish 2', 'To book 1', 'To pay 0', 'Follow up 0']);
  });

  it('the same in the list and in Side by side', async () => {
    setWidth(1400);
    school.rows = everybody();
    open();
    await findCard('Isla Brown');
    view('List');
    expect(within(await screen.findByRole('region', { name: 'Ready to finish' })).getAllByRole('row').slice(1).map((r) => r.querySelector('[data-student]')!.textContent)).toEqual(['Isla Brown', 'Carl Class']);
    expect(within(section('Other active students')).getByRole('heading').textContent).toBe('Other active students 3');
    expect(screen.getAllByText('Isla Brown', { selector: '[data-student]' })).toHaveLength(1);
    view('Side by side');
    const side = await screen.findByTestId('side-list');
    await waitFor(() => expect(within(side).getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Ready to finish', 'Next step', 'On track', 'Quiet']));
    expect(within(side).getByRole('heading', { name: 'Ready to finish 2' })).toBeInTheDocument();
  });

  it('the card does not repeat the ring, and its Finish opens the question', async () => {
    school.rows = everybody();
    open();
    const card = await findCard('Isla Brown');
    expect(within(card).getByTestId('line').textContent).toBe('Ready to finish');
    fireEvent.click(within(card).getByRole('button', { name: 'Finish Isla Brown' }));
    const asks = await question('Isla Brown');
    expect(await within(asks).findByText('$200 credit on the account')).toBeInTheDocument();
  });

  it('the pill: gone at 0, but not while it is chosen', async () => {
    school.rows = [row('Owen Castillo', book(minor))];
    open();
    await findCard('Owen Castillo');
    expect(pill(/^To finish/)).toBeNull();
    cleanup();
    open({ filter: 'to_finish' });
    expect(await screen.findByText('Nobody to finish')).toBeInTheDocument();
    expect(pill(/^To finish 0$/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('more than one page: the number is the server\'s, and "Show more" brings the rest', async () => {
    school.rows = Array.from({ length: 53 }, (_, i) => row(`Ready ${String(i + 1).padStart(2, '0')}`, finish(minor)));
    open();
    await findCard('Ready 01');
    expect(within(section('Ready to finish')).getByRole('heading').textContent).toBe('Ready to finish 53');
    expect(pill(/^To finish 53$/)).toBeInTheDocument();
    press('Show more');
    await findCard('Ready 53');
    expect(inSection('Ready to finish')).toHaveLength(53);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('a viewer: no group, no pill, no button', async () => {
    school.role = 'viewer';
    school.rows = everybody();
    open();
    const card = await findCard('Isla Brown');
    expect(screen.queryByRole('region', { name: 'Ready to finish' })).toBeNull();
    expect(pill(/finish/i)).toBeNull();
    expect(within(card).queryByRole('button', { name: /finish/i })).toBeNull();
    expect(document.body).not.toHaveTextContent(/Ready to finish|To finish/);
    expect(school.refused).toEqual([]);
  });

  it('finished: the list is right without a reload', async () => {
    school.rows = everybody();
    school.after[COMPLETE] = () => change('Isla Brown', { lifecycleStatus: 'completed', group: null, nextStep: null, reason: null, activeEnrollment: null, fits: {}, finishing: [] });
    open();
    fireEvent.click(within(await findCard('Isla Brown')).getByRole('button', { name: 'Finish Isla Brown' }));
    await within(await question('Isla Brown')).findByTestId('follows');
    press('Finish program');
    await waitFor(() => expect(pill(/^To finish 1$/)).toBeInTheDocument());
    expect(inSection('Ready to finish')).toEqual(['Carl Class']);
    expect(asked().length).toBeGreaterThan(1);
  });
});

describe("on the student's page", () => {
  const open = async (student: Row) => {
    school.rows = [student];
    openAt(pages, `/students/${student.id}`);
    await screen.findByRole('heading', { level: 1, name: student.fullName });
    await waitFor(() => expect(document.querySelector('.animate-pulse')).toBeNull());
  };
  const answer = () => within(screen.getByRole('region', { name: 'Next lesson' })).getByTestId('answer');

  it.each([true, false])('"Finish program" is the main button, and a lesson more is in the "…" (laptop: %s)', async (laptop) => {
    setWidth(laptop);
    school.lessons['s-isla-brown'] = [lesson('2026-12-20', 'completed')];
    await open(isla());
    expect(screen.getAllByRole('button', { name: 'Finish program' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Book a lesson' })).toBeNull();
    expect(answer().textContent).toBe('All 6 hours are done');
    expect(screen.getByRole('region', { name: 'Next lesson' })).toHaveTextContent('Last lesson Sun, Dec 20');
    expect(screen.queryByRole('button', { name: 'Finish Isla Brown' })).toBeNull();
    press('More actions for Isla Brown');
    expect(menuButtons()).toContain('Book a lesson');
    press('Book a lesson');
    expect(await screen.findByText('Booking for Isla Brown')).toBeInTheDocument();
  });

  it("the student's own hours, and the question", async () => {
    await open(isla(hours(10, 10, 5)));
    expect(answer().textContent).toBe('All 10 hours are done');
    press('Finish program');
    expect(await within(await question('Isla Brown')).findByText('10 of 10 hours, 5 lessons done')).toBeInTheDocument();
  });

  it.each<[string, () => Row]>([
    ['money owed', () => row('Isla Brown', pay(150, true, { ...minor, ...btw(3, 3) }))],
    ['an unpaid fee', () => row('Isla Brown', fee(50, { ...minor, ...btw(3, 3) }))],
    ['a lesson still booked', () => row('Isla Brown', { ...minor, ...btw(3, 3), nextLesson: lessonOn('2026-12-30'), scheduledLessons: 1 })],
  ])('something else first, %s: as it was', async (_what, student) => {
    await open(student());
    expect(screen.queryByRole('button', { name: 'Finish program' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Book a lesson' })).toBeInTheDocument();
    expect(answer().textContent).not.toMatch(/hours are done/);
    expect(screen.getByTestId('who').textContent).toBe('16 years oldAll hours done');
  });

  it.each<[string, () => Row]>([
    ['classroom', () => row('Isla Brown', finish({ ...minor, ...classroom(4), progress: undefined, activeEnrollment: null, reason: { code: 'class_done' } }))],
    ['an adult', () => row('Isla Brown', book(btw(2, 2, 'lessons')))],
  ])('%s: their own Finish and "Book a lesson" stay', async (_what, student) => {
    await open(student());
    expect(screen.getByRole('button', { name: 'Finish Isla Brown' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book a lesson' })).toBeInTheDocument();
    expect(answer().textContent).toBe('None booked');
  });

  it('a viewer sees no button and no reminder', async () => {
    school.role = 'viewer';
    await open(isla());
    expect(screen.queryByRole('button', { name: /finish/i })).toBeNull();
    expect(answer().textContent).toBe('None booked');
    expect(screen.getByTestId('who').textContent).toBe('16 years oldAll hours done');
    expect(school.refused).toEqual([]);
  });

  it('under the name one sentence for a screen reader, and the same for the eye', async () => {
    await open(isla());
    expect(screen.getByText('16 years old, 6 of 6 driving hours, 3 lessons done, ready to finish.')).toBeInTheDocument();
    expect(screen.getByTestId('who').textContent).toBe('16 years oldReady to finish');
    expect(screen.getByTestId('who')).toHaveAttribute('aria-hidden', 'true');
    expect(document.body).not.toHaveTextContent(/Minor, 16/);
  });

  it('without a birth date: a label in place of the age', async () => {
    await open(row('Isla Brown', { ...btw(3, 3), dateOfBirth: null, nextStep: 'add', reason: { code: 'no_birth_date' }, group: 'next' }));
    expect(screen.getByTestId('who').textContent).toBe('Birth date missingAll hours done');
  });

  // Nothing gets lost: what was under the name is still on the page.
  it.each<[string, () => Row, object[], [string, string][]]>([
    ['hours', () => row('Isla Brown', book({ ...minor, ...hours(4, 6, 2) })), [enrollment()], [['Lessons', '2 lessons done, 1'], ['Programs', 'Behind the wheel']]],
    ['an adult', () => row('Isla Brown', book(btw(2, 2, 'lessons'))), [enrollment()], [['Lessons', '2 lessons done'], ['Programs', 'Behind the wheel']]],
    ['classroom', () => row('Isla Brown', { ...minor, ...classroom(2) }), [enrollment({ id: 'de-1', programType: 'driver_education', deDeliveryMode: 'classroom', classroomAttendance: { attendedCurriculumDays: [1, 2], isComplete: false } })], [['Programs', 'Driver education']]],
    ['online', () => row('Isla Brown', { ...minor, ...online(12) }), [enrollment({ id: 'de-1', programType: 'driver_education', deDeliveryMode: 'online', manualCompletedHours: 12 })], [['Programs', 'Driver education']]],
  ])('still on the page: %s', async (_what, student, enrollments, where) => {
    school.enrollments['s-isla-brown'] = enrollments;
    await open(student());
    for (const [part, words] of where) expect(within(screen.getByRole('region', { name: part })).getAllByText(new RegExp(words))[0]).toBeInTheDocument();
  });
});
