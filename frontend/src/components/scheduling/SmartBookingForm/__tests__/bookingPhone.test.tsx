import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesPanel } from '@/components/students/edit/NotesPanel';
import { at, daySearches, INSTRUCTORS, mia, openForm, pick, press, searches, setOpen, settle, SLOTS, status, times, type } from '@/test/booking';
import { asked, book, btw, hours, installSchool, lesson, minor, money, pay, removeSchool, row, school, sent, setWidth } from '@/test/studentsPage';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

// docs/ARCHITECTURE.md §129. It is Thursday, December 24, 9:15 at the school.
const PHONE = 375;
const LAPTOP = 1366;
const form = () => screen.getByRole('dialog', { name: /a lesson/ });
const bar = () => screen.getByTestId('booking-bar');
const buttons = (inside: HTMLElement) => within(inside).getAllByRole('button').map((b) => b.textContent);
const picked = () => times().filter((t) => /picked/.test(t!));
const badge = (day: RegExp) => screen.getByRole('button', { name: day }).getAttribute('aria-label');
const day = (name: RegExp) => press(name);
const MON = at('2026-12-28', '10:00');
const TUE = at('2026-12-29', '10:00');
const WED = at('2026-12-30', '10:00');
const THU = at('2026-12-31', '10:00');
const LATER = at('2027-01-20', '09:00');

/** The phone's own keyboard, as iOS does it: only the visible part gets smaller, and it moves. */
const SCREEN = 664;
const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: SCREEN, scale: 1 });
const keyboard = (height: number, moved = 0) =>
  act(async () => {
    Object.assign(viewport, { height: SCREEN - height, offsetTop: moved });
    viewport.dispatchEvent(new Event('resize'));
    viewport.dispatchEvent(new Event('scroll'));
  });

