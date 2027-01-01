// The Students page as cards (docs/ARCHITECTURE.md §108), over a fake server.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TODAY, add, asked, book, btw, call, card, change, classroom, fee, findCard, finish, hours, guardian, inSection, installSchool, lastAsked, lessonOn, menuButton, menuButtons, minor, money,
  nameButton, online, openStudents, pay, quiet, removeSchool, row, school, section, setWidth, writes, type Row,
} from '@/test/studentsPage';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

// The record and the booking form have tests of their own: here, only what
// they are opened with.
vi.mock('@/components/students/StudentModal', () => ({
  StudentModal: ({ student, initialTab, onClose, canCloseOut, canSeeMoney }: Record<string, any>) => (
    <div data-testid="record" data-tab={initialTab} data-close-out={canCloseOut} data-money={canSeeMoney}>
      <p>Record of {student?.fullName ?? 'a new student'}</p>
      <button type="button" onClick={onClose}>Close record</button>
    </div>
  ),
}));
vi.mock('@/components/scheduling/SmartBookingForm', () => ({
  SmartBookingForm: ({ preselectedStudent, onBookingComplete, onCancel }: Record<string, any>) => (
    <div data-testid="booking">
      <p>Booking for {preselectedStudent?.fullName}</p>
      <button type="button" onClick={() => onBookingComplete('l-new')}>Book it</button>
      <button type="button" onClick={onCancel}>Cancel booking</button>
    </div>
  ),
}));

const user = () => userEvent.setup();
const press = (el: HTMLElement) => user().click(el);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const step = (word: string, name: string) => within(card(name)).getByRole('button', { name: `${word} ${name}` });
const menu = async (name: string) => {
  await findCard(name);
  await press(button(`More actions for ${name}`));
  return menuButtons();
};
const choose = async (name: string, item: string) => {
  await menu(name);
  await press(menuButton(item));
};
/** The student's own page (§111) took the place of the list. */
const theirPage = (name: string) => expect(screen.getByTestId('student-page')).toHaveTextContent(`Page of ${name}`);
const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });
/** The button of the question, once what it says has loaded. */
const finishButton = async (name: string) => {
  const box = await dialog(`Finish ${name}'s program?`);
  await within(box).findByTestId('follows');
  return within(box).getByRole('button', { name: 'Finish program' });
};
const open = (state?: object) => openStudents(StudentsPage, state);
const chip = (name: string) => within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name });
const hold = () => {
  let release!: () => void;
  const until = new Promise<void>((r) => (release = r));
  return { until, release: () => act(async () => release()) };
};

const NO_SHOW = { code: 'no_show', date: '2026-12-24' };
const alert = { noShowAlert: { notificationId: 'n-1', date: '2026-12-24' } };

beforeEach(installSchool);
afterEach(() => {
  cleanup();
  removeSchool();
  vi.useRealTimers();
});

/** One of each, in the server's order. */
const everyKind = (): Row[] => [
  row('Zoe Adams', call(NO_SHOW, alert)),
  row('Eli Foster', pay(150, true, { nextLesson: lessonOn(TODAY) })),
  row('Fay Fee', fee(40, { nextLesson: lessonOn('2026-12-26', '09:00:00') })),
  row('Layla Cook', book(btw(0, 3))),
  row('Upton Owes', pay(300, false, { nextLesson: lessonOn('2026-12-25') })),
  row('Bea Blank', add('no_birth_date', { dateOfBirth: null, nextLesson: lessonOn('2026-12-25') })),
  row('Owen Diaz', finish(minor)),
  row('Chloe Park', { nextLesson: lessonOn(TODAY, '14:45:00') }),
  row('Priya Anand', { nextLesson: lessonOn('2026-12-26', '09:00:00'), balance: money({ credit: 270 }) }),
  row('Quinn Quiet', quiet()),
];

