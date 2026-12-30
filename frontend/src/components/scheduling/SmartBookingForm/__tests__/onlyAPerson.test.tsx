import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, choose, clickedAt, daySearches, INSTRUCTORS, mia, openForm, press, setOpen, settle, status, type } from '@/test/booking';
import { hours, installSchool, lesson, removeSchool, school, sent, setWidth } from '@/test/studentsPage';
import { SmartBookingForm } from '@/components/scheduling/SmartBookingForm';
import type { Instructor, Lesson } from '@/types';

/** The form never puts anybody on a lesson, and never swaps one for another (docs/ARCHITECTURE.md §130). */
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const PHONE = 390;
const LAPTOP = 1366;
const [TUE, WED, THU] = ['2026-12-29', '2026-12-30', '2026-12-31'];
const DAY: Record<string, RegExp> = { [TUE]: /December 29/, [WED]: /December 30/, [THU]: /December 31/ };
const three = (date: string, start: string) => [at(date, start, 'dana'), at(date, start, 'cleo'), at(date, start, 'ben')];
const WEEK = [...three(TUE, '10:00'), ...three(WED, '10:00'), ...three(THU, '10:00')];
const without = (who: string, date: string) => WEEK.filter((o) => !(o.who === who && o.date === date));

let wide = false;
const time = (date: string) => document.querySelector<HTMLElement>(`[data-time="${date} 10:00"]`)!;
const said = (date: string) => time(date).getAttribute('aria-label')!.replace(/^\w+, \w+ \d+, /, '');
const showDay = async (date: string) => { if (!wide) await press(DAY[date]); };
const tap = async (date: string) => { await showDay(date); await act(async () => { time(date).click(); }); await settle(); };
const asks = () => screen.queryByRole('dialog', { name: /^Who teaches\?/ });
const names = () => within(within(asks()!).getByRole('list')).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
const say = async (name: RegExp) => { await press(name, (asks() ?? screen.queryByRole('dialog', { name: /^Lesson \d, / }))!); await settle(); };
const form = () => screen.getByRole('dialog', { name: /a lesson/ });
const notice = () => screen.getByTestId('booking-notice').textContent;
const lessons = () => { const list = screen.queryByRole('list', { name: 'Lessons' }); return list ? within(list).getAllByRole('listitem').map((li) => li.textContent) : []; };
const menu = (n = 0) => screen.getAllByRole('combobox', { name: 'Instructor' })[n];
const goOn = async () => { if (!wide) await press('Continue'); await settle(); };
const book = async () => { await press('Book without payment'); await settle(); };
/** Somebody came back to the browser tab after a while: everything is asked for again, with the same details. */
const again = async () => {
  vi.spyOn(Date, 'now').mockReturnValue(new Date().getTime() + 120_000);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
  await settle();
  await settle();
};
const open = async (props = {}) => {
  const student = mia(hours(0, 6, 3));
  school.rows = [student as never];
  await openForm({ preselectedStudent: student, ...props });
};
const theirs = lesson('2027-01-04', 'scheduled', { instructorName: 'Dana Kim', cost: '70.00', lessonNumber: 5, pickupAddress: '342 Test Ave, San Diego, CA, 92101' }) as unknown as Lesson;
const PUT = `PUT /lessons/${theirs.id}`;
/** Moving, with "Any instructor" chosen in the menu. */
const move = async () => { await open({ existingLesson: theirs }); expect(menu()).toHaveDisplayValue('Dana Kim'); await type(menu(), ''); await settle(); };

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