beforeEach(() => {
  installSchool();
  school.instructors = INSTRUCTORS;
  setOpen([MON, TUE, WED, THU]);
  setWidth(PHONE);
  Object.assign(viewport, { offsetTop: 0, height: SCREEN, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
  Object.defineProperty(document.documentElement, 'clientHeight', { value: SCREEN, configurable: true });
  window.scrollTo = vi.fn() as never;
});
afterEach(() => {
  cleanup();
  removeSchool();
  Reflect.deleteProperty(window, 'visualViewport');
  Reflect.deleteProperty(document.documentElement, 'clientHeight');
});

describe('the keyboard is open: the background covers the whole screen, the content stays clear of it', () => {
  /** Nothing that has a background is made smaller; the room is taken inside it. */
  const covers = (el: HTMLElement) => {
    for (const side of ['top', 'bottom', 'height'] as const) expect(el.style[side], side).toBe('');
  };
  const room = (el: HTMLElement) => [el.style.getPropertyValue('--free-top'), el.style.getPropertyValue('--free-bottom')];

  it('the form', async () => {
    await openForm();
    const outer = form().querySelector<HTMLElement>('[data-modal]')!;
    expect(room(outer)).toEqual(['', '']);
    await keyboard(300, 90);
    covers(outer);
    expect(room(outer)).toEqual(['90px', '210px']);
    Object.defineProperty(window, 'scrollY', { value: 15, configurable: true });
    await keyboard(0);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    expect(room(outer)).toEqual(['', '']);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('"Lesson details" and "Change" over it', async () => {
    await openForm({ preselectedStudent: mia() });
    await press('Change the lesson details');
    await keyboard(300, 90);
    let sheet = screen.getByTestId('details-backdrop').parentElement!;
    covers(sheet);
    expect(room(sheet)).toEqual(['90px', '210px']);
    await keyboard(0);
    await press('Show times');
    await pick(/^10:00 AM/);
    await press('Continue');
    await settle();
    await press(/^Change lesson 1/);
    await keyboard(300);
    sheet = screen.getByTestId('change-backdrop').parentElement!;
    covers(sheet);
    expect(room(sheet)).toEqual(['0px', '300px']);
  });

  it('the panel a student is edited in', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NotesPanel student={mia()} today="2026-12-24" held={{ current: false }} back={{ current: vi.fn() }} fallbackRef={{ current: null }} onClose={vi.fn()} onSaved={vi.fn()} />
      </QueryClientProvider>
    );
    await keyboard(300, 90);
    const space = screen.getByRole('dialog', { name: 'Edit notes' }).parentElement!;
    expect(space).toHaveClass('window-room');
    expect(room(space)).toEqual(['90px', '210px']);
  });

  it('the page behind stands still while the form is open, and scrolls again after it', async () => {
    const main = document.createElement('main');
    main.style.overflowY = 'auto';
    document.body.append(main);
    await openForm({ preselectedStudent: mia() });
    expect(main.style.overflowY).toBe('hidden');
    await press('Close');
    await settle();
    expect(main.style.overflowY).toBe('auto');
    main.remove();
  });
});

const box = () => screen.getByRole('searchbox', { name: 'Find a student' });
const search = async (text: string) => { await type(box(), text); await settle(450); await settle(); };

describe('who the lesson is for', () => {
  it.each([[PHONE], [768]])('%ipx: the keyboard stays shut, the heading has the focus', async (width) => {
    setWidth(width);
    await openForm();
    expect(screen.getByRole('heading', { name: 'Book a lesson' })).toHaveFocus();
  });
  it.each([[1024], [LAPTOP]])('%ipx: the search has it', async (width) => {
    setWidth(width);
    await openForm();
    expect(box()).toHaveFocus();
  });
  it('back from the times: not into the field either', async () => {
    school.rows = [mia(book()) as never];
    await openForm();
    await press(/^Mia Minor/);
    await settle();
    await press('Back');
    await settle();
    expect(screen.getByRole('heading', { name: 'Book a lesson' })).toHaveFocus();
  });

  it('nothing in the field asks a phone or a browser for its owner\'s own data', async () => {
    await openForm();
    expect(box()).toHaveAttribute('type', 'search');
    expect(box()).toHaveAttribute('autocomplete', 'off');
    const said = ['placeholder', 'aria-label', 'name', 'id'].map((a) => box().getAttribute(a) ?? '').join(' ');
    expect(said).not.toMatch(/mail|phone|name|address/i);
    expect(box()).toHaveAttribute('placeholder', 'Find a student');
  });

  const ready = () => screen.getByRole('list', { name: 'Ready to book' });
  const rows = () => within(ready()).getAllByRole('button').map((b) => [...b.querySelectorAll('span span')].map((s) => s.textContent).join(': '));

  it('who is ready to book, by the server\'s own rule, in one request', async () => {
    school.rows = [
      row('Mia Minor', { ...minor, ...book(btw(0, 3)), balance: money({ hasMoneyHistory: false }) }),
      row('Leo Grant', { ...minor, ...book(btw(0, 3)), balance: money({}) }),
      row('Olga Sanders', { ...minor, ...book(btw(2, 3)), balance: money({ hasMoneyHistory: false }) }),
      row('Ivy Delgado', { ...book(btw(0, 0, 'lessons')), balance: money({ hasMoneyHistory: false }) }),
      row('Owen Owes', { ...minor, ...pay(150, true, { ...btw(1, 3), fits: { pay: true, book: true } }) }),
      row('Nora Track'),
    ];
    await openForm();
    expect(asked()).toEqual([expect.objectContaining({ step: 'book', limit: '20', page: '1' })]);
    expect(screen.getByRole('heading', { name: 'Ready to book, 5' })).toBeInTheDocument();
    expect(rows()).toEqual(['Mia Minor: 3 lessons left', 'Leo Grant: 3 lessons left, paid', 'Olga Sanders: 1 lesson left', 'Ivy Delgado: Adult, no lesson booked', 'Owen Owes: 2 lessons left, owes $150']);
    expect(form()).not.toHaveTextContent('Search for anybody else');
  });

  it('more than 20: the first 20, all of them counted, and the way to anybody else', async () => {
    school.rows = Array.from({ length: 31 }, (_, i) => row(`Kim No${i}`, { ...minor, ...book(btw(0, 3)) }));
    await openForm();
    expect(screen.getByRole('heading', { name: 'Ready to book, 31' })).toBeInTheDocument();
    expect(rows()).toHaveLength(20);
    await press('Search for anybody else');
    expect(box()).toHaveFocus();
    expect(asked()).toHaveLength(1);
  });

  it('nobody', async () => {
    await openForm();
    expect(form()).toHaveTextContent('Nobody is waiting for a lesson. Search for a student.');
    expect(status()).toContain('Nobody is waiting for a lesson');
  });

  it('the list fails: said, tried again, and the search works all the same', async () => {
    school.rows = [mia(book(btw(0, 3))) as never];
    school.fail['GET /students/overview'] = 500;
    school.people = [{ type: 'student', id: 's-mia-minor', name: 'Mia Minor', phone: '(555) 010-0001', email: 'mia@example.com', archivedAt: null }];
    await openForm();
    expect(screen.getByRole('alert')).toHaveTextContent("The students who are ready to book didn't load.");
    await search('mia');
    expect(screen.getByRole('button', { name: /^Mia Minor/ })).toHaveTextContent('Mia Minor(555) 010-0001');
    await search('');
    school.fail = {};
    await press('Try again');
    await settle();
    expect(rows()).toEqual(['Mia Minor: 3 lessons left, paid']);
  });

  it('while it loads the place of the list is there already', async () => {
    let arrive!: () => void;
    const until = new Promise<void>((r) => (arrive = r));
    school.holdWhen = (call) => (call === 'GET /students/overview' ? until : undefined);
    await openForm();
    expect(screen.getByRole('heading', { name: 'Ready to book' })).toBeInTheDocument();
    expect(screen.getByTestId('ready-loading')).toBeInTheDocument();
    await act(async () => arrive());
    await settle();
    expect(screen.queryByTestId('ready-loading')).toBeNull();
  });

  it('typing: the title gives up its place, nothing is typed twice, and no email address is shown', async () => {
    school.people = [{ type: 'student', id: 's-1', name: 'Mia Minor', phone: '(555) 010-0001', email: 'mia@example.com', archivedAt: null }, { type: 'student', id: 's-2', name: 'Mia Other', phone: null, email: 'o@example.com', archivedAt: null }];
    await openForm();
    const input = box();
    input.focus();
    await search('mia');
    expect(box()).toBe(input);
    expect(input).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Book a lesson' }).closest('.sr-only')).not.toBeNull();
    expect(screen.queryByRole('heading', { name: /Ready to book/ })).toBeNull();
    expect(within(screen.getByRole('list', { name: 'Students' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mia Minor(555) 010-0001', 'Mia OtherNo phone number']);
    await search('');
    expect(screen.getByRole('heading', { name: 'Book a lesson' }).closest('.sr-only')).toBeNull();
  });

  it('a laptop keeps the title while somebody types', async () => {
    setWidth(LAPTOP);
    await openForm();
    await search('mia');
    expect(screen.getByRole('heading', { name: 'Book a lesson' }).closest('.sr-only')).toBeNull();
  });
});

describe('up to three lessons', () => {
  const three = async () => {
    await pick(/^10:00 AM/);
    await day(/December 29/);
    await pick(/^10:00 AM/);
    await day(/December 30/);
    await pick(/^10:00 AM/);
  };

  it('from the first one on: its number on the time and on the day, and what can be done next', async () => {
    await openForm({ preselectedStudent: mia(btw(0, 3)) });
    expect(form()).toHaveTextContent('3 lessons left. Pick one time or more.');
    await pick(/^10:00 AM/);
    expect(picked()).toEqual(['10:00 AM, picked, lesson 1, Dana Kim']);
    expect(badge(/December 28/)).toBe('Monday, December 28, 1 open time, lesson 1 picked');
    expect(form()).toHaveTextContent('Lesson 1 of 3 picked');
    expect(form()).toHaveTextContent('Tap another day for lesson 2.');
    expect(bar()).toHaveTextContent('Mon, Dec 28, 10:00 AMwith Dana');
    expect(buttons(bar())).toEqual(['Add lesson 2', 'Continue']);
    await day(/December 30/);
    expect(form()).not.toHaveTextContent('Tap another day');
    await pick(/^10:00 AM/);
    expect(form()).toHaveTextContent('2 of 3 lessons picked');
    expect(bar()).toHaveTextContent('2 lessons pickedMon and Wed');
    expect(buttons(bar())).toEqual(['Add lesson 3', 'Continue']);
    await day(/December 29/);
    await pick(/^10:00 AM/);
    expect(form()).toHaveTextContent('3 of 3 lessons picked');
    expect(buttons(bar())).toEqual(['Continue']);
    expect(form()).not.toHaveTextContent('Tap another day');
    expect(screen.queryByTestId('booking-extra')).toBeNull();
  });

  it.each([['an adult', { ...btw(1, 3, 'lessons'), dateOfBirth: '1990-01-01' }], ['one left', btw(2, 3)], ['six left', btw(0, 6)]])('%s: a fourth is one too many', async (_, over) => {
    await openForm({ preselectedStudent: mia(over) });
    await three();
    expect(picked()).toHaveLength(1);
    await day(/December 31/);
    await pick(/^10:00 AM/);
    expect(picked()).toEqual([]);
    expect(form()).toHaveTextContent('Three lessons at once. Book these first, then tap Book another.');
    expect(status()).toContain('Three lessons at once.');
    expect(buttons(bar())).toEqual(['Continue']);
    expect(bar()).toHaveTextContent('3 lessons picked');
  });

  it('a laptop: the same three, the same words but one', async () => {
    setWidth(LAPTOP);
    await openForm({ preselectedStudent: mia(btw(0, 3)) });
    await pick(/December 28, 10:00/);
    expect(picked()).toEqual(['Monday, December 28, 10:00 AM, picked, lesson 1, Dana Kim']);
    expect(form()).toHaveTextContent('Pick another time for lesson 2.');
    await pick(/December 29, 10:00/);
    await pick(/December 30, 10:00/);
    expect(form()).not.toHaveTextContent('Pick another time for');
    await pick(/December 31, 10:00/);
    expect(picked()).toHaveLength(3);
    expect(form()).toHaveTextContent('Three lessons at once. Book these first, then tap Book another.');
    expect(screen.queryByRole('button', { name: /^Add lesson/ })).toBeNull();
  });

  describe('more than what is left is only said', () => {
    const extra = () => screen.getByTestId('booking-extra').textContent;
    it.each([[PHONE], [LAPTOP]])('%ipx: one left', async (width) => {
      setWidth(width);
      school.rows = [mia(btw(2, 3)) as never];
      await openForm({ preselectedStudent: mia(btw(2, 3)) });
      await pick(width === PHONE ? /^10:00 AM/ : /December 28, 10:00/);
      expect(screen.queryByTestId('booking-extra')).toBeNull();
      if (width === PHONE) await day(/December 29/);
      await pick(width === PHONE ? /^10:00 AM/ : /December 29, 10:00/);
      expect(extra()).toBe('Mia has 1 lesson left. Lesson 2 is an extra one.');
      expect(status()).toContain('Lesson 2 is an extra one.');
      if (width === PHONE) {
        expect(form()).toHaveTextContent('2 lessons picked');
        await day(/December 30/);
      }
      await pick(width === PHONE ? /^10:00 AM/ : /December 30, 10:00/);
      expect(extra()).toBe('Mia has 1 lesson left. Lessons 2 and 3 are extra ones.');
    });
    it('all hours are done', async () => {
      school.rows = [mia(btw(3, 3)) as never];
      await openForm({ preselectedStudent: mia(btw(3, 3)) });
      await pick(/^10:00 AM/);
      expect(extra()).toBe('All hours are done. This is an extra lesson.');
      await day(/December 29/);
      await pick(/^10:00 AM/);
      expect(extra()).toBe('All hours are done. These are extra lessons.');
      await press('Continue');
      await settle();
      expect(screen.getByRole('button', { name: 'Book without payment' })).toBeEnabled();
    });
    it('no such number from the server: nothing', async () => {
      await openForm({ preselectedStudent: mia({ ...btw(1, 3, 'lessons'), dateOfBirth: '1990-01-01' }) });
      await three();
      expect(screen.queryByTestId('booking-extra')).toBeNull();
    });
  });

  describe('"Add lesson"', () => {
    it('the next day after the last pick that is open, and its heading; it picks nothing', async () => {
      await openForm({ preselectedStudent: mia(btw(0, 3)) });
      await day(/December 29/);
      await pick(/^10:00 AM/);
      await day(/December 28/);
      await press('Add lesson 2');
      await settle();
      expect(screen.getByRole('heading', { name: 'Wednesday, Dec 30' })).toHaveFocus();
      expect(bar()).toHaveTextContent('Tue, Dec 29');
      expect(picked()).toEqual([]);
    });
    it('in a later week that is known already: without another search', async () => {
      setOpen([MON, at('2027-01-06', '09:00')]);
      await openForm({ preselectedStudent: mia() });
      await pick(/^10:00 AM/);
      await press('Add lesson 2');
      await settle();
      expect(screen.getByRole('heading', { name: 'Wednesday, Jan 6' })).toHaveFocus();
      expect(searches()).toHaveLength(1);
      expect(times()).toEqual(['9:00 AM, Dana Kim']);
    });
    it('further than what was searched: it looks ahead by itself', async () => {
      setOpen([MON, LATER]);
      await openForm({ preselectedStudent: mia() });
      await pick(/^10:00 AM/);
      await press('Add lesson 2');
      await settle(40);
      expect(searches()).toHaveLength(2);
      expect(screen.getByRole('heading', { name: 'Wednesday, Jan 20' })).toHaveFocus();
    });
    it('after the last pick, also from a week that is much later', async () => {
      setOpen([MON, TUE, LATER]);
      await openForm({ preselectedStudent: mia() });
      await pick(/^10:00 AM/);
      for (let i = 0; i < 3; i += 1) { await press('The week after'); await settle(); }
      await press('Add lesson 2');
      await settle();
      expect(screen.getByRole('heading', { name: 'Tuesday, Dec 29' })).toHaveFocus();
    });
    it('nowhere: it says so, and what is picked stays', async () => {
      setOpen([MON]);
      await openForm({ preselectedStudent: mia() });
      await pick(/^10:00 AM/);
      await press('Add lesson 2');
      await settle(40);
      expect(form()).toHaveTextContent(/No open times, .*2027/);
      expect(status()).toContain('No open times');
      expect(bar()).toHaveTextContent('Mon, Dec 28, 10:00 AM');
      expect(searches()).toHaveLength(2);
    });
  });

  it('other times of the day: said only when some of them can be picked and some can\'t', async () => {
    setOpen([MON, at('2026-12-28', '11:00'), TUE]);
    await openForm({ preselectedStudent: mia() });
    await pick(/^10:00 AM/);
    expect(times()).toHaveLength(1);
    expect(screen.queryByTestId('booking-fewer')).toBeNull();
    cleanup();
    setOpen([MON, at('2026-12-28', '11:00'), at('2026-12-28', '15:00'), TUE]);
    await openForm({ preselectedStudent: mia() });
    await pick(/^10:00 AM/);
    expect(times()).toHaveLength(2);
    expect(screen.getByTestId('booking-fewer')).toBeInTheDocument();
  });

  it('something is picked: length and pickup are one small line, with "Change"', async () => {
    await openForm({ preselectedStudent: mia() });
    expect(form()).toHaveTextContent('342 Test Ave');
    await pick(/^10:00 AM/);
    expect(form()).not.toHaveTextContent('342 Test Ave');
    expect(screen.getByTestId('booking-what')).toHaveTextContent('2 hours, homeChange');
    await press('Change the lesson details');
    expect(screen.getByRole('dialog', { name: 'Lesson details' })).toBeInTheDocument();
  });

  it('a longer length takes nothing off', async () => {
    // 2 of 6 hours to book: two lessons of an hour, or one of two.
    school.rows = [mia(hours(4, 6, 2)) as never];
    await openForm({ preselectedStudent: mia(hours(4, 6, 2)), lastLesson: { id: 'l-1', duration: 60, pickupAddress: null } });
    await pick(/^10:00 AM/);
    await day(/December 29/);
    await pick(/^10:00 AM/);
    await press('Change the lesson details');
    await act(async () => fireEvent.click(screen.getByRole('radio', { name: '2 hours' })));
    await press('Show times');
    await settle(40);
    expect(bar()).toHaveTextContent('2 lessons picked');
    expect(screen.getByTestId('booking-extra')).toHaveTextContent('Mia has 1 lesson left. Lesson 2 is an extra one.');
  });
});

describe('"Check and book" on a phone', () => {
  const toCheck = async () => { await pick(/^10:00 AM/); await press('Continue'); await settle(); };
  const rows = () => within(screen.getByRole('list', { name: 'Lessons' })).getAllByRole('listitem').map((li) => li.textContent);
  beforeEach(() => setOpen([MON, at('2026-12-28', '10:00', 'ben'), TUE]));

  it('one lesson is a row like any other; who is free is in "Change", in the server\'s order', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    expect(rows()).toEqual(['1Mon, Dec 28, 10:00 AMDana Kim, homeChange']);
    expect(screen.queryByRole('radio', { name: /Ben Ortiz/ })).toBeNull();
    await press(/^Change lesson 1/);
    const change = screen.getByRole('dialog', { name: /^Lesson 1/ });
    expect(within(change).getAllByRole('radio').slice(0, 2).map((r) => r.closest('label')!.textContent)).toEqual(['Dana KimClosest', 'Ben OrtizNearby']);
    await act(async () => fireEvent.click(within(change).getByRole('radio', { name: /Ben Ortiz/ })));
    await press('Done');
    await settle();
    expect(rows()).toEqual(['1Mon, Dec 28, 10:00 AMBen Ortiz, homeChange']);
    await press('Book without payment');
    expect(sent('POST /lessons')).toEqual([expect.objectContaining({ instructorId: 'i-ben', date: '2026-12-28', startTime: '10:00:00', endTime: '12:00:00', duration: 120, pickupAddress: '342 Test Ave, San Diego, CA, 92101', lessonType: 'behind_wheel', vehicleId: null })]);
  });

  it('removed: back to the times', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    await press(/^Change lesson 1/);
    await press('Remove this lesson');
    await settle();
    expect(screen.getByRole('heading', { name: 'Book Mia Minor' })).toHaveFocus();
    expect(picked()).toEqual([]);
  });

  it('length, price and number can still be changed from there', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    await press(/^Change lesson 1/);
    await press('Length, price and lesson number');
    expect(screen.getByRole('spinbutton', { name: 'Price ($)' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /^Lesson 1/ })).toBeNull();
  });

  it('another place for the only lesson is looked up like before', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    await press(/^Change lesson 1/);
    await act(async () => fireEvent.click(screen.getByRole('radio', { name: /Another place/ })));
    await type(screen.getByRole('textbox', { name: 'Address of the other place' }), '1 School Rd, San Diego, CA 92102');
    await press('Done');
    await settle(40);
    expect(searches().slice(-1)[0]).toMatchObject({ pickupZip: '92102' });
    await press('Book without payment');
    expect(sent('POST /lessons')).toEqual([expect.objectContaining({ pickupAddress: '1 School Rd, San Diego, CA 92102' })]);
  });

  it('a laptop has the same row, and no list of instructors beside it (§130)', async () => {
    setWidth(LAPTOP);
    await openForm({ preselectedStudent: mia() });
    await pick(/December 28, 10:00/);
    expect(rows()).toEqual(['1Mon, Dec 28, 10:00 AMDana Kim, homeChange']);
    expect(screen.queryByRole('radio', { name: /Ben Ortiz/ })).toBeNull();
  });
});

it('moving a lesson: no numbers, no "Add lesson", the card stays', async () => {
  await openForm({ preselectedStudent: mia(), existingLesson: lesson('2027-01-04', 'scheduled') as never });
  await pick(/^10:00 AM/);
  expect(picked()).toEqual(['10:00 AM, Dana Kim, picked']);
  expect(screen.queryByRole('button', { name: /^Add lesson/ })).toBeNull();
  expect(form()).not.toHaveTextContent('Tap another day');
  expect(form()).toHaveTextContent('342 Test Ave');
  expect(daySearches()).toEqual([]);
  expect(sent(SLOTS).every((s) => s.instructorId === 'i-dana')).toBe(true);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Move the lesson' })).toBeEnabled());
});
