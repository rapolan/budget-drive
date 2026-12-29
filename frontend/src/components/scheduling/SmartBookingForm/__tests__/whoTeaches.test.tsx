import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, cancelled, chooseInstructor, daySearches, details, HOME, INSTRUCTORS, mia, openForm, phoneBack, press, setOpen, settle, SLOTS, status, times, type } from '@/test/booking';
import { hours, installSchool, lesson, removeSchool, school, sent, setWidth, TENANT_NOW } from '@/test/studentsPage';
import type { Instructor } from '@/types';

/** "Who teaches?" (docs/ARCHITECTURE.md §130): a time with several instructors asks, and never picks one by itself. */
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const PHONE = 375;
const LAPTOP = 1366;
const BOTH = [PHONE, LAPTOP];
const [TUE, WED, THU, FRI] = ['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];
const DAY: Record<string, RegExp> = { [TUE]: /December 29/, [WED]: /December 30/, [THU]: /December 31/, [FRI]: /January 1/ };
const three = (date: string, start: string) => [at(date, start, 'dana'), at(date, start, 'cleo'), at(date, start, 'ben', { score: 50, outside: true })];
const WEEK = [...three(TUE, '10:00'), at(TUE, '14:00', 'ben'), ...three(WED, '10:00'), ...three(THU, '11:00'), ...three(FRI, '09:00')];

let wide = false;
const time = (id: string) => document.querySelector<HTMLElement>(`[data-time="${id}"]`)!;
const said = (id: string) => time(id).getAttribute('aria-label')!.replace(/^\w+, \w+ \d+, /, '');
/** Presses a time as somebody would: on a phone its day comes first. */
const tap = async (date: string, start: string) => {
  if (!wide) await press(DAY[date]);
  await act(async () => { time(`${date} ${start}`).click(); });
  await settle();
};
const asks = () => screen.queryByRole('dialog', { name: /^Who teaches\?/ });
const changes = () => screen.queryByRole('dialog', { name: /^Lesson \d, / });
const people = (inside: HTMLElement) => within(within(inside).getByRole('list')).getAllByRole('button');
const names = (inside: HTMLElement) => people(inside).map((b) => b.getAttribute('aria-label'));
const say = async (name: RegExp) => { await press(name, (asks() ?? changes())!); await settle(); };
const form = () => screen.getByRole('dialog', { name: /a lesson/ });
const pickedOnes = () => times().filter((t) => /picked/.test(t!));
const rows = () => within(screen.getByRole('list', { name: 'Lessons' })).getAllByRole('listitem').map((li) => li.textContent);
const toCheck = async () => { if (!wide) await press('Continue'); await settle(); };
const book = async () => { await act(async () => screen.getByRole('button', { name: 'Book without payment' }).click()); await settle(); };
const open = async (props = {}) => {
  const student = mia(hours(0, 6, 3));
  school.rows = [student as never];
  await openForm({ preselectedStudent: student, ...props });
};
const at_ = (width: number) => { wide = width === LAPTOP; setWidth(width); };

beforeEach(() => {
  installSchool();
  school.instructors = INSTRUCTORS;
  setOpen(WEEK);
  school.answers['POST /lessons/several'] = ({ body }: { body: { lessons: object[] } }) => ({
    lessons: body.lessons.map((l, i) => ({ id: `l-new-${i + 1}`, ...l })), leftOut: [], payment: null, balance: { owed: 0, credit: 0 }, keptAsCredit: 0,
  });
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
  document.documentElement.style.overflow = '';
});

describe.each(BOTH)('a time with several instructors, at %ipx', (width) => {
  beforeEach(() => at_(width));

  it('asks, with the day and the time, and picks nothing before a name is pressed', async () => {
    await open();
    expect(time(`${TUE} 10:00`)).toHaveAttribute('aria-haspopup', 'dialog');
    await tap(TUE, '10:00');
    expect(asks()).toHaveAccessibleName('Who teaches? Tue, Dec 29, 10:00 AM');
    expect(within(asks()!).getByRole('heading', { name: 'Who teaches?' })).toBeInTheDocument();
    expect(asks()).toHaveTextContent('Tue, Dec 29, 10:00 AM');
    expect(within(asks()!).queryByRole('button', { name: /Done|Remove/ })).toBeNull();
    expect(pickedOnes()).toEqual([]);
    expect(said(`${TUE} 10:00`)).toBe('10:00 AM, 3 instructors');
    expect(daySearches()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });

  it("everyone who is free, in the server's order, with what the server says about the distance", async () => {
    await open();
    await tap(TUE, '10:00');
    expect(names(asks()!)).toEqual(['Dana Kim, Closest', 'Cleo Park, Nearby', 'Ben Ortiz, A bit further, outside usual area']);
    expect(people(asks()!).map((b) => b.textContent)).toEqual(['Dana KimClosest', 'Cleo ParkNearby', 'Ben OrtizA bit further, outside usual area']);
    // No distance in numbers is ever made up.
    expect(asks()).not.toHaveTextContent(/\d+ (min|mi)/);
  });

  it('a name picks the time with them and closes it; the time says the name, and has the focus', async () => {
    await open();
    await tap(TUE, '10:00');
    await say(/^Ben Ortiz/);
    expect(asks()).toBeNull();
    expect(said(`${TUE} 10:00`)).toBe('10:00 AM, picked, lesson 1, Ben Ortiz');
    expect(time(`${TUE} 10:00`)).toHaveTextContent(/^10:00 AMBen Ortiz/);
    expect(time(`${TUE} 10:00`)).toHaveFocus();
    if (!wide) expect(screen.getByTestId('booking-bar')).toHaveTextContent('Tue, Dec 29, 10:00 AMwith Ben');
  });

  it.each(['X', 'Escape', 'a press outside', "the phone's Back"])('closed with %s: nothing is picked, the form stays, and the time has the focus', async (how) => {
    await open();
    await tap(TUE, '10:00');
    if (how === 'X') await press('Close', asks()!);
    else if (how === 'Escape') await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    else if (how === 'a press outside') await act(async () => { fireEvent.click(screen.getByTestId('menu-veil')); });
    else await phoneBack();
    await settle();
    expect(asks()).toBeNull();
    expect(form()).toBeInTheDocument();
    expect(cancelled).not.toHaveBeenCalled();
    expect(pickedOnes()).toEqual([]);
    expect(time(`${TUE} 10:00`)).toHaveFocus();
    expect(screen.queryByRole('dialog', { name: 'Leave without saving?' })).toBeNull();
    // And again, as if nothing had been.
    await tap(TUE, '10:00');
    expect(asks()).toBeInTheDocument();
  });

  it('from the second lesson on it says who teaches a picked one already; the order stays', async () => {
    await open();
    await tap(TUE, '10:00');
    await say(/^Cleo Park/);
    await tap(WED, '10:00');
    expect(names(asks()!)).toEqual(['Dana Kim, Closest', 'Cleo Park, Nearby, teaches lesson 1', 'Ben Ortiz, A bit further, outside usual area']);
    await say(/^Cleo Park/);
    await tap(THU, '11:00');
    expect(names(asks()!)[1]).toBe('Cleo Park, Nearby, teaches lessons 1 and 2');
  });

  it('the arrow keys go through the names, and round', async () => {
    await open();
    await tap(TUE, '10:00');
    const key = (k: string) => act(async () => { fireEvent.keyDown(document.activeElement!, { key: k }); });
    await key('ArrowDown');
    expect(people(asks()!)[0]).toHaveFocus();
    await key('ArrowDown');
    expect(people(asks()!)[1]).toHaveFocus();
    await key('ArrowUp');
    await key('ArrowUp');
    expect(people(asks()!)[2]).toHaveFocus();
  });

  it('a double tap opens it and chooses nobody', async () => {
    await open();
    if (!wide) await press(DAY[TUE]);
    const touch = { clientX: 200, clientY: 300, detail: 1 };
    await act(async () => { fireEvent.click(time(`${TUE} 10:00`), touch); });
    await act(async () => { fireEvent.click(people(asks()!)[1], touch); });
    expect(asks()).toBeInTheDocument();
    expect(pickedOnes()).toEqual([]);
    await settle(450);
    // Later the same spot is a press like any other; and a second one doesn't reach the form under it.
    await act(async () => { fireEvent.click(people(asks()!)[1], touch); });
    expect(asks()).toBeNull();
    await act(async () => { fireEvent.click(time(`${TUE} 10:00`), touch); });
    expect(changes()).toBeNull();
    expect(pickedOnes()).toHaveLength(1);
    await settle(450);
  });

  it('a fourth press asks nothing and says what it said', async () => {
    await open();
    for (const [date, start] of [[TUE, '10:00'], [WED, '10:00'], [THU, '11:00']]) { await tap(date, start); await say(/^Dana Kim/); }
    await tap(FRI, '09:00');
    expect(asks()).toBeNull();
    expect(form()).toHaveTextContent('Three lessons at once. Book these first, then tap Book another.');
    expect(pickedOnes()).toHaveLength(wide ? 3 : 0);
  });
});

describe.each(BOTH)('picked at once, at %ipx', (width) => {
  beforeEach(() => at_(width));

  it('one instructor: no window; pressed again it is off', async () => {
    await open();
    await tap(TUE, '14:00');
    expect(asks()).toBeNull();
    expect(said(`${TUE} 14:00`)).toBe('2:00 PM, picked, lesson 1, Ben Ortiz');
    await tap(TUE, '14:00');
    expect(changes()).toBeNull();
    expect(pickedOnes()).toEqual([]);
  });

  it('one chosen in the menu: with them, and no window', async () => {
    await open();
    await type(screen.getByRole('combobox', { name: 'Instructor' }), 'i-cleo');
    await settle();
    await tap(TUE, '10:00');
    expect(asks()).toBeNull();
    expect(said(`${TUE} 10:00`)).toBe('10:00 AM, picked, lesson 1, Cleo Park');
    await toCheck();
    await book();
    expect(sent('POST /lessons')).toEqual([expect.objectContaining({ instructorId: 'i-cleo' })]);
  });

  it('chosen in the menu, and others are free as well: pressed again it is asked, whatever the menu says', async () => {
    await open();
    await type(screen.getByRole('combobox', { name: 'Instructor' }), 'i-cleo');
    await settle();
    await tap(TUE, '10:00');
    await tap(TUE, '10:00');
    expect(names(changes()!)).toEqual(['Dana Kim, Closest', 'Cleo Park, Nearby, chosen', 'Ben Ortiz, A bit further, outside usual area']);
  });

  it('moving a lesson: picked with the first one, and no window', async () => {
    const existingLesson = lesson('2027-01-04', 'scheduled') as never;
    await open({ existingLesson });
    await tap(TUE, '10:00');
    expect(asks()).toBeNull();
    expect(said(`${TUE} 10:00`)).toBe('10:00 AM, 3 instructors, picked');
    await tap(TUE, '10:00');
    expect(changes()).toBeNull();
    expect(pickedOnes()).toHaveLength(1);
  });
});

describe.each(BOTH)('a picked time, pressed again, at %ipx', (width) => {
  beforeEach(() => at_(width));
  const two = async () => { await open(); await tap(TUE, '10:00'); await say(/^Dana Kim/); await tap(WED, '10:00'); await say(/^Cleo Park/); };

  it('others are free: which lesson, who is chosen, and a way to take it off', async () => {
    await two();
    await tap(WED, '10:00');
    expect(changes()).toHaveAccessibleName('Lesson 2, Wed, Dec 30, 10:00 AM');
    expect(names(changes()!)).toEqual(['Dana Kim, Closest, teaches lesson 1', 'Cleo Park, Nearby, chosen', 'Ben Ortiz, A bit further, outside usual area']);
    expect(within(changes()!).getByRole('button', { name: 'Remove this lesson' })).toBeInTheDocument();
  });

  it('another name changes it; the same one only closes it', async () => {
    await two();
    await tap(WED, '10:00');
    await say(/^Cleo Park/);
    expect(changes()).toBeNull();
    expect(said(`${WED} 10:00`)).toBe('10:00 AM, picked, lesson 2, Cleo Park');
    await tap(WED, '10:00');
    await say(/^Ben Ortiz/);
    expect(changes()).toBeNull();
    expect(said(`${WED} 10:00`)).toBe('10:00 AM, picked, lesson 2, Ben Ortiz');
    expect(time(`${WED} 10:00`)).toHaveFocus();
    await toCheck();
    expect(rows()).toEqual(['1Tue, Dec 29, 10:00 AMDana Kim, homeChange', '2Wed, Dec 30, 10:00 AMBen Ortiz, homeChange']);
    await book();
    expect(sent('POST /lessons/several')).toEqual([expect.objectContaining({ lessons: [expect.objectContaining({ instructorId: 'i-dana' }), expect.objectContaining({ instructorId: 'i-ben' })] })]);
  });

  it('removed: only that one, and the time has the focus', async () => {
    await two();
    await tap(WED, '10:00');
    await say(/^Remove this lesson$/);
    expect(changes()).toBeNull();
    expect(said(`${WED} 10:00`)).toBe('10:00 AM, 3 instructors');
    expect(time(`${WED} 10:00`)).toHaveFocus();
    if (!wide) await press(DAY[TUE]);
    expect(said(`${TUE} 10:00`)).toBe('10:00 AM, picked, lesson 1, Dana Kim');
  });

  it('closed with Back: nothing changes', async () => {
    await two();
    await tap(WED, '10:00');
    await phoneBack();
    await settle();
    expect(changes()).toBeNull();
    expect(form()).toBeInTheDocument();
    expect(said(`${WED} 10:00`)).toBe('10:00 AM, picked, lesson 2, Cleo Park');
  });
});

describe.each(BOTH)('who is chosen is who is sent, at %ipx', (width) => {
  beforeEach(() => at_(width));

  it.each([1, 2, 3])('%i', async (count) => {
    await open();
    const plan = ([[TUE, '10:00', /^Ben Ortiz/, 'i-ben'], [WED, '10:00', /^Cleo Park/, 'i-cleo'], [THU, '11:00', /^Ben Ortiz/, 'i-ben']] as const).slice(0, count);
    for (const [date, start, who] of plan) { await tap(date, start); await say(who); }
    await toCheck();
    await book();
    const body = sent(count === 1 ? 'POST /lessons' : 'POST /lessons/several');
    expect(body).toHaveLength(1);
    const lessons = count === 1 ? body : (body[0] as unknown as { lessons: object[] }).lessons;
    expect(lessons.map((l) => { const { date, startTime, instructorId } = l as Record<string, string>; return [date, startTime, instructorId]; })).toEqual(plan.map(([date, start, , id]) => [date, `${start}:00`, id]));
  });
});

/**
 * Not written by hand: the form before "Who teaches?" was filled in over this same
 * school, the instructors chosen in its "Change", and this is what it sent. The
 * test passes on that form too (chooseFor uses whichever way there is).
 */
const SEVERAL_BEFORE = {
  studentId: 's-mia-minor', duration: 120, cost: 150, notes: null,
  lessons: [
    { instructorId: 'i-cleo', date: TUE, startTime: '10:00:00', endTime: '12:00:00', pickupAddress: '342 Test Ave, San Diego, CA, 92101' },
    { instructorId: 'i-ben', date: WED, startTime: '10:00:00', endTime: '12:00:00', pickupAddress: '342 Test Ave, San Diego, CA, 92101' },
    { instructorId: 'i-dana', date: THU, startTime: '11:00:00', endTime: '13:00:00', pickupAddress: '342 Test Ave, San Diego, CA, 92101' },
  ],
};
describe.each(BOTH)('the requests are the same as before for the same choice, at %ipx', (width) => {
  beforeEach(() => at_(width));
  it('one and several: every search and what is saved', async () => {
    for (const several of [false, true]) {
      cleanup();
      school.calls.length = 0;
      await open();
      const plan = ([[TUE, '10:00', 'Cleo Park'], [WED, '10:00', 'Ben Ortiz'], [THU, '11:00', 'Dana Kim']] as const).slice(0, several ? 3 : 1);
      const later: [number, string][] = [];
      for (const [i, [date, start, who]] of plan.entries()) {
        await tap(date, start);
        if (asks()) await say(new RegExp(`^${who}`));
        else later.push([i + 1, who]);
      }
      await toCheck();
      for (const [n, who] of later) {
        if (!several) { await chooseInstructor(new RegExp(`^${who}`)); continue; }
        await press(new RegExp(`^Change lesson ${n}`));
        await act(async () => fireEvent.click(screen.getByRole('radio', { name: new RegExp(`^${who}`) })));
        await press('Done');
        await settle();
      }
      await settle();
      await book();
      const [first, ...others] = SEVERAL_BEFORE.lessons;
      expect(sent('POST /lessons')).toEqual(several ? [] : [{ ...first, duration: 120, lessonType: 'behind_wheel', cost: 150, studentId: 's-mia-minor', vehicleId: null, lessonNumber: 1 }]);
      expect(sent('POST /lessons/several')).toEqual(several ? [{ ...SEVERAL_BEFORE, lessons: [first, ...others] }] : []);
      const searched = sent(SLOTS).filter((s) => !s.picked);
      expect(searched).toEqual([{ studentId: 's-mia-minor', pickupZip: HOME.zipCode, duration: 120, startDate: '2026-12-24', endDate: '2027-01-09' }]);
      const picked = ({ pickupAddress, instructorId, date, startTime, endTime }: (typeof SEVERAL_BEFORE.lessons)[number]) => ({ date, startTime, endTime, instructorId, pickupAddress });
      const day = (l: (typeof SEVERAL_BEFORE.lessons)[number]) => ({ studentId: 's-mia-minor', pickupZip: HOME.zipCode, duration: 120, startDate: l.date, endDate: l.date, picked: [picked(l)] });
      for (const l of several ? [first, ...others] : [first]) expect(daySearches()).toContainEqual(day(l));
    }
  });
});

describe.each(BOTH)('the times are loaded again, at %ipx', (width) => {
  beforeEach(() => at_(width));
  /** Somebody came back to the browser tab after a while. */
  const again = async () => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date().getTime() + 120_000);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
    await settle();
  };

  it('the time is gone while it is open: it closes and the form says so', async () => {
    await open();
    await tap(TUE, '10:00');
    setOpen(WEEK.filter((o) => !(o.date === TUE && o.start === '10:00')));
    await again();
    expect(asks()).toBeNull();
    expect(pickedOnes()).toEqual([]);
    expect(screen.getByTestId('booking-notice')).toHaveTextContent("Tue, Dec 29, 10:00 AM isn't open any more. Pick another time.");
    expect(status()).toContain("isn't open any more");
    expect(form()).toContainElement(document.activeElement as HTMLElement);
  });

  it('somebody is not free any more: they are not in it any more', async () => {
    await open();
    await tap(TUE, '10:00');
    setOpen(WEEK.filter((o) => !(o.date === TUE && o.who === 'cleo')));
    await again();
    expect(names(asks()!)).toEqual(['Dana Kim, Closest', 'Ben Ortiz, A bit further, outside usual area']);
    expect(pickedOnes()).toEqual([]);
  });

  it('while they load nobody can be chosen: who is free is not known', async () => {
    await open();
    await tap(TUE, '10:00');
    let release!: () => void;
    const until = new Promise<void>((go) => (release = go));
    school.holdWhen = (call) => (call.includes('find-slots') ? until : undefined);
    await again();
    await say(/^Cleo Park/);
    expect(asks()).toBeInTheDocument();
    expect(pickedOnes()).toEqual([]);
    school.holdWhen = undefined as never;
    await act(async () => release());
    await settle();
    await say(/^Cleo Park/);
    expect(said(`${TUE} 10:00`)).toBe('10:00 AM, picked, lesson 1, Cleo Park');
  });

  it('they do not load: it closes, and the form has its message', async () => {
    await open();
    await tap(TUE, '10:00');
    school.fail[SLOTS] = 500;
    await again();
    expect(asks()).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent("The open times didn't load.");
  });

  it('a picked time is gone while its window is open: closed, taken off, and said', async () => {
    await open();
    await tap(TUE, '10:00');
    await say(/^Dana Kim/);
    await tap(TUE, '10:00');
    setOpen(WEEK.filter((o) => !(o.date === TUE && o.start === '10:00')));
    await again();
    expect(changes()).toBeNull();
    expect(pickedOnes()).toEqual([]);
    expect(screen.getByTestId('booking-notice')).toHaveTextContent("Tue, Dec 29, 10:00 AM isn't open any more. Pick another time.");
  });
});