describe('the header', () => {
  it('says Students, then Guardians, Cards / List and Add a student; no Back line and no subtitle', async () => {
    open();
    expect(await screen.findByRole('heading', { level: 1, name: 'Students' })).toBeInTheDocument();
    const names = within(screen.getByRole('main')).getAllByRole('button').map((b) => b.textContent);
    expect(names.slice(0, 4)).toEqual(['Guardians', 'Cards', 'List', 'Add a student']);
    expect(screen.queryByText('Back')).toBeNull();
    expect(screen.queryByText(/manage your driving school/i)).toBeNull();
    expect(screen.queryByText(/side by side/i)).toBeNull();
  });

  it('Add a student opens an empty record', async () => {
    open();
    await press(await screen.findByRole('button', { name: 'Add a student' }));
    expect(screen.getByText('Record of a new student')).toBeInTheDocument();
  });

  it('Guardians shows the guardians, with a way back to the students', async () => {
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    await press(button('Guardians'));
    expect(screen.getByRole('heading', { level: 1, name: 'Guardians' })).toBeInTheDocument();
    expect(button('Add a guardian')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zoe Adams' })).toBeNull();
    await press(button('Back to Students'));
    expect(screen.getByRole('heading', { level: 1, name: 'Students' })).toBeInTheDocument();
    expect(await findCard('Zoe Adams')).toBeInTheDocument();
  });
});

describe('Cards or List', () => {
  it('opens on Cards the first time, and after that on the view last used in this browser', async () => {
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    expect(button('Cards')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('table')).toBeNull();
    await press(button('List'));
    expect(await screen.findByRole('region', { name: 'Ready to finish' })).toContainElement(screen.getAllByRole('table')[0]);
    expect(screen.getAllByRole('table')).toHaveLength(2);
    cleanup();
    sessionStorage.clear(); // another day, the same browser
    open();
    expect(await screen.findAllByRole('table')).toHaveLength(2);
    expect(button('List')).toHaveAttribute('aria-pressed', 'true');
  });

  it('a phone has no switch and always shows cards', async () => {
    school.rows = everyKind();
    open();
    await press(await screen.findByRole('button', { name: 'List' }));
    cleanup();
    setWidth(false);
    open();
    await findCard('Zoe Adams');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'List' })).toBeNull();
    expect(button('Add a student')).toBeInTheDocument();
    expect(button('Guardians')).toBeInTheDocument();
  });

  it('a stored view it does not know is Cards', async () => {
    localStorage.setItem('students_view', 'side-by-side');
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('sections', () => {
  it('Ready to finish, Next step, On track and Quiet, each with its count for the whole school; Quiet is closed', async () => {
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    expect(within(section('Next step')).getByRole('heading')).toHaveTextContent('Next step 6');
    expect(within(section('Ready to finish')).getByRole('heading')).toHaveTextContent('Ready to finish 1');
    expect(inSection('Ready to finish')).toEqual(['Owen Diaz']);
    expect(within(section('On track')).getByRole('heading')).toHaveTextContent('On track 2');
    expect(inSection('Next step')).toEqual(['Zoe Adams', 'Eli Foster', 'Fay Fee', 'Layla Cook', 'Upton Owes', 'Bea Blank']);
    expect(inSection('On track')).toEqual(['Chloe Park', 'Priya Anand']);
    const line = within(section('Quiet')).getByRole('button', { name: /quiet/i });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(line).toHaveTextContent('1');
    expect(screen.queryByRole('button', { name: 'Quinn Quiet' })).toBeNull();
    await press(line);
    expect(await within(section('Quiet')).findByRole('button', { name: 'Quinn Quiet' })).toBeInTheDocument();
    expect(card('Quinn Quiet')).toHaveTextContent('No lesson for 75 days');
    expect(lastAsked()).toMatchObject({ group: 'quiet' });
    await press(line);
    expect(screen.queryByRole('button', { name: 'Quinn Quiet' })).toBeNull();
  });

  it('a section with nobody in it is not there', async () => {
    school.rows = [row('Chloe Park', { nextLesson: lessonOn(TODAY) })];
    open();
    await findCard('Chloe Park');
    expect(screen.queryByRole('region', { name: 'Next step' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Quiet' })).toBeNull();
  });

  it('more than 50: Show more adds the next ones, nobody twice', async () => {
    school.rows = [...Array.from({ length: 120 }, (_, i) => row(`Tess Track${String(i).padStart(3, '0')}`, { nextLesson: lessonOn(TODAY) })), row('Quinn Quiet', quiet())];
    open();
    await findCard('Tess Track000');
    expect(within(section('On track')).getByRole('heading')).toHaveTextContent('On track 120');
    expect(inSection('On track')).toHaveLength(50);
    await press(button('Show more'));
    await findCard('Tess Track099');
    await press(button('Show more'));
    await findCard('Tess Track119');
    expect(new Set(inSection('On track')).size).toBe(120);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(asked().slice(0, 3).map((q) => q.page)).toEqual(['1', '2', '3']);
  });

  it('the one student who needs a call is on top, also when they are the oldest of 120', async () => {
    school.rows = [row('Olga Oldest', call(NO_SHOW, alert)), ...Array.from({ length: 119 }, (_, i) => row(`Tess Track${i}`, { nextLesson: lessonOn(TODAY) }))];
    open();
    await findCard('Olga Oldest');
    expect(inSection('Next step')).toEqual(['Olga Oldest']);
    expect(chip('Follow up 1')).toBeInTheDocument();
  });
});

describe('what a card says, and its button', () => {
  const AMBER = 'status-warning';
  const GREEN = 'status-success';
  const line = (name: string) => within(card(name)).getByTestId('line');
  const amount = (name: string) => within(card(name)).queryByTestId('money');

  it.each([
    ['a no-show today', call(NO_SHOW), 'No-show today'],
    ['a no-show', call({ code: 'no_show', date: '2026-12-20' }), 'No-show Dec 20'],
    ['a cancelled lesson', call({ code: 'cancelled', date: '2026-12-20' }), 'Lesson cancelled Dec 20'],
    ['an expired permit', call({ code: 'permit_expired', date: '2026-12-20' }), 'Permit expired Dec 20'],
    ['a permit that expired another year', call({ code: 'permit_expired', date: '2025-12-20' }), 'Permit expired Dec 20, 2025'],
    ['no lesson for a while', call({ code: 'lesson_gap', date: '2026-12-03', days: 21 }), 'No lesson for 21 days'],
    ['no lesson after enrolling', call({ code: 'no_lessons', date: '2026-12-15', days: 9 }), 'Enrolled Dec 15, no lesson yet'],
  ])('Call, %s: amber, and the reason in bold amber', async (_what, over, words) => {
    school.rows = [row('Zoe Adams', over)];
    open();
    const it = await findCard('Zoe Adams');
    expect(line('Zoe Adams')).toHaveTextContent(new RegExp(`^${words}$`));
    expect(line('Zoe Adams').className).toMatch(/status-warning-text/);
    expect(line('Zoe Adams').className).toMatch(/font-semibold/);
    expect(it.className).toContain(AMBER);
    expect(step('Call', 'Zoe Adams').className).toContain(AMBER);
    expect(amount('Zoe Adams')).toHaveTextContent('Paid');
    expect(amount('Zoe Adams')!.className).not.toContain(AMBER);
  });

  it('Pay with attention: amber, and the amount in bold amber beside the next lesson', async () => {
    school.rows = [row('Eli Foster', pay(150, true, { nextLesson: lessonOn(TODAY) }))];
    open();
    const it = await findCard('Eli Foster');
    expect(line('Eli Foster')).toHaveTextContent('Today, 8:00 AM');
    expect(line('Eli Foster').className).not.toContain(AMBER);
    expect(amount('Eli Foster')).toHaveTextContent('Owes $150');
    expect(amount('Eli Foster')!.className).toMatch(/font-semibold.*status-warning-text|status-warning-text.*font-semibold/);
    expect(it.className).toContain(AMBER);
    expect(step('Pay', 'Eli Foster').className).toContain(AMBER);
  });

  it('Pay without attention: blue, nothing amber', async () => {
    school.rows = [row('Upton Owes', pay(300, false, { nextLesson: lessonOn('2026-12-25') }))];
    open();
    const it = await findCard('Upton Owes');
    expect(line('Upton Owes')).toHaveTextContent('Tomorrow, 8:00 AM');
    expect(amount('Upton Owes')).toHaveTextContent('Owes $300');
    expect(it.outerHTML).not.toContain(AMBER);
    expect(step('Pay', 'Upton Owes').className).toMatch(/bg-accent-soft/);
  });

  it.each([
    [150, 'Owes $150'],
    [150.5, 'Owes $150.50'],
    [1490, 'Owes $1,490'],
  ])('owing %s reads %s', async (owed, words) => {
    school.rows = [row('Eli Foster', pay(owed, true))];
    open();
    await findCard('Eli Foster');
    expect(amount('Eli Foster')).toHaveTextContent(words);
  });

  it('a fee, alone or on top of what is owed, is named', async () => {
    school.rows = [row('Fay Fee', fee(40)), row('Both Due', { ...fee(40), ...pay(150, true), hasOutstandingFee: true, outstandingFeeAmount: '40.00' })];
    open();
    await findCard('Fay Fee');
    expect(amount('Fay Fee')).toHaveTextContent('Fee due $40');
    expect(amount('Both Due')).toHaveTextContent('Owes $150 + $40 fee');
  });

  it.each([
    ['Book', 'No lesson booked', book()],
    ['Add', 'Birth date missing', add('no_birth_date')],
    ['Add', 'Guardian missing', add('no_guardian')],
    ['Add', 'No program yet', add('no_program', { activeEnrollment: null, progress: undefined })],
  ])('%s: blue, "%s"', async (word, words, over) => {
    school.rows = [row('Layla Cook', over)];
    open();
    const it = await findCard('Layla Cook');
    expect(line('Layla Cook')).toHaveTextContent(words);
    expect(step(word, 'Layla Cook').className).toMatch(/bg-accent-soft/);
    expect(it.outerHTML).not.toContain(AMBER);
    expect(it.outerHTML).not.toContain(GREEN);
  });

  it.each([
    ['Ready to finish', finish(minor), '6/6hours'],
    ['All class days attended', finish({ ...classroom(4), reason: { code: 'class_done' } }), '4/4'],
  ])('Finish: green, "%s"', async (words, over, count) => {
    school.rows = [row('Owen Diaz', over)];
    open();
    const it = await findCard('Owen Diaz');
    expect(line('Owen Diaz')).toHaveTextContent(words);
    expect(step('Finish', 'Owen Diaz').className).toContain(GREEN);
    expect(within(it).getByRole('img').outerHTML).toContain(GREEN);
    expect(within(it).getByRole('img')).toHaveTextContent(count);
    expect(it.outerHTML).not.toContain(AMBER);
  });

  it('on track: no button, nothing colored', async () => {
    school.rows = [row('Priya Anand', { nextLesson: lessonOn('2026-12-26', '09:00:00'), balance: money({ credit: 270 }) })];
    open();
    const it = await findCard('Priya Anand');
    expect(line('Priya Anand')).toHaveTextContent('Sat, 9:00 AM');
    expect(amount('Priya Anand')).toHaveTextContent('$270 credit');
    expect(within(it).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Priya Anand', 'More actions for Priya Anand']);
    expect(it.outerHTML).not.toMatch(/status-(warning|success)/);
  });

  it.each([
    ['2026-12-30', 'Wed, 8:00 AM'],
    ['2026-12-31', 'Dec 31, 8:00 AM'],
    ['2027-01-04', 'Jan 4, 8:00 AM'],
  ])('a lesson on %s reads "%s"', async (date, words) => {
    school.rows = [row('Chloe Park', { nextLesson: lessonOn(date) })];
    open();
    await findCard('Chloe Park');
    expect(line('Chloe Park')).toHaveTextContent(new RegExp(`^${words}$`));
  });

  it.each([
    ['a class to come', classroom(0), 'January class'],
    ['no class yet', { ...classroom(0), deEnrollment: { ...classroom(0).deEnrollment, cohortName: null } }, 'Not in a class yet'],
    ['online', online(12), 'Online class'],
    ['nothing booked, by a student who can still wait', btw(1, 3), 'No lesson booked'],
  ])('on track without a lesson: %s', async (_what, over, words) => {
    school.rows = [row('Dina Class', over)];
    open();
    await findCard('Dina Class');
    expect(line('Dina Class')).toHaveTextContent(new RegExp(`^${words}$`));
  });

  it('money: Paid only with money on record; unknown says nothing', async () => {
    school.rows = [
      row('Paid Up', { nextLesson: lessonOn(TODAY) }),
      row('No History', { nextLesson: lessonOn(TODAY), balance: money({ hasMoneyHistory: false }) }),
      row('Not Known', { nextLesson: lessonOn(TODAY), balance: money({ unknown: true }) }),
    ];
    open();
    await findCard('Paid Up');
    expect(amount('Paid Up')).toHaveTextContent('Paid');
    expect(amount('No History')).toBeNull();
    expect(amount('Not Known')).toBeNull();
  });

  it.each([
    ['2/6hours', btw(1, 3), '2 of 6 driving hours'],
    ['0/6hours', btw(0, 3), '0 of 6 driving hours'],
    ['1.5/6hours', hours(1.5, 6, 1), '1.5 of 6 driving hours'],
    ['8hours', btw(4, 3), '8 driving hours'],
    ['2/4', classroom(2), '2 of 4 class days'],
    ['0done', btw(0, 0, 'lessons'), 'No lessons yet'],
    ['2done', btw(2, 3, 'lessons'), '2 lessons done'],
    ['12h', online(12), '12 hours of online class'],
    ['12.5h', online('12.50'), '12.5 hours of online class'],
    ['0h', online(null), '0 hours of online class'],
  ])('the ring: %s', async (words, over, spoken) => {
    school.rows = [row('Ring Test', { ...over, nextLesson: lessonOn(TODAY) })];
    open();
    const ring = within(await findCard('Ring Test')).getByRole('img', { name: spoken });
    expect(ring.textContent).toBe(words);
  });

  it('the ring turns green only when the app knows all is done, not for an adult who can still book', async () => {
    school.rows = [
      row('Ada Adult', { ...btw(2, 2, 'lessons'), nextLesson: null, ...book(btw(2, 2, 'lessons')) }),
      row('Mia More', { ...btw(4, 3), nextLesson: lessonOn(TODAY) }),
    ];
    open();
    await findCard('Ada Adult');
    expect(within(card('Ada Adult')).getByRole('img').outerHTML).not.toContain(GREEN);
    // No set total, so no arc either: only the ring itself.
    expect(within(card('Ada Adult')).getByRole('img').querySelectorAll('circle')).toHaveLength(1);
    expect(within(card('Mia More')).getByRole('img').querySelectorAll('circle')).toHaveLength(2);
    expect(within(card('Mia More')).getByRole('img').outerHTML).toContain(GREEN);
  });

  it('counted hours: the lessons on a line of their own above the one that was there; an adult has none', async () => {
    school.rows = [row('Mia Minor', { ...minor, ...book(hours(3, 6, 3)), ...pay(150, true), nextStep: 'book' }), row('Ada Adult', book(btw(2, 2, 'lessons')))];
    open();
    const it = await findCard('Mia Minor');
    expect(within(it).getByTestId('lessons')).toHaveTextContent(/^3 lessons done, 2 to go$/);
    expect(within(it).getByTestId('lessons').compareDocumentPosition(line('Mia Minor')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line('Mia Minor')).toHaveTextContent(/^No lesson booked$/);
    expect(amount('Mia Minor')).toHaveTextContent('Owes $150');
    expect(within(card('Ada Adult')).queryByTestId('lessons')).toBeNull();
  });

  it('no codes, no seconds, no percentages anywhere', async () => {
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    const words = screen.getByRole('main').textContent!;
    expect(words).not.toMatch(/BTW|\bDE\b|%|\d:\d\d:\d\d|undefined|NaN|null/);
  });

  it('name and button are two real buttons, never one in the other; the name covers the rest of the card', async () => {
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    expect(document.querySelectorAll('button button, a button, button a')).toHaveLength(0);
    for (const b of within(card('Zoe Adams')).getAllByRole('button')) expect(b.tagName).toBe('BUTTON');
    await press(nameButton('Zoe Adams'));
    theirPage('Zoe Adams');
  });
});

describe('the filters', () => {
  beforeEach(() => {
    school.rows = [
      ...everyKind(),
      row('Dan Dropped', { lifecycleStatus: 'dropped', group: null, balance: money({ owed: 150 }), closeOutAvailable: false, closeOut: { id: 'c', reasonCode: 'moved_away', note: null } }),
      row('Cara Completed', { lifecycleStatus: 'completed', group: null, ...btw(3, 3) }),
      row('Ari Archived', { lifecycleStatus: 'archived', group: null, archivedAt: '2026-11-01T00:00:00Z' }),
    ];
  });

  it('Active, To book, To pay and Follow up carry the counts of the whole school', async () => {
    open();
    await findCard('Zoe Adams');
    const names = within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button').map((b) => b.textContent);
    expect(names.slice(0, 4)).toEqual(['Active 10', 'To finish 1', 'To book 2', 'To pay 3']);
    expect(chip('Active 10')).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    ['To book 2', 'book', 'To book', ['Zoe Adams', 'Layla Cook']],
    ['To pay 3', 'pay', 'To pay', ['Eli Foster', 'Fay Fee', 'Upton Owes']],
    ['Follow up 1', 'call', 'Follow up', ['Zoe Adams']],
  ])('%s asks the server, and shows one list', async (name, asks, heading, who) => {
    open();
    await findCard('Zoe Adams');
    await press(chip(name));
    await screen.findByRole('region', { name: heading });
    expect(inSection(heading)).toEqual(who);
    expect(within(section(heading)).getByRole('heading')).toHaveTextContent(`${heading} ${who.length}`);
    expect(lastAsked()).toMatchObject({ status: 'active', step: asks });
    expect(chip(name)).toHaveAttribute('aria-pressed', 'true');
    await press(chip('Active 10'));
    expect(await screen.findByRole('region', { name: 'Next step' })).toBeInTheDocument();
  });

  it.each([
    ['Dropped', 'Dan Dropped', 'Dropped - owes $150'],
    ['Completed', 'Cara Completed', 'Completed'],
    ['Archived', 'Ari Archived', 'Archived'],
  ])('%s: one calm list with no sections, and what could be done is in the menu', async (word, name, words) => {
    open();
    await findCard('Zoe Adams');
    await press(button('Filters'));
    await press(within(await dialog('Filters')).getByRole('radio', { name: new RegExp(`^${word}`) }));
    await press(within(await dialog('Filters')).getByRole('button', { name: 'Done' }));
    await findCard(name);
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([word]);
    expect(card(name)).toHaveTextContent(words);
    expect(card(name).outerHTML).not.toMatch(/status-warning/);
    expect(within(card(name)).getAllByRole('button')).toHaveLength(2);
    const items = await menu(name);
    expect(items).toEqual(expect.arrayContaining(['Edit contact info', 'Full record']));
    // Archived: restored first (§112).
    expect(items.includes('Book a lesson')).toBe(word !== 'Archived');
    // The button says what is chosen, in words and with a mark.
    await user().keyboard('{Escape}');
    expect(button(`Filters: ${word}`)).toContainElement(screen.getByTestId('filter-mark'));
  });

  it('program and sort are written out, and asked of the server', async () => {
    open();
    await findCard('Zoe Adams');
    expect(screen.queryByTestId('filter-mark')).toBeNull();
    await press(button('Filters'));
    const panel = await dialog('Filters');
    expect(within(within(panel).getByRole('group', { name: 'Program' })).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual([
      'Both', 'Behind the wheel', 'Driver education',
    ]);
    expect(within(within(panel).getByRole('group', { name: 'Sort by' })).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual([
      'Next step', 'Name', 'Newest first', 'Oldest first', 'Longest since a lesson', 'Closest to done',
    ]);
    await press(within(panel).getByRole('radio', { name: 'Behind the wheel' }));
    await press(within(panel).getByRole('radio', { name: 'Name' }));
    await waitFor(() => expect(lastAsked()).toMatchObject({ program: 'btw', sort: 'name' }));
    await press(within(panel).getByRole('button', { name: 'Done' }));
    expect(button('Filters: Behind the wheel, sorted by name')).toHaveFocus();
    // Any order but the next step is one list, in that order.
    const list = await screen.findByRole('region', { name: 'Active' });
    await waitFor(() => expect(inSection('Active')[0]).toBe('Bea Blank'));
    expect(list).toBeInTheDocument();
    await press(button(/^Filters/));
    await press(within(await dialog('Filters')).getByRole('button', { name: 'Clear' }));
    await press(within(await dialog('Filters')).getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('region', { name: 'Next step' })).toBeInTheDocument();
    expect(button('Filters')).toBeInTheDocument();
  });

  it('are still there after the page was left', async () => {
    open();
    await findCard('Zoe Adams');
    await press(chip('To pay 3'));
    await screen.findByRole('region', { name: 'To pay' });
    cleanup();
    open();
    expect(await screen.findByRole('region', { name: 'To pay' })).toBeInTheDocument();
  });

  it('a phone has the same filters', async () => {
    setWidth(false);
    open();
    await findCard('Zoe Adams');
    await press(chip('To book 2'));
    await screen.findByRole('region', { name: 'To book' });
    expect(inSection('To book')).toEqual(['Zoe Adams', 'Layla Cook']);
    await press(button('Filters'));
    expect(await dialog('Filters')).toBeInTheDocument();
  });
});

describe('Call', () => {
  const links = (el: HTMLElement) => within(el).getAllByRole('link').map((a) => `${a.getAttribute('aria-label')} ${a.getAttribute('href')}`);

  it('a minor with two guardians: the main guardian, the other one, then the student; each can be called and texted', async () => {
    school.rows = [row('Zoe Adams', { ...call(NO_SHOW, alert), ...minor })];
    school.guardians['s-zoe-adams'] = [guardian('Rob', '(555) 010-0003', { relationship: 'father' }), guardian('Ann', '(555) 010-0002', { isPrimary: true })];
    open();
    await findCard('Zoe Adams');
    await press(step('Call', 'Zoe Adams'));
    const panel = await dialog('Call Zoe Adams');
    expect(panel).toHaveTextContent('No-show today');
    await within(panel).findByText('Ann Lee');
    expect(links(panel)).toEqual([
      'Call Ann Lee tel:5550100002', 'Text Ann Lee sms:5550100002',
      'Call Rob Lee tel:5550100003', 'Text Rob Lee sms:5550100003',
      'Call Zoe Adams tel:5550100001', 'Text Zoe Adams sms:5550100001',
      'Email Zoe Adams mailto:zoe@example.com',
    ]);
    expect(panel).toHaveTextContent('Mother');
    expect(panel).toHaveTextContent('Father');
  });

  it('a minor with one guardian who has no number: said, and the student is left', async () => {
    school.rows = [row('Zoe Adams', { ...call(NO_SHOW), ...minor, email: null })];
    school.guardians['s-zoe-adams'] = [guardian('Ann', null)];
    open();
    await findCard('Zoe Adams');
    await press(step('Call', 'Zoe Adams'));
    const panel = await dialog('Call Zoe Adams');
    expect(await within(panel).findByText('No phone number')).toBeInTheDocument();
    expect(links(panel)).toEqual(['Call Zoe Adams tel:5550100001', 'Text Zoe Adams sms:5550100001']);
  });

  it('a minor with no guardian, and an adult: the student', async () => {
    school.rows = [row('Mina Minor', { ...call(NO_SHOW), ...minor, email: null }), row('Ada Adult', call(NO_SHOW, { email: null }))];
    school.guardians['s-ada-adult'] = [guardian('Ann', '(555) 010-0002')];
    open();
    await findCard('Mina Minor');
    await press(step('Call', 'Mina Minor'));
    expect(links(await dialog('Call Mina Minor'))).toEqual(['Call Mina Minor tel:5550100001', 'Text Mina Minor sms:5550100001']);
    await user().keyboard('{Escape}');
    await press(step('Call', 'Ada Adult'));
    expect(links(await dialog('Call Ada Adult'))).toEqual(['Call Ada Adult tel:5550100001', 'Text Ada Adult sms:5550100001']);
  });

  it('nobody has a number: said, and it offers to open the student', async () => {
    school.rows = [row('Zoe Adams', { ...call(NO_SHOW), ...minor, phone: null, email: null })];
    open();
    await findCard('Zoe Adams');
    await press(step('Call', 'Zoe Adams'));
    const panel = await dialog('Call Zoe Adams');
    expect(await within(panel).findByText(/There is no phone number for Zoe Adams/)).toBeInTheDocument();
    expect(within(panel).queryAllByRole('link')).toHaveLength(0);
    await press(within(panel).getByRole('button', { name: 'Open student' }));
    theirPage('Zoe Adams');
  });

  it('guardians that did not load are not "no guardian"', async () => {
    school.rows = [row('Zoe Adams', { ...call(NO_SHOW), ...minor })];
    school.fail['GET /students/s-zoe-adams/guardians'] = 500;
    open();
    await findCard('Zoe Adams');
    await press(step('Call', 'Zoe Adams'));
    const panel = await dialog('Call Zoe Adams');
    expect(await within(panel).findByRole('alert')).toHaveTextContent('The guardians didn\'t load');
    school.fail = {};
    school.guardians['s-zoe-adams'] = [guardian('Ann', '(555) 010-0002')];
    await press(within(panel).getByRole('button', { name: 'Try again' }));
    expect(await within(panel).findByText('Ann Lee')).toBeInTheDocument();
  });

  it.each([
    ['a gap', call({ code: 'lesson_gap', date: '2026-12-03', days: 21 })],
    ['a no-show with its alert', call(NO_SHOW, alert)],
  ])('Mark as contacted, %s: one request, and the card moves to its new place', async (_what, from) => {
    school.rows = [row('Zoe Adams', from), row('Layla Cook', book())];
    school.after['POST /students/s-zoe-adams/contacted'] = () => {
      change('Zoe Adams', book({ attention: false, noShowAlert: null }));
      return { onList: false, back: { date: '2026-12-31', reason: 'lesson_gap' } };
    };
    open();
    await findCard('Zoe Adams');
    await press(step('Call', 'Zoe Adams'));
    const panel = await dialog('Call Zoe Adams');
    expect(within(panel).queryByRole('button', { name: /dismiss/i })).toBeNull();
    const mark = within(panel).getByRole('button', { name: 'Mark as contacted' });
    fireEvent.click(mark);
    fireEvent.click(mark);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes()).toEqual(['POST /students/s-zoe-adams/contacted']);
    expect(step('Book', 'Zoe Adams')).toBeInTheDocument();
    expect(card('Zoe Adams').outerHTML).not.toContain('status-warning');
    expect(screen.getByRole('alert')).toHaveTextContent('Zoe marked as contacted. If no lesson is booked, Zoe is back on the list on Dec 31.');
    await waitFor(() => expect(nameButton('Zoe Adams')).toHaveFocus());
  });

  it('an expired permit: the panel closes, the student stays, and the next time it says when they were contacted', async () => {
    school.rows = [row('Zoe Adams', call({ code: 'permit_expired', date: '2026-12-12' }))];
    school.after['POST /students/s-zoe-adams/contacted'] = () => {
      change('Zoe Adams', { contactedOn: TODAY });
      return { onList: true, back: null };
    };
    open();
    await findCard('Zoe Adams');
    await press(step('Call', 'Zoe Adams'));
    await press(within(await dialog('Call Zoe Adams')).getByRole('button', { name: 'Mark as contacted' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('alert')).toHaveTextContent('Zoe stays on the list until the permit date is updated.');
    await press(step('Call', 'Zoe Adams'));
    const panel = await dialog('Call Zoe Adams');
    expect(panel).toHaveTextContent('Permit expired Dec 12. Contacted today.');
    expect(within(panel).queryByRole('button', { name: 'Mark as contacted' })).toBeNull();
  });

  it('a save that failed is said, and nothing moves', async () => {
    school.rows = [row('Zoe Adams', call(NO_SHOW))];
    school.fail['POST /students/s-zoe-adams/contacted'] = 500;
    open();
    await findCard('Zoe Adams');
    await press(step('Call', 'Zoe Adams'));
    const panel = await dialog('Call Zoe Adams');
    await press(within(panel).getByRole('button', { name: 'Mark as contacted' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent("The server had a problem, so this didn't save. Try again.");
    expect(step('Call', 'Zoe Adams')).toBeInTheDocument();
  });
});

describe('Pay', () => {
  it('opens the payment form for that student', async () => {
    school.rows = [row('Eli Foster', pay(150, true))];
    open();
    await findCard('Eli Foster');
    await press(step('Pay', 'Eli Foster'));
    const form = await dialog('Take a payment from Eli Foster');
    expect(form).toHaveTextContent('Eli Foster');
    expect(form.querySelector('input.text-5xl')).toHaveFocus();
    await waitFor(() => expect(school.calls.map((c) => c.call)).toContain('GET /payments/student/s-eli-foster/quick-amounts'));
  });

  it('while the form still says "Payment recorded" the focus stays out of the page behind it, then goes to the student', async () => {
    school.rows = [row('Eli Foster', pay(150, true, { nextLesson: lessonOn(TODAY) }))];
    school.after['POST /payments'] = () => change('Eli Foster', { nextStep: null, attention: false, reason: null, group: 'track', balance: money({}) });
    open();
    await findCard('Eli Foster');
    await press(step('Pay', 'Eli Foster'));
    const form = await dialog('Take a payment from Eli Foster');
    fireEvent.change(form.querySelector('input.text-5xl')!, { target: { value: '150' } });
    await press(within(within(form).getByRole('group', { name: 'Payment method' })).getByRole('button', { name: /cash/i }));
    await press(form.querySelector<HTMLElement>('button[type="submit"]')!);
    expect(await within(form).findByText('Payment recorded')).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'On track' })).toBeInTheDocument();
    expect(screen.getByRole('main').querySelector('[data-student]')).not.toHaveFocus();
    await press(within(form).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(nameButton('Eli Foster')).toHaveFocus());
    expect(card('Eli Foster')).toHaveTextContent('Paid');
  });

  it('only a fee is due: the fee dialog, and after it the card moves without a reload', async () => {
    school.rows = [row('Fay Fee', fee(40, { nextLesson: lessonOn(TODAY) }))];
    school.after['POST /students/s-fay-fee/fee-flags/mark-paid'] = () =>
      change('Fay Fee', { nextStep: null, attention: false, reason: null, group: 'track', hasOutstandingFee: false, outstandingFeeAmount: '0', fits: {} });
    open();
    await findCard('Fay Fee');
    await press(step('Pay', 'Fay Fee'));
    expect(await screen.findByText(/^\$40 no-show, /)).toBeInTheDocument();
    await press(screen.getByLabelText('Cash'));
    await press(button('Mark paid'));
    expect(await screen.findByRole('region', { name: 'On track' })).toBeInTheDocument();
    expect(inSection('On track')).toEqual(['Fay Fee']);
    expect(screen.queryByRole('region', { name: 'Next step' })).toBeNull();
    await waitFor(() => expect(nameButton('Fay Fee')).toHaveFocus());
  });
});

describe('Book, Add and Finish', () => {
  it('Book opens the booking form for that student; once booked the card moves', async () => {
    school.rows = [row('Layla Cook', book())];
    open();
    await findCard('Layla Cook');
    await press(step('Book', 'Layla Cook'));
    expect(screen.getByText('Booking for Layla Cook')).toBeInTheDocument();
    change('Layla Cook', { nextStep: null, reason: null, group: 'track', nextLesson: lessonOn('2026-12-25') });
    await press(button('Book it'));
    expect(await screen.findByRole('region', { name: 'On track' })).toBeInTheDocument();
    expect(card('Layla Cook')).toHaveTextContent('Tomorrow, 8:00 AM');
    await waitFor(() => expect(nameButton('Layla Cook')).toHaveFocus());
  });

  it('Add without a program opens the Programs window', async () => {
    school.rows = [row('Bea Blank', add('no_program'))];
    school.answers['GET /students/s-bea-blank/enrollments'] = [];
    open();
    await findCard('Bea Blank');
    await press(step('Add', 'Bea Blank'));
    expect(await screen.findByRole('button', { name: 'Add behind the wheel' })).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Programs of Bea Blank' })).toBeInTheDocument();
  });

  it.each([
    ['no_birth_date', 'Edit permit and DMV', 'Birth date'],
    ['no_guardian', 'Edit contact and address', 'Relationship'],
  ])('Add for %s opens the panel "%s", where it is filled in', async (code, name, field) => {
    school.rows = [row('Bea Blank', add(code, { dateOfBirth: code === 'no_guardian' ? minor.dateOfBirth : null }))];
    open();
    await findCard('Bea Blank');
    await press(step('Add', 'Bea Blank'));
    expect(within(await dialog(name)).getByLabelText(field)).toBeInTheDocument();
    expect(screen.queryByTestId('record')).toBeNull();
  });

  it.each([
    ['the lessons', finish(minor), 'btw-1'],
    ['the class', finish({ ...classroom(4), reason: { code: 'class_done' } }), 'de-1'],
  ])('Finish asks first, and then completes %s', async (_what, over, enrollment) => {
    school.rows = [row('Owen Diaz', over)];
    school.after[`POST /enrollments/${enrollment}/complete`] = () => change('Owen Diaz', { lifecycleStatus: 'completed', group: null, nextStep: null });
    open();
    await findCard('Owen Diaz');
    await press(step('Finish', 'Owen Diaz'));
    const box = await dialog("Finish Owen Diaz's program?");
    expect(writes()).toEqual([]);
    await press(within(box).getByRole('button', { name: 'Cancel' }));
    expect(writes()).toEqual([]);
    await press(step('Finish', 'Owen Diaz'));
    await press(await finishButton('Owen Diaz'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Owen Diaz' })).toBeNull());
    expect(writes()).toEqual([`POST /enrollments/${enrollment}/complete`]);
    expect(document.body).not.toHaveFocus();
  });

  it('a refused Finish says why', async () => {
    school.rows = [row('Owen Diaz', finish(minor))];
    school.fail['POST /enrollments/btw-1/complete'] = 409;
    open();
    await findCard('Owen Diaz');
    await press(step('Finish', 'Owen Diaz'));
    const box = await dialog("Finish Owen Diaz's program?");
    await within(box).findByTestId('follows');
    await press(within(box).getByRole('button', { name: 'Finish program' }));
    expect(await within(box).findByRole('alert')).toHaveTextContent('Refused 409');
  });
});

describe('Finish next to Book, for an adult (feat/students-adult-finish)', () => {
  const nora = (over: object = {}) => row('Nora Hayes', book({ ...btw(2, 2, 'lessons'), ...over }));
  const both = () => nora({ ...online(12), ...btw(2, 2, 'lessons') });
  const steps = () => within(card('Nora Hayes')).getAllByRole('button').map((b) => b.textContent).filter((w) => /^(Finish|Book)$/.test(w ?? ''));
  const VIEWS = [['a laptop card', true, 'cards'], ['a phone card', false, 'cards'], ['the List', true, 'list']] as const;

  describe.each(VIEWS)('%s', (_what, wide, view) => {
    beforeEach(() => {
      setWidth(wide);
      localStorage.setItem('students_view', view);
    });

    it.each([
      ['owner', ['Finish', 'Book']],
      ['admin', ['Finish', 'Book']],
      ['staff', ['Finish', 'Book']],
      ['viewer', []],
    ] as const)('%s: %j', async (role, words) => {
      school.role = role;
      school.rows = [nora()];
      open();
      expect(await findCard('Nora Hayes')).toHaveTextContent('2 lessons done, none booked');
      expect(steps()).toEqual(words);
      expect(school.refused).toEqual([]);
    });

    it('Finish is green and Book the accent, each 44px', async () => {
      school.rows = [nora()];
      open();
      await findCard('Nora Hayes');
      expect(step('Finish', 'Nora Hayes').className).toContain('status-success');
      expect(step('Book', 'Nora Hayes').className).toMatch(/bg-accent-soft/);
      expect(step('Book', 'Nora Hayes').className).not.toContain('status-');
      for (const word of ['Finish', 'Book']) expect(step(word, 'Nora Hayes').className).toMatch(/min-h-\[44px\]/);
    });

    it.each([
      ['behind the wheel alone', nora, null],
      ['also in driver education', both, 'driver education is still open'],
    ])('%s: Finish asks first; Cancel sends nothing; Confirm sends one request, for behind the wheel', async (_who, who, program) => {
      school.rows = [who()];
      school.after['POST /enrollments/btw-1/complete'] = () => change('Nora Hayes', { lifecycleStatus: 'completed', group: null, nextStep: null });
      open();
      await findCard('Nora Hayes');
      await press(step('Finish', 'Nora Hayes'));
      const box = await dialog("Finish Nora Hayes's program?");
      expect(await within(box).findByText('Behind the wheel')).toBeInTheDocument();
      if (program) expect(box).toHaveTextContent(program);
      else expect(box).not.toHaveTextContent('still open');
      expect(screen.queryByTestId('record')).toBeNull();
      await press(within(box).getByRole('button', { name: 'Cancel' }));
      expect(writes()).toEqual([]);
      await waitFor(() => expect(step('Finish', 'Nora Hayes')).toHaveFocus());

      await press(step('Finish', 'Nora Hayes'));
      const confirm = await finishButton('Nora Hayes');
      act(() => {
        fireEvent.click(confirm);
        fireEvent.click(confirm);
      });
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Nora Hayes' })).toBeNull());
      expect(writes()).toEqual(['POST /enrollments/btw-1/complete']);
      expect(document.body).not.toHaveFocus();
    });

    it('Book still opens the booking form, and only that; anywhere else opens the student', async () => {
      school.rows = [nora()];
      open();
      await findCard('Nora Hayes');
      await press(step('Book', 'Nora Hayes'));
      expect(screen.getByText('Booking for Nora Hayes')).toBeInTheDocument();
      expect(screen.queryByTestId('record')).toBeNull();
      await press(button('Cancel booking'));
      await waitFor(() => expect(step('Book', 'Nora Hayes')).toHaveFocus());
      await press(nameButton('Nora Hayes'));
      theirPage('Nora Hayes');
      expect(writes()).toEqual([]);
    });
  });

  it('Mark complete stays in the menu, and they are still counted under To book', async () => {
    school.rows = [nora()];
    open();
    await findCard('Nora Hayes');
    expect(chip('To book 1')).toBeInTheDocument();
    expect(await menu('Nora Hayes')).toContain('Mark complete');
  });

  it('Finish and Book are two buttons: once Finish is gone, the focus is not on Book', async () => {
    school.rows = [nora()];
    school.after['POST /enrollments/btw-1/complete'] = () => change('Nora Hayes', { ...classroom(4), activeEnrollment: { ...btw(2, 2).activeEnrollment, completed: true } });
    open();
    await findCard('Nora Hayes');
    await press(step('Finish', 'Nora Hayes'));
    await press(await finishButton('Nora Hayes'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(nameButton('Nora Hayes')).toHaveFocus());
  });
});

describe('a double click sends one request (fix/complete-once)', () => {
  // Both clicks before the page redraws, as a fast double click does.
  const twice = (name: string) =>
    act(async () => {
      const it = button(name);
      it.click();
      it.click();
    });

  it.each([
    ['Finish program', finish(minor), 'Finish', "Finish Zoe Adams's program?", 'POST /enrollments/btw-1/complete'],
    ['Mark as contacted', call(NO_SHOW, alert), 'Call', 'Call Zoe Adams', 'POST /students/s-zoe-adams/contacted'],
    // Where Call isn't the next step it is in the "…" menu.
    ['Dismiss no-show follow-up', book(alert), 'No-show follow-up', 'Contact Zoe Adams', 'POST /dashboard/alerts/n-1/dismiss'],
  ])('%s: also after a request that failed, when it works again', async (name, over, word, title, request) => {
    school.rows = [row('Zoe Adams', over)];
    const answer = hold();
    school.holdWhen = (called) => (called === request ? answer.until : undefined);
    school.fail[request] = 500;
    open();
    await findCard('Zoe Adams');
    if (word === 'No-show follow-up') {
      await press(button('More actions for Zoe Adams'));
      await press(menuButton(word));
    } else await press(step(word, 'Zoe Adams'));
    const panel = await dialog(title);
    await waitFor(() => expect(button(name)).toBeEnabled());

    await twice(name);
    await waitFor(() => expect(button(name)).toBeDisabled());
    expect(writes()).toEqual([request]);
    await answer.release();
    expect(await within(panel).findByRole('alert')).toHaveTextContent(/Refused 500|didn't save/);

    school.fail = {};
    await waitFor(() => expect(button(name)).toBeEnabled());
    await twice(name);
    // What failed is no longer said; "marked as contacted" may be.
    await waitFor(() => expect(screen.queryByText(/Refused 500|didn't save/)).toBeNull());
    expect(writes()).toEqual([request, request]);
  });
});

describe('every action the two old views had is still there', () => {
  const everything = () => row('Ada Adult', { ...fee(40), ...btw(2, 2, 'lessons'), canDelete: true });

  it.each(['Cards', 'List'])('%s: owner and admin', async (view) => {
    for (const role of ['owner', 'admin'] as const) {
      installSchool();
      school.role = role;
      localStorage.setItem('students_view', view.toLowerCase());
      school.rows = [everything()];
      open();
      expect(await menu('Ada Adult')).toEqual(['Mark complete', 'Waive', 'Mark paid', 'Call', 'Text', 'Email', 'Book a lesson', 'Edit contact info', 'Full record', 'Drop student', 'Delete']);
      cleanup();
    }
  });

  it.each(['Cards', 'List'])('%s: staff get only what the server lets them do', async (view) => {
    school.role = 'staff';
    localStorage.setItem('students_view', view.toLowerCase());
    school.rows = [everything(), row('Owen Diaz', finish(minor))];
    open();
    expect(await menu('Ada Adult')).toEqual(['Mark complete', 'Mark paid', 'Call', 'Text', 'Email', 'Book a lesson', 'Edit contact info', 'Full record']);
    expect(card('Owen Diaz')).toHaveTextContent('Ready to finish');
    expect(within(card('Owen Diaz')).getByRole('button', { name: /finish/i })).toBeInTheDocument();
  });

  it.each([
    ['an adult with a lesson done and none scheduled', { ...btw(2, 2, 'lessons') }, true],
    ['an adult with no lesson done', { ...btw(0, 0, 'lessons') }, false],
    ['an adult with a past lesson nobody marked', { ...btw(1, 2, 'lessons'), scheduledLessons: 1 }, false],
    ['a minor below the hours', { ...btw(2, 3) }, false],
    ['online driver education', { ...online(12) }, true],
    ['classroom, 2 of 4 days', { ...classroom(2) }, false],
    ['no program', { activeEnrollment: null, progress: undefined }, false],
  ])('Mark complete in the menu: %s', async (_who, over, there) => {
    school.rows = [row('Ada Adult', over)];
    open();
    const items = await menu('Ada Adult');
    expect(items.includes('Mark complete')).toBe(there);
  });

  it('a student in both programs can be marked complete in each', async () => {
    school.rows = [row('Bo Both', { ...online(12), ...btw(2, 2, 'lessons') })];
    open();
    expect(await menu('Bo Both')).toEqual(expect.arrayContaining(['Mark complete, behind the wheel', 'Mark complete, driver education']));
    await press(menuButton('Mark complete, driver education'));
    await press(await finishButton('Bo Both'));
    await waitFor(() => expect(writes()).toEqual(['POST /enrollments/de-1/complete']));
  });

  it('each one opens what it opened before', async () => {
    school.rows = [everything()];
    open();
    await choose('Ada Adult', 'Full record');
    expect(screen.getByTestId('record')).toHaveAttribute('data-tab', 'details');
    await press(button('Close record'));
    await waitFor(() => expect(button('More actions for Ada Adult')).toHaveFocus());
    await choose('Ada Adult', 'Book a lesson');
    expect(screen.getByText('Booking for Ada Adult')).toBeInTheDocument();
    await press(button('Cancel booking'));
    await choose('Ada Adult', 'Waive');
    expect(screen.getByTestId('record')).toHaveAttribute('data-tab', 'progress');
    await press(button('Close record'));
    await choose('Ada Adult', 'Mark paid');
    expect(await screen.findByRole('heading', { name: 'Mark fees paid' })).toBeInTheDocument();
    await press(button('Not yet'));
    expect(writes()).toEqual([]);
  });

  it('no Drop student where the server says it does not apply', async () => {
    school.rows = [row('Ada Adult', { closeOutAvailable: false })];
    open();
    expect(await menu('Ada Adult')).toEqual(['Call', 'Text', 'Email', 'Book a lesson', 'Edit contact info', 'Full record']);
  });

  it('the More button and the step are each at least 44px', async () => {
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    expect(button('More actions for Zoe Adams').className).toMatch(/\bh-11\b.*\bw-11\b/);
    expect(button('More actions for Zoe Adams').className).not.toMatch(/sm:h-10/);
    expect(step('Call', 'Zoe Adams').className).toMatch(/min-h-\[44px\]/);
    expect(step('Call', 'Zoe Adams').className).not.toMatch(/min-h-\[36px\]/);
  });

  it('on a phone too: the More button is 44px wide on the cards and on the On track rows', async () => {
    setWidth(false);
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    for (const name of ['Zoe Adams', 'Chloe Park']) {
      expect(button(`More actions for ${name}`).className).toMatch(/\bh-11 w-11\b/);
      expect(button(`More actions for ${name}`).className).not.toMatch(/\bw-7\b/);
    }
  });
});

describe('links from Home and other pages', () => {
  beforeEach(() => {
    school.rows = [
      ...everyKind(),
      row('Tina Turning', { only: ['turning_18'], nextLesson: lessonOn(TODAY) }),
      row('Gus Guard', { ...add('no_guardian'), only: ['needs_guardian'] }),
      row('Dora Dropped', { lifecycleStatus: 'dropped', group: null, only: ['no_show'], ...alert }),
    ];
    school.rows[0].only = ['no_show'];
  });

  it('needs_attention: everyone to follow up', async () => {
    open({ filter: 'needs_attention' });
    await screen.findByRole('region', { name: 'Follow up' });
    expect(inSection('Follow up')).toEqual(['Zoe Adams']);
    expect(asked()).toHaveLength(1);
    expect(lastAsked()).toMatchObject({ step: 'call' });
  });

  it.each([
    ['no_show_followup', 'No-show follow-up', 'no_show', ['Zoe Adams', 'Dora Dropped']],
    ['turning_18', 'Turning 18', 'turning_18', ['Tina Turning']],
    ['needs_guardian', 'Needs a guardian', 'needs_guardian', ['Gus Guard']],
  ])('%s: exactly those students, and a way out', async (filter, heading, only, who) => {
    open({ filter });
    await screen.findByRole('region', { name: heading });
    expect(inSection(heading)).toEqual(who);
    expect(lastAsked()).toMatchObject({ only });
    expect(lastAsked()).not.toHaveProperty('status');
    await press(button(`Remove filter: ${heading}`));
    expect(await screen.findByRole('region', { name: 'Next step' })).toBeInTheDocument();
  });

  it('a link wins over the filters left from before, and over the Guardians tab', async () => {
    open();
    await findCard('Zoe Adams');
    await press(chip('To pay 3'));
    await press(button('Guardians'));
    cleanup();
    open({ filter: 'turning_18' });
    expect(await screen.findByRole('region', { name: 'Turning 18' })).toBeInTheDocument();
    expect(lastAsked()).not.toHaveProperty('step');
  });

  it('openStudentId opens that student, on whatever page of the list they are', async () => {
    school.rows = [...Array.from({ length: 80 }, (_, i) => row(`Tess Track${i}`)), row('Late Larry')];
    open({ openStudentId: 's-late-larry' });
    expect(await screen.findByTestId('student-page')).toHaveTextContent('Page of Late Larry');
    // Nothing of the list was asked for on the way.
    expect(asked()).toEqual([]);
  });
});

describe('loading, empty and failed', () => {
  it('nobody yet: says so and offers to add one', async () => {
    open();
    expect(await screen.findByText('No students yet')).toBeInTheDocument();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('nobody in a filter: says so and offers all of them', async () => {
    school.rows = [row('Chloe Park', { nextLesson: lessonOn(TODAY) })];
    open();
    await findCard('Chloe Park');
    await press(chip('To pay 0'));
    expect(await screen.findByText('Nobody to pay')).toBeInTheDocument();
    await press(button('Show all active students'));
    expect(await findCard('Chloe Park')).toBeInTheDocument();
  });

  it('a failed load says so with Try again, and never "No students"', async () => {
    school.rows = everyKind();
    school.fail['GET /students/overview'] = 500;
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent("The students didn't load");
    expect(screen.queryByText(/no students/i)).toBeNull();
    school.fail = {};
    await press(button('Try again'));
    expect(await findCard('Zoe Adams')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a failed search says so too', async () => {
    school.fail['GET /search/people'] = 500;
    open();
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search students and guardians' }), { target: { value: 'zoe' } });
    expect(await screen.findByRole('alert')).toHaveTextContent("The search didn't load");
    expect(screen.queryByText(/no matches/i)).toBeNull();
  });

  it('while it loads there is no "No students", and an older answer never replaces a newer one', async () => {
    school.rows = everyKind();
    const slow = hold();
    school.holdWhen = (_call, query) => (query.step === 'pay' ? slow.until : undefined);
    open();
    await findCard('Zoe Adams');
    await press(chip('To pay 3'));
    expect(screen.queryByRole('button', { name: 'Zoe Adams' })).toBeNull();
    expect(screen.queryByText(/no students|nobody/i)).toBeNull();
    // The counts stay to choose from while the list is on its way.
    await press(chip('To book 2'));
    await screen.findByRole('region', { name: 'To book' });
    await slow.release();
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(inSection('To book')).toEqual(['Zoe Adams', 'Layla Cook']);
    expect(screen.queryByRole('region', { name: 'To pay' })).toBeNull();
  });
});

describe('who sees what', () => {
  it.each(['owner', 'admin', 'staff'] as const)('%s sees the money', async (role) => {
    school.role = role;
    school.rows = everyKind();
    open();
    expect(await findCard('Eli Foster')).toHaveTextContent('Owes $150');
    await choose('Eli Foster', 'Full record');
    expect(screen.getByTestId('record')).toHaveAttribute('data-money', 'true');
    expect(screen.getByTestId('record')).toHaveAttribute('data-close-out', String(role !== 'staff'));
  });

  it('a viewer reads the same page: no money, nothing that writes, and no call the server refuses', async () => {
    school.role = 'viewer';
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    expect(screen.getByRole('main').textContent).not.toMatch(/\$|Paid|To pay|Fee due/);
    expect(screen.queryByRole('button', { name: 'Add a student' })).toBeNull();
    for (const b of screen.getAllByRole('button')) expect(b.getAttribute('aria-label') ?? '').not.toMatch(/^(Pay|Book|Add|Finish) /);
    // No amber without the words for it.
    expect(card('Eli Foster').outerHTML).not.toContain('status-warning');
    await press(step('Call', 'Zoe Adams'));
    const panel = await dialog('Call Zoe Adams');
    expect(within(panel).getByRole('link', { name: 'Call Zoe Adams' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /contacted|dismiss/i })).toBeNull();
    await user().keyboard('{Escape}');
    expect(await menu('Layla Cook')).toEqual(['Call', 'Text', 'Email']);
    expect(school.refused).toEqual([]);
    expect(writes()).toEqual([]);
  });
});

describe('List', () => {
  beforeEach(() => localStorage.setItem('students_view', 'list'));

  it('today\'s table from the new endpoint: the program written out, times formatted, the same step', async () => {
    school.rows = [...everyKind(), row('Dina Class', { ...classroom(2) }), row('Bo Both', { ...classroom(2), ...btw(1, 3), nextLesson: lessonOn(TODAY) })];
    open();
    await screen.findAllByRole('table');
    const table = within(section('Other active students')).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Student', 'Contact', 'Program', 'Status', 'Progress', 'Next step', 'History']);
    expect(card('Chloe Park')).toHaveTextContent('Today, 2:45 PM');
    expect(card('Chloe Park')).toHaveTextContent('Behind the wheel');
    expect(card('Dina Class')).toHaveTextContent('Driver education');
    expect(card('Bo Both')).toHaveTextContent('Behind the wheel and driver education');
    expect(table.textContent).not.toMatch(/BTW|\d:\d\d:\d\d/);
    expect(card('Quinn Quiet')).toHaveTextContent('No lesson for 75 days');
  });

  it('who needs attention: no amber row, only the words that say why and the button', async () => {
    school.rows = everyKind();
    open();
    await findCard('Zoe Adams');
    expect(card('Zoe Adams').className).toBe(card('Chloe Park').className);
    for (const name of ['Zoe Adams', 'Eli Foster', 'Chloe Park']) expect(card(name).className).not.toContain('status-');
    const said = (name: string, what: string) => within(card(name)).getByTestId(what).className;
    expect(said('Zoe Adams', 'line')).toMatch(/font-semibold.*status-warning-text/);
    expect(said('Zoe Adams', 'money')).not.toContain('status-warning');
    expect(said('Eli Foster', 'money')).toMatch(/font-semibold.*status-warning-text/);
    expect(said('Eli Foster', 'line')).not.toContain('status-warning');
    expect(step('Call', 'Zoe Adams').className).toContain('status-warning');
    expect(step('Pay', 'Eli Foster').className).toContain('status-warning');
  });

  it('Progress: a count in words on the lessons track, the bar and its percent for the rest', async () => {
    school.rows = [row('Nora Hayes', book(btw(2, 3, 'lessons'))), row('Nell New', book(btw(0, 0, 'lessons'))), row('Mia Minor', { ...minor, ...btw(1, 3) })];
    open();
    const progress = async (name: string) => (await findCard(name)).querySelectorAll('td')[4].textContent;
    expect(await progress('Nora Hayes')).toBe('2 lessons done');
    expect(await progress('Nell New')).toBe('No lessons yet');
    expect(await progress('Mia Minor')).toBe('2 of 6 hours33%1 lesson done, 2\u00a0to\u00a0go');
  });

  it('the name opens the student, and so does the row; the filters are the same', async () => {
    school.rows = everyKind();
    open();
    await press((await findCard('Zoe Adams')).querySelector<HTMLElement>('td')!.nextElementSibling as HTMLElement);
    theirPage('Zoe Adams');
    cleanup();
    open();
    await findCard('Eli Foster');
    await press(nameButton('Eli Foster'));
    theirPage('Eli Foster');
    cleanup();
    open();
    await findCard('Eli Foster');
    await press(chip('To book 2'));
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3));
  });

  it('a minor without contact details shows the guardian\'s, and who changed a student last is there', async () => {
    school.rows = [row('Mina Minor', { ...minor, email: null, phone: null, primaryGuardian: { id: 'g', firstName: 'Ann', lastName: 'Lee', email: 'ann@example.com', phone: '(555) 010-0002' }, createdByName: 'Olive Owner' })];
    open();
    const it = await findCard('Mina Minor');
    expect(it).toHaveTextContent('ann@example.com (Guardian)');
    expect(it).toHaveTextContent(/Created by Olive Owner/);
  });
});

describe('a browser in another time zone', () => {
  // The same instant as the school's Dec 24, 9:15 AM, or just after midnight there.
  it.each(['2026-12-23T12:00:00Z', '2026-12-26T12:00:00Z'])('today is the school\'s day, whatever this browser\'s clock says (%s)', async (browser) => {
    vi.useFakeTimers({ now: new Date(browser), toFake: ['Date'] });
    school.rows = everyKind();
    open();
    expect(await findCard('Zoe Adams')).toHaveTextContent('No-show today');
    expect(card('Eli Foster')).toHaveTextContent('Today, 8:00 AM');
    expect(card('Upton Owes')).toHaveTextContent('Tomorrow, 8:00 AM');
    expect(card('Priya Anand')).toHaveTextContent('Sat, 9:00 AM');
  });
});