describe.each([PHONE, LAPTOP])('at %ipx', (width) => {
  beforeEach(() => { wide = width === LAPTOP; setWidth(width); });

  describe('moving a lesson with "Any instructor" (B)', () => {
    it('asks, says who teaches it now, and picks nobody before a name is pressed', async () => {
      await move();
      await tap(TUE);
      expect(asks()).toHaveAccessibleName('Who teaches? Tue, Dec 29, 10:00 AM');
      expect(names()).toEqual(['Dana Kim, Closest, teaches it now', 'Cleo Park, Nearby', 'Ben Ortiz, Nearby']);
      expect(within(asks()!).queryByRole('button', { name: /Remove/ })).toBeNull();
      expect(said(TUE)).toBe('10:00 AM, 3 instructors');
      await say(/^Ben Ortiz/);
      expect(said(TUE)).toBe('10:00 AM, Ben Ortiz, picked');
      await press('Move the lesson');
      const [body] = sent(PUT);
      expect(body).toMatchObject({ instructorId: 'i-ben', date: TUE, startTime: '10:00:00' });
      // The lesson keeps its price and its number: neither is sent.
      expect(body).not.toHaveProperty('cost');
      expect(body).not.toHaveProperty('lessonNumber');
    });

    it('the instructor can still be changed: below, or by pressing the time again; a second time asks anew', async () => {
      await move();
      await tap(TUE);
      await say(/^Ben Ortiz/);
      if (wide) await choose(/^Cleo Park/);
      else await type(menu(1), 'i-cleo');
      expect(said(TUE)).toBe('10:00 AM, Cleo Park, picked');
      await tap(TUE);
      expect(names()).toEqual(['Dana Kim, Closest, teaches it now', 'Cleo Park, Nearby, chosen', 'Ben Ortiz, Nearby']);
      await say(/^Ben Ortiz/);
      expect(said(TUE)).toBe('10:00 AM, Ben Ortiz, picked');
      await tap(WED);
      expect(names()[1]).toBe('Cleo Park, Nearby');
      await say(/^Cleo Park/);
      expect(said(WED)).toBe('10:00 AM, Cleo Park, picked');
      await press('Move the lesson');
      expect(sent(PUT)).toEqual([expect.objectContaining({ instructorId: 'i-cleo', date: WED })]);
    });

    it('with its own instructor in the menu it is picked at once, with them', async () => {
      await open({ existingLesson: theirs });
      expect(menu()).toHaveDisplayValue('Dana Kim');
      await tap(TUE);
      expect(asks()).toBeNull();
      await press('Move the lesson');
      expect(sent(PUT)).toEqual([expect.objectContaining({ instructorId: 'i-dana' })]);
    });

    it('one chosen in the menu afterwards has the time; one who is not free then has not', async () => {
      await move();
      await tap(TUE);
      await say(/^Ben Ortiz/);
      await type(menu(), 'i-cleo');
      await settle();
      expect(said(TUE)).toBe('10:00 AM, Cleo Park, picked');
      expect(screen.queryByTestId('booking-notice')).toBeNull();
      setOpen(without('ben', TUE));
      await type(menu(), 'i-ben');
      await settle();
      expect(notice()).toBe('Ben Ortiz isn\'t free on Tue, Dec 29, 10:00 AM. Choose "Any instructor" to see who is.');
      expect(form()).not.toHaveTextContent(/Tue, Dec 29, 10:00 AM(?!\.)/);
    });

    it.each(['two', 'one'])('the chosen one is not free any more and %s others are: taken off, nobody else is put there', async (others) => {
      await move();
      await tap(TUE);
      await say(/^Ben Ortiz/);
      setOpen(without('ben', TUE).filter((o) => others === 'two' || !(o.who === 'cleo' && o.date === TUE)));
      await again();
      expect(notice()).toBe("Ben Ortiz isn't free on Tue, Dec 29, 10:00 AM any more. Press the time to choose somebody else.");
      expect(said(TUE)).toBe(`10:00 AM, ${others === 'two' ? '2 instructors' : 'Dana Kim'}`);
      const button = screen.queryByRole('button', { name: 'Move the lesson' });
      if (wide) expect(button).toBeDisabled();
      else expect(button).toBeNull();
      expect(sent(PUT)).toEqual([]);
    });
  });

  describe('one lesson, and the chosen one is not free any more (C)', () => {
    it.each(['two', 'one'])('%s others are free: taken off and said, also to a screen reader; the note and the price stay', async (others) => {
      await open();
      await tap(TUE);
      await say(/^Ben Ortiz/);
      await goOn();
      await press('Add a note for the instructor');
      await type(screen.getByRole('textbox', { name: 'Note for the instructor' }), 'Gate code 12');
      await choose('Zelle');
      setOpen(without('ben', TUE).filter((o) => others === 'two' || !(o.who === 'cleo' && o.date === TUE)));
      await again();
      expect(notice()).toBe("Ben Ortiz isn't free on Tue, Dec 29, 10:00 AM any more. Press the time to choose somebody else.");
      expect(status()).toContain("Ben Ortiz isn't free on Tue, Dec 29, 10:00 AM any more.");
      expect(lessons()).toEqual([]);
      // The time is there to be pressed, whatever was on the screen.
      expect(said(TUE)).toBe(`10:00 AM, ${others === 'two' ? '2 instructors' : 'Dana Kim'}`);
      expect(screen.queryByRole('button', { name: 'Book without payment' })).toBeNull();
      await tap(TUE);
      if (others === 'two') await say(/^Cleo Park/);
      await goOn();
      expect(screen.getByRole('textbox', { name: 'Note for the instructor' })).toHaveValue('Gate code 12');
      expect(screen.getByRole('radio', { name: 'Zelle' })).toBeChecked();
      await press(/^Record \$150 and book/);
      expect(sent('POST /lessons')).toEqual([expect.objectContaining({ instructorId: others === 'two' ? 'i-cleo' : 'i-dana', notes: 'Gate code 12', cost: 150 })]);
    });

    it('one chosen in the menu: said, with the way to the others', async () => {
      await open();
      await type(menu(), 'i-ben');
      await settle();
      await tap(TUE);
      setOpen(without('ben', TUE));
      await again();
      expect(notice()).toBe('Ben Ortiz isn\'t free on Tue, Dec 29, 10:00 AM any more. Choose "Any instructor" to see who is.');
      expect(lessons()).toEqual([]);
    });
  });

  describe('several lessons (D)', () => {
    const pickThree = async (count: number) => {
      await open();
      for (const [date, who] of ([[TUE, /^Cleo Park/], [WED, /^Ben Ortiz/], [THU, /^Dana Kim/]] as const).slice(0, count)) { await tap(date); await say(who); }
    };

    it.each([2, 3])('%i, and the one of the second is not free any more: only that one is taken off, with the right number and total', async (count) => {
      await pickThree(count);
      await goOn();
      expect(form()).toHaveTextContent(`$${150 * count}`);
      setOpen(without('ben', WED));
      await again();
      expect(notice()).toMatch(/^Ben Ortiz isn't free on Wed, Dec 30, 10:00 AM any more/);
      expect(notice()).toMatch(/Press the time to choose somebody else\.$/);
      expect(notice()).not.toMatch(/Dana|Cleo/);
      const left = ['1Tue, Dec 29, 10:00 AMCleo Park, homeChange', '2Thu, Dec 31, 10:00 AMDana Kim, homeChange'].slice(0, count - 1);
      expect(lessons()).toEqual(left);
      expect(form()).toHaveTextContent(count === 3 ? '2 lessons' : wide ? '1 lesson' : 'Check and book');
      expect(form()).toHaveTextContent(`$${150 * (count - 1)}`);
      expect(form()).not.toHaveTextContent(`$${150 * count}`);
      await book();
      const body = count === 3 ? (sent('POST /lessons/several')[0] as { lessons: object[] }).lessons : sent('POST /lessons');
      expect(body).toEqual([expect.objectContaining({ instructorId: 'i-cleo', date: TUE }), ...(count === 3 ? [expect.objectContaining({ instructorId: 'i-dana', date: THU })] : [])]);
    });

    it('only one other person is free then: not even they are put there', async () => {
      await pickThree(3);
      setOpen(without('ben', WED).filter((o) => !(o.date === WED && o.who === 'cleo')));
      await again();
      await showDay(WED);
      expect(said(WED)).toBe('10:00 AM, Dana Kim');
      await goOn();
      expect(lessons()).toHaveLength(2);
    });

    it('two of them on one day, in the way of each other: one is taken off and the other stays', async () => {
      const day = (start: string) => ['dana', 'cleo', 'ben'].map((who) => at(TUE, start, who));
      setOpen([...day('10:00'), ...day('12:00')]);
      await open();
      const press12 = async () => { await act(async () => { document.querySelector<HTMLElement>(`[data-time="${TUE} 12:00"]`)!.click(); }); await settle(); };
      await tap(TUE);
      await say(/^Ben Ortiz/);
      await press12();
      await say(/^Ben Ortiz/);
      // From now on nobody has two lessons on one day.
      school.answers['POST /availability/find-slots-ranked'] = ({ body }: { body: { picked?: { startTime: string; instructorId: string }[] } }) =>
        [...day('10:00'), ...day('12:00')].filter((o) => !body.picked?.some((p) => p.startTime.slice(0, 5) !== o.start && p.instructorId === `i-${o.who}`)).map((o) => ({
          date: o.date, startTimeLocal: o.start, endTimeLocal: o.start === '10:00' ? '12:00' : '14:00', startTime: '', endTime: '', instructorId: `i-${o.who}`,
          instructorName: { dana: 'Dana Kim', cleo: 'Cleo Park', ben: 'Ben Ortiz' }[o.who!], instructorZip: '92101', proximityScore: 70, available: true, vehicleId: null, comingFrom: 'home', outsideServiceArea: false,
        }));
      await again();
      expect(notice()).toMatch(/^Ben Ortiz isn't free on Tue, Dec 29, 12:00 PM any more/);
      expect(notice()).not.toContain('10:00');
      await goOn();
      expect(lessons()).toEqual(['1Tue, Dec 29, 10:00 AMBen Ortiz, homeChange']);
    });

    it('another pickup address for one: who is close changes, and nobody is taken off', async () => {
      await pickThree(2);
      await goOn();
      const before = daySearches().length;
      await press(/^Change lesson 2/);
      await choose(/^Another place/);
      await type(screen.getByRole('textbox', { name: 'Address of the other place' }), '9 School Rd, San Diego, CA 92102');
      await press('Done');
      await settle();
      expect(daySearches().length).toBeGreaterThan(before);
      expect(lessons()).toEqual(['1Tue, Dec 29, 10:00 AMCleo Park, homeChange', '2Wed, Dec 30, 10:00 AMBen Ortiz, 9 School RdChange']);
      expect(screen.queryByTestId('booking-notice')).toBeNull();
    });
  });

  it('one is chosen in "Change" who is gone meanwhile: the lesson stays with whom it was, and that is said', async () => {
    await open();
    await tap(TUE);
    await say(/^Cleo Park/);
    await goOn();
    await press(/^Change lesson 1/);
    await choose(/^Ben Ortiz/);
    setOpen(without('ben', TUE));
    await again();
    await press('Done');
    await settle();
    expect(lessons()).toEqual(['1Tue, Dec 29, 10:00 AMCleo Park, homeChange']);
    expect(notice()).toBe("Ben Ortiz isn't free on Tue, Dec 29, 10:00 AM any more. The lesson is still with Cleo Park.");
    await book();
    expect(sent('POST /lessons')).toEqual([expect.objectContaining({ instructorId: 'i-cleo' })]);
  });

  describe('"taught last time"', () => {
    it("is in the row of the student's last lesson, seen and heard; the order stays and nobody is chosen", async () => {
      school.lessons['s-mia-minor'] = [lesson('2026-12-01', 'completed', { instructorId: 'i-dana' }), lesson('2026-12-19', 'completed', { instructorId: 'i-cleo' })];
      await open();
      await tap(TUE);
      expect(names()).toEqual(['Dana Kim, Closest', 'Cleo Park, Nearby, taught last time', 'Ben Ortiz, Nearby']);
      expect(within(asks()!).getByText('Nearby, taught last time')).toBeInTheDocument();
      expect(within(asks()!).queryByRole('button', { name: /chosen/ })).toBeNull();
    });

    it.each([
      ['no lesson yet', []],
      ['the last one was cancelled', [lesson('2026-12-01', 'completed', { instructorId: 'i-dana' }), lesson('2026-12-19', 'cancelled', { instructorId: 'i-cleo' })]],
      ['whoever it was has left', [lesson('2026-12-19', 'completed', { instructorId: 'i-gone' })]],
    ])('%s: nothing is said', async (_, before) => {
      school.lessons['s-mia-minor'] = before;
      await open();
      await tap(TUE);
      expect(asks()).not.toHaveTextContent(/last time/);
    });

    it('they are not free then: nothing is said about them', async () => {
      school.lessons['s-mia-minor'] = [lesson('2026-12-19', 'completed', { instructorId: 'i-cleo' })];
      setOpen(without('cleo', TUE));
      await open();
      await tap(TUE);
      expect(names()).toEqual(['Dana Kim, Closest', 'Ben Ortiz, Nearby']);
      expect(screen.queryByTestId('booking-notice')).toBeNull();
    });
  });
});

describe('a time that was clicked in the calendar', () => {
  const click = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Find another time' })); }); await settle(); };
  it('its instructor is on that time only: "Find another time" shows everybody, and asks', async () => {
    setWidth(PHONE);
    wide = false;
    await open(clickedAt('i-ben', 'Ben Ortiz', WED, '13:15', '15:15'));
    expect(lessons()).toEqual(['1Wed, Dec 30, 1:15 PMBen Ortiz, homeChange']);
    await click();
    expect(menu()).toHaveDisplayValue('Any instructor');
    await tap(WED);
    expect(asks()).toBeInTheDocument();
  });
});

/** Read by `tsc`, never run: a wrong call doesn't compile. */
export const wrongCalls = (instructor: Instructor, last: Lesson) => [
  // @ts-expect-error -- a new lesson can't be given an instructor
  <SmartBookingForm key="1" prefilledInstructorId="i-dana" />,
  // @ts-expect-error -- nor with the last lesson
  <SmartBookingForm key="2" lastLesson={last} instructorId="i-dana" />,
  // @ts-expect-error -- an instructor without the time that was clicked
  <SmartBookingForm key="3" clicked={{ instructor }} />,
  // @ts-expect-error -- a clicked time is not a lesson that is moved
  <SmartBookingForm key="4" existingLesson={last} clicked={{ instructor, date: TUE, start: '10:00', end: '12:00' }} />,
  // @ts-expect-error -- and a lesson that is moved starts from itself
  <SmartBookingForm key="5" existingLesson={last} lastLesson={last} />,
];