describe('never somebody else without saying who', () => {
  const shorter = async () => { await press('Change the lesson details'); await act(async () => fireEvent.click(screen.getByRole('radio', { name: '1 hour' }))); await press('Show times'); await settle(); await settle(); };
  beforeEach(() => at_(PHONE));

  it('chosen in the window and not free any more', async () => {
    await open();
    await tap(TUE, '10:00');
    await say(/^Cleo Park/);
    setOpen(WEEK.filter((o) => o.who !== 'cleo'));
    await shorter();
    expect(screen.getByTestId('booking-notice')).toHaveTextContent("Cleo Park isn't free then any more. Dana Kim is.");
    expect(said(`${TUE} 10:00`)).toBe('10:00 AM, picked, lesson 1, Dana Kim');
  });

  it('the only one at first: kept while they are free, though somebody else is closer now; and said when they are not', async () => {
    await open();
    await tap(TUE, '14:00');
    setOpen([at(TUE, '14:00', 'dana'), at(TUE, '14:00', 'ben')]);
    await shorter();
    expect(said(`${TUE} 14:00`)).toBe('2:00 PM, picked, lesson 1, Ben Ortiz');
    expect(screen.queryByTestId('booking-notice')).toBeNull();
    setOpen([at(TUE, '14:00', 'dana')]);
    await press('Change the lesson details');
    await act(async () => fireEvent.click(screen.getByRole('radio', { name: '1.5 hours' })));
    await press('Show times');
    await settle();
    expect(screen.getByTestId('booking-notice')).toHaveTextContent("Ben Ortiz isn't free then any more. Dana Kim is.");
  });
});

