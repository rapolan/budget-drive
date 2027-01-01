// The moment a badge is earned (docs/ARCHITECTURE.md §122): the window, once and for the right action, and its text.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BadgeMomentProvider } from '@/contexts/BadgeMomentContext';
import { MarkLessonDialog } from '@/components/home/MarkLessonDialog';
import { MarkLessons } from '@/components/home/MarkLessons';
import { FinishWindow } from '@/components/students/finish/FinishWindow';
import { ReviewQueuePage } from '@/pages/ReviewQueue';
import { InstructorMyTodayPage } from '@/pages/instructor/MyToday';
import { finish, installSchool, removeSchool, row, school, setWidth, TODAY } from '@/test/studentsPage';
import type { BadgesEarned } from '@/types';
import { useState } from 'react';

const who = { id: 'u', role: 'owner', instructorId: 'i-dana', fullName: 'Dana Kim' };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: who }) }));
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const LAURA = { who: 'guardian' as const, firstName: 'Laura', phone: '(555) 607-1112' };
const earned = (over: Partial<BadgesEarned> = {}): BadgesEarned => ({
  studentId: 's-ava', firstName: 'Ava', hoursRequired: 6, badges: [{ badge: 'golden_ticket', how: 'all_hours' }], textTo: LAURA, ...over,
});
const answer = (path: string, badges?: BadgesEarned[]) => {
  school.answers[path] = {};
  if (badges) school.beside[path] = { badges };
};
const nowhere = { current: null };
const clock = { today: TODAY, minutes: 720 } as unknown as React.ComponentProps<typeof MarkLessonDialog>['clock'];
const lesson = (id: string, student = 'Ava Mitchell') => ({ id, studentId: 's-ava', student, instructor: 'Dana Kim', date: TODAY, startTime: '09:00', endTime: '11:00' });

