// A student who finished and has lessons again, on their own page (docs/ARCHITECTURE.md §135), over a fake server.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  enrollment, extraRunning, findCard, finished, installSchool, lesson, menuButtons, minor, money, openAt, removeSchool, row, school, sent, setWidth, type Row,
} from '@/test/studentsPage';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const ID = 's-leo-whitfield';
const NEVER = /of 6|to go|to book|to finish|Ready to finish|No lesson for/i;
const extra = { enrollmentId: 'btw-x', isExtra: true };
const NEXT = { id: 'l-2026-12-28', date: '2026-12-28', startTime: '11:15:00', endTime: '13:15:00', instructorName: 'Dana Kim' };
const leo = (over: object = {}) => row('Leo Whitfield', { ...minor, ...extraRunning({ nextLesson: NEXT, scheduledLessons: 2, scheduledDrivingLessons: 2, balance: money({}) }), ...over });
const real = enrollment({ status: 'completed', completed: true, completionDate: '2026-10-13', wasMinorAtCompletion: true, progress: { track: 'completed', displayLabel: 'Completed', percentComplete: 100 } });
const beside = (over: object = {}) => enrollment({ id: 'btw-x', isExtra: true, enrollmentDate: '2026-12-24T00:00:00.000Z', hoursRequired: '0.00', ...over });

const part = (name: string) => screen.getByRole('region', { name });
const open = async (student: Row) => {
  school.rows = [student];
  openAt({ '/students': StudentsPage, '/students/:id': StudentPage }, `/students/${ID}`);
  await screen.findByRole('heading', { level: 1, name: 'Leo Whitfield' });
  await waitFor(() => expect(document.querySelector('[aria-busy="true"], .animate-pulse')).toBeNull());
};
const press = (name: string | RegExp, inside: HTMLElement = document.body) => act(async () => void fireEvent.click(within(inside).getByRole('button', { name })));

beforeEach(() => {
  installSchool();
  school.enrollments[ID] = [real, beside()];
  school.lessons[ID] = [
    lesson('2026-12-30', 'scheduled', { ...extra, startTime: '11:15:00', endTime: '13:15:00' }),
    lesson('2026-12-28', 'scheduled', { ...extra, startTime: '11:15:00', endTime: '13:15:00' }),
    lesson('2026-10-13', 'completed'), lesson('2026-10-03', 'completed'), lesson('2026-09-23', 'completed'),
  ];
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe('while extra lessons are running', () => {
  it('the label under the name, the check mark and the next lesson; nothing is to go, to book or to finish', async () => {
    await open(leo());
    expect(screen.getByTestId('who')).toHaveTextContent('16 years oldExtra lessons');
    expect(screen.getByRole('img', { name: 'Program completed', hidden: true })).toBeInTheDocument();
    expect(part('Next lesson')).toHaveTextContent('Mon, Dec 28, 11:15 AM');
    expect(screen.getByRole('button', { name: 'Book a lesson' })).toBeEnabled();
    expect(screen.queryByTestId('attention')).toBeNull();
    expect(screen.getByRole('main')).not.toHaveTextContent(NEVER);
    // Of the finished program only.
    expect(within(part('Permit and DMV')).getAllByText('Awaiting certificate')).toHaveLength(1);
  });

  it('Lessons has the old and the new ones, and says which are extra', async () => {
    await open(leo());
    const rows = () => within(part('Lessons')).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows()).toEqual([
      expect.stringMatching(/^Tue, Oct 13, 9:00 AMDana Kim, 2 hours$/),
      expect.stringMatching(/Mon, Dec 28, 11:15 AMDana Kim, 2 hours, extra lesson/),
      expect.stringMatching(/Wed, Dec 30, 11:15 AMDana Kim, 2 hours, extra lesson/),
    ]);
    await press('All lessons', part('Lessons'));
    expect(rows()).toHaveLength(5);
  });

  it('Programs has both, the extra one by its own name', async () => {
    await open(leo());
    expect(within(part('Programs')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Behind the wheelCompleted Oct 13'), expect.stringContaining('Extra lessonsActive'),
    ]);
  });

  it('on a phone: "3 done, 2 extra booked"', async () => {
    setWidth(false);
    await open(leo());
    expect(screen.getByRole('button', { name: /^Lessons/ })).toHaveTextContent('3 done, 2 extra booked');
    expect(screen.getByRole('button', { name: /^Programs/ })).toHaveTextContent('Extra lessons');
  });

  it('nothing to drop, to finish or to archive in the menu', async () => {
    await open(leo());
    await press(/^More/);
    expect(menuButtons()).toEqual(['Call', 'Text', 'Email', 'Edit contact info', 'Full record']);
  });

  it('the Programs window has no button for the extra program, and no second behind the wheel to add', async () => {
    await open(leo());
    await press('Edit programs');
    const window_ = await screen.findByRole('dialog', { name: 'Programs of Leo Whitfield' });
    const card = await within(window_).findByRole('group', { name: 'Extra lessons' });
    expect(card).toHaveTextContent('Extra lessonsActiveEnds by itself when every lesson is marked and paid');
    expect(within(card).queryAllByRole('button')).toEqual([]);
    expect(within(window_).queryByRole('group', { name: 'Behind the wheel, not enrolled' })).toBeNull();
  });

  it('reopening the finished program: the server\'s own sentence is shown', async () => {
    const SAYS = "This student has extra lessons now, so the finished program can't be reopened. Mark or cancel the extra lessons first.";
    school.fail['POST /enrollments/btw-1/reopen'] = 409;
    school.failWith = { error: SAYS };
    await open(leo());
    await press('Edit programs');
    const window_ = await screen.findByRole('dialog', { name: 'Programs of Leo Whitfield' });
    await press('Reopen', await within(window_).findByRole('group', { name: 'Behind the wheel' }));
    fireEvent.change(within(window_).getByLabelText(/Reason for reopening/), { target: { value: 'By mistake' } });
    await press('Confirm reopen', window_);
    expect(sent('POST /enrollments/btw-1/reopen')).toHaveLength(1);
    expect(await within(window_).findByText(SAYS)).toBeInTheDocument();
  });

  it('on the Students page: "Extra lessons" under the name, and no button', async () => {
    school.rows = [leo()];
    openAt({ '/students': StudentsPage, '/students/:id': StudentPage }, '/students');
    const card = await findCard('Leo Whitfield');
    expect(card).toHaveTextContent('Extra lessonsMon, 11:15 AM');
    expect(card).not.toHaveTextContent(NEVER);
  });
});

describe('once they are over', () => {
  beforeEach(() => {
    school.enrollments[ID] = [real, beside({ status: 'completed', completed: true, completionDate: '2026-12-22', wasMinorAtCompletion: true })];
    school.lessons[ID] = [lesson('2026-12-22', 'completed', extra), lesson('2026-10-13', 'completed')];
  });

  it('Completed again, with "Book a lesson", and only the finished program waits for a certificate', async () => {
    await open(row('Leo Whitfield', { ...minor, ...finished() }));
    expect(screen.getByTestId('who')).toHaveTextContent('16 years oldCompleted');
    expect(screen.getByRole('button', { name: 'Book a lesson' })).toBeEnabled();
    expect(within(part('Permit and DMV')).getAllByText('Awaiting certificate')).toHaveLength(1);
    await press('Edit programs');
    const window_ = await screen.findByRole('dialog', { name: 'Programs of Leo Whitfield' });
    const card = await within(window_).findByRole('group', { name: 'Extra lessons' });
    expect(within(card).queryAllByRole('button')).toEqual([]);
    expect(card).not.toHaveTextContent('Awaiting certificate');
  });
});