describe('the panel on a laptop', () => {
  beforeEach(() => at_(LAPTOP));
  const panel = () => screen.getByRole('region', { name: 'Check and book' });

  it('one lesson is a row like several, with how many are left; no list of instructors', async () => {
    await open();
    await tap(TUE, '10:00');
    await say(/^Cleo Park/);
    expect(within(panel()).getByRole('heading', { name: '1 lesson' })).toBeInTheDocument();
    expect(panel()).toHaveTextContent('2 more to book');
    expect(rows()).toEqual(['1Tue, Dec 29, 10:00 AMCleo Park, homeChange']);
    expect(within(panel()).queryByRole('radio', { name: /Dana Kim/ })).toBeNull();
  });

  it('without a number from the server nothing is said about more', async () => {
    await openForm({ preselectedStudent: mia({ progress: undefined }) });
    await tap(TUE, '10:00');
    await say(/^Cleo Park/);
    expect(within(panel()).getByRole('heading', { name: '1 lesson' })).toBeInTheDocument();
    expect(panel()).not.toHaveTextContent('more to book');
  });

  it('"Change" has instructor, pickup, remove, and length, price and lesson number', async () => {
    await open();
    await tap(TUE, '10:00');
    await say(/^Cleo Park/);
    await press(/^Change lesson 1/);
    const change = changes()!;
    expect(within(change).getByRole('radio', { name: /^Cleo Park/ })).toBeChecked();
    expect(within(change).getByRole('radio', { name: /^Home/ })).toBeInTheDocument();
    expect(within(change).getByRole('button', { name: 'Remove this lesson' })).toBeInTheDocument();
    await press('Length, price and lesson number', change);
    expect(within(details()).getByRole('spinbutton', { name: 'Price ($)' })).toBeInTheDocument();
    expect(within(details()).getByRole('combobox', { name: 'Lesson number' })).toBeInTheDocument();
  });

  it('a time clicked in the calendar is as it was: no row, its instructor below', async () => {
    await open({ preselectedInstructor: { id: 'i-dana', fullName: 'Dana Kim' } as Instructor, preselectedDate: new Date(2026, 11, 29), preselectedTime: { start: '13:15', end: '15:15' } });
    expect(screen.queryByRole('list', { name: 'Lessons' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Instructor' })).toHaveTextContent('Dana Kim');
    expect(TENANT_NOW.today).toBe('2026-12-24');
  });
});