function page(of: React.ReactElement) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter><BadgeMomentProvider><main>{of}</main></BadgeMomentProvider></MemoryRouter>
    </QueryClientProvider>
  );
}
const Marking: React.FC<{ action?: 'complete' | 'noShow' }> = ({ action = 'complete' }) => {
  const [open, setOpen] = useState(true);
  return open ? <MarkLessonDialog lesson={lesson('l-1')} action={action} clock={clock} fallbackRef={nowhere} onClose={() => setOpen(false)} onMarked={() => setOpen(false)} /> : <p>closed</p>;
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const settle = (ms = 20) => act(async () => { await new Promise((ready) => setTimeout(ready, ms)); });
const moment = () => screen.findByRole('dialog', { name: /completed$|^Badges earned$/ });
const none = async () => {
  await settle();
  expect(screen.queryByText(/Mile One|Cali Cruiser|Golden Ticket/)).toBeNull();
};
const posts = () => school.calls.filter((c) => c.call.startsWith('POST'));
/** The words of the ready text, as the phone gets them. */
const ready = (link: HTMLElement) => {
  const [to, body] = link.getAttribute('href')!.split('?&body=');
  return [to, decodeURIComponent(body)];
};

beforeEach(() => {
  installSchool();
  setWidth(false);
  school.settings.businessName = 'Test Driving';
  who.role = 'owner';
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

describe('the window', () => {
  it('after marking a lesson completed: the badge, its name, one line, Done and the text; and it is gone for good', async () => {
    answer('POST /lessons/l-1/complete', [earned()]);
    page(<Marking />);
    press('Mark completed');
    const dialog = await moment();
    expect(dialog).toHaveAccessibleName('Lesson completed');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(within(dialog).getByText('The Golden Ticket')).toBeInTheDocument();
    expect(within(dialog).getByText('Ava finished all 6 hours.')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Text Laura' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Copy text' })).toBeNull();
    expect(dialog.textContent).not.toMatch(/passed|licensed|certified/i);
    await settle();
    press('Done');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await none();
    expect(posts()).toHaveLength(1);
  });

  it.each([
    [[{ badge: 'mile_one', how: 'first_lesson' }], ['Ava finished the first driving lesson.'], 'Lesson completed'],
    [[{ badge: 'cali_cruiser', how: 'second_lesson' }], ['Ava finished the second driving lesson.'], 'Lesson completed'],
    [[{ badge: 'cali_cruiser', how: 'half_hours' }], ['Ava finished half of the 6 hours.'], 'Lesson completed'],
    [[{ badge: 'mile_one', how: 'first_lesson' }, { badge: 'cali_cruiser', how: 'half_hours' }], ['Ava finished the first driving lesson.', 'Ava finished half of the 6 hours.'], 'Lesson completed'],
    [[{ badge: 'cali_cruiser', how: 'program' }, { badge: 'golden_ticket', how: 'program' }], ['Ava completed the program.'], 'Program completed'],
  ] as [BadgesEarned['badges'], string[], string][])('%j', async (badges, lines, title) => {
    answer('POST /lessons/l-1/complete', [earned({ badges })]);
    page(<Marking />);
    press('Mark completed');
    const dialog = await moment();
    expect(dialog).toHaveAccessibleName(title);
    expect(within(dialog).getAllByText(/^Ava /).map((el) => el.textContent)).toEqual(lines);
    expect(within(dialog).getAllByText(/^(Mile One|Cali Cruiser|The Golden Ticket)$/)).toHaveLength(badges.length);
  });

  it('nothing earned, a no-show, or a page that only loads: no window', async () => {
    answer('POST /lessons/l-1/complete');
    page(<Marking />);
    press('Mark completed');
    await screen.findByText('closed');
    await none();
    cleanup();
    answer('POST /lessons/l-1/no-show');
    page(<Marking action="noShow" />);
    press('Mark no-show');
    await screen.findByText('closed');
    await none();
  });

  it('a save that fails: the error, and no window; then once, also after a double press', async () => {
    answer('POST /lessons/l-1/complete', [earned()]);
    school.fail['POST /lessons/l-1/complete'] = 500;
    page(<Marking />);
    press('Mark completed');
    expect(await screen.findByRole('alert')).toHaveTextContent('Refused 500');
    await none();
    school.fail = {};
    press('Mark completed');
    press('Mark completed');
    await moment();
    expect(posts()).toHaveLength(2);
    expect(screen.getAllByText('The Golden Ticket')).toHaveLength(1);
  });

  it('a program: after its own window has closed', async () => {
    answer('POST /enrollments/btw-1/complete', [earned({ badges: [{ badge: 'golden_ticket', how: 'program' }], hoursRequired: null })]);
    const Finishing = () => {
      const [open, setOpen] = useState(true);
      return open ? <FinishWindow studentId="s-ava" name="Ava Mitchell" enrollmentId="btw-1" fallbackRef={nowhere} onClose={() => {}} onDone={() => setOpen(false)} /> : null;
    };
    school.rows = [row('Ava Mitchell', { ...finish(), id: 's-ava' })];
    page(<Finishing />);
    await screen.findByText('Ava moves from Active to Completed.');
    press('Finish program');
    expect(await moment()).toHaveAccessibleName('Program completed');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('the instructor: first the note, then the window', async () => {
    who.role = 'instructor';
    school.answers['GET /lessons/instructor/i-dana'] = [{ ...lesson('l-1'), tenantId: 't', studentName: 'Ava Mitchell', instructorId: 'i-dana', vehicleId: null, status: 'scheduled', lessonType: 'behind_wheel', duration: 120, startTime: '07:00', endTime: '08:00' }];
    answer('POST /lessons/l-1/complete', [earned({ textTo: null })]);
    page(<InstructorMyTodayPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^Mark the lesson with Ava/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Finish lesson' }));
    const finish = await screen.findByRole('dialog', { name: 'Finish lesson' });
    await settle(450);
    fireEvent.change(within(finish).getByRole('textbox'), { target: { value: 'Good stops' } });
    expect(screen.queryByText('The Golden Ticket')).toBeNull();
    fireEvent.click(within(finish).getAllByRole('button').slice(-1)[0]);
    const dialog = await moment();
    expect(posts()[0].body).toEqual({ allowCorrection: false, instructorNote: 'Good stops' });
    // No number: neither button.
    expect(within(dialog).queryByRole('link')).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });
});

describe('several at once', () => {
  const inQueue = (id: string, studentName: string) => ({ id, studentId: `s-${id}`, studentName, instructorId: 'i', instructorName: 'Dana Kim', date: TODAY, startTime: '09:00', endTime: '11:00' });
  const Series = () => {
    const [open, setOpen] = useState(true);
    const list = [inQueue('l-1', 'Ava Mitchell'), inQueue('l-2', 'Ava Mitchell'), inQueue('l-3', 'Ben Ortiz')] as never[];
    return open ? <MarkLessons lessons={list} waiting={() => true} readAt={0} left={0} clock={clock} busyRef={{ current: false }} hasPlace fallbackRef={nowhere} onMarked={() => {}} onClose={() => setOpen(false)} /> : null;
  };

  it('marking one after another: nothing in between, and all of them at the end', async () => {
    answer('POST /lessons/l-1/complete', [earned({ badges: [{ badge: 'mile_one', how: 'first_lesson' }] })]);
    answer('POST /lessons/l-2/complete', [earned({ badges: [{ badge: 'cali_cruiser', how: 'half_hours' }] })]);
    answer('POST /lessons/l-3/complete', [earned({ studentId: 's-ben', firstName: 'Ben', badges: [{ badge: 'mile_one', how: 'first_lesson' }], textTo: { who: 'student', firstName: 'Ben', phone: '555-0002' } })]);
    page(<Series />);
    for (let n = 1; n <= 3; n += 1) {
      await settle(450);
      press('Completed');
      await settle(450);
      press('Mark completed');
      await waitFor(() => expect(posts()).toHaveLength(n));
      await none();
    }
    expect(await screen.findByText('All done')).toBeInTheDocument();
    await settle(450);
    // Two buttons close it: the X and Close itself.
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).slice(-1)[0]);
    const dialog = await moment();
    expect(dialog).toHaveAccessibleName('Badges earned');
    expect(within(dialog).getAllByText(/^(Mile One|Cali Cruiser|The Golden Ticket)$/).map((el) => el.textContent)).toEqual(['Mile One', 'Cali Cruiser', 'Mile One']);
    const links = within(dialog).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Text Laura', 'Text Ben']);
    expect(ready(links[0])[1]).toBe('Hi Laura! Ava earned the Mile One and Cali Cruiser badges at Test Driving.');
  });

  it('a whole day in the Review Queue, and one lesson of it', async () => {
    school.answers['GET /dashboard/review-queue'] = { days: [{ date: TODAY, overdue: false, lessons: [inQueue('l-1', 'Ava Mitchell')] }] };
    answer(`POST /dashboard/review-queue/${TODAY}/complete-all`, [earned()]);
    answer('POST /lessons/l-1/complete', [earned({ badges: [{ badge: 'mile_one', how: 'first_lesson' }] })]);
    page(<ReviewQueuePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all completed' }));
    press('Mark 1 completed');
    expect(within(await moment()).getByText('The Golden Ticket')).toBeInTheDocument();
    await settle(450);
    press('Done');
    press('Completed');
    expect(within(await moment()).getByText('Mile One')).toBeInTheDocument();
  });
});

describe('the ready text', () => {
  const open = async (over: Partial<BadgesEarned>) => {
    answer('POST /lessons/l-1/complete', [earned(over)]);
    page(<Marking />);
    press('Mark completed');
    return moment();
  };
  const CALI: BadgesEarned['badges'] = [{ badge: 'cali_cruiser', how: 'second_lesson' }];

  it.each([
    ['an adult', { badges: CALI, textTo: { who: 'student', firstName: 'Ava', phone: '(555) 607-1111' } }, 'Text Ava', 'sms:5556071111', 'Hi Ava! You earned the Cali Cruiser badge at Test Driving. Great work!'],
    ['a guardian', { badges: CALI }, 'Text Laura', 'sms:5556071112', 'Hi Laura! Ava earned the Cali Cruiser badge at Test Driving.'],
    ['a guardian without a first name', { badges: CALI, textTo: { ...LAURA, firstName: null } }, 'Text guardian', 'sms:5556071112', 'Hi! Ava earned the Cali Cruiser badge at Test Driving.'],
    ['an apostrophe and accents', { firstName: "D'André", badges: CALI, textTo: { ...LAURA, firstName: 'Zoë & Íñigo #1' } }, 'Text Zoë & Íñigo #1', 'sms:5556071112', "Hi Zoë & Íñigo #1! D'André earned the Cali Cruiser badge at Test Driving."],
    ['three badges', { badges: [{ badge: 'mile_one', how: 'program' }, { badge: 'cali_cruiser', how: 'program' }, { badge: 'golden_ticket', how: 'program' }] }, 'Text Laura', 'sms:5556071112', 'Hi Laura! Ava earned the Mile One, Cali Cruiser and Golden Ticket badges at Test Driving.'],
  ] as [string, Partial<BadgesEarned>, string, string, string][])('%s', async (_who, over, name, to, words) => {
    const link = within(await open(over)).getByRole('link', { name });
    expect(ready(link)).toEqual([to, words]);
    // Nothing in the address that a phone could read as its end.
    expect(link.getAttribute('href')!.split('?&body=')[1]).not.toMatch(/[\s'"&#?+]/);
  });

  it.each([null, { ...LAURA, phone: 'none' }])('without a number neither button, also on a laptop: %j', async (textTo) => {
    setWidth(true);
    const dialog = await open({ textTo });
    expect(within(dialog).queryByRole('link')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Copy/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('from 1024px also "Copy text", which says "Copied", and says so when the browser refuses', async () => {
    setWidth(1023);
    expect(within(await open({})).queryByRole('button', { name: 'Copy text' })).toBeNull();
    cleanup();
    setWidth(1024);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await open({ badges: CALI });
    await settle(450);
    press('Copy text');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('Hi Laura! Ava earned the Cali Cruiser badge at Test Driving.');
    cleanup();
    writeText.mockRejectedValue(new Error('no'));
    await open({ badges: CALI });
    await settle(450);
    press('Copy text');
    expect(await screen.findByRole('alert')).toHaveTextContent('Hi Laura! Ava earned the Cali Cruiser badge at Test Driving.');
  });
});
