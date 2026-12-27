import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, cancelled, choose, details, done, INSTRUCTORS, mia, openForm, phoneBack, pick, press, searches, setOpen, settle, SLOTS, status, times, type } from '@/test/booking';
import { btw, hours, installSchool, lesson, money, removeSchool, row, school, sent, setWidth, TENANT_NOW, writes } from '@/test/studentsPage';
import type { Instructor, Lesson, Student } from '@/types';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

// It is Thursday, December 24, 9:15 at the school. The week after goes over New Year.
const PHONE = 375;
const LAPTOP = 1366;
const LEAVE = 'Leave without saving?';
const heading = (name: string | RegExp) => screen.getByRole('heading', { name });
const question = () => screen.queryByRole('dialog', { name: LEAVE });
const booked = () => sent('POST /lessons');
const form = () => screen.getByRole('dialog', { name: /a lesson/ });
const book = () => screen.getByRole('button', { name: 'Book lesson' });
const change = () => press('Change the lesson details');
const change2 = (wide: boolean) => (wide ? press(/^Lesson details/) : change());
const showTimes = async () => { await press('Show times'); await settle(); };
const toCheck = async (time: RegExp = /^10:00 AM/) => { await pick(time); await press('Continue'); await settle(); };
const days = () => within(screen.getByRole('group', { name: 'Days' })).getAllByRole('button').map((b) => b.getAttribute('aria-label') + ((b as HTMLButtonElement).disabled ? ' (disabled)' : ''));
const WEEK = [at('2026-12-29', '10:00'), at('2026-12-29', '10:00', 'ben'), at('2026-12-29', '13:30', 'ben'), at('2026-12-30', '17:00')];
/** Held back until `release`. */
const hold = (call: string, when: () => boolean = () => true) => {
  let release!: () => void;
  const until = new Promise<void>((ready) => (release = ready));
  school.holdWhen = (called) => (called === call && when() ? until : undefined);
  return () => act(async () => release());
};

beforeEach(() => {
  installSchool();
  school.instructors = INSTRUCTORS;
  setOpen(WEEK);
  setWidth(PHONE);
});
afterEach(() => {
  cleanup();
  removeSchool();
  document.documentElement.style.overflow = '';
});

describe('it opens on the open times', () => {
  it('with a student: one search at once, on the week of the first open time', async () => {
    await openForm({ preselectedStudent: mia() });
    expect(heading('Book Mia Minor')).toBeInTheDocument();
    expect(searches()).toEqual([{ studentId: 's-mia-minor', pickupZip: '92101', duration: 120, startDate: '2026-12-24', endDate: '2027-01-09' }]);
    expect(screen.getByText('Dec 27 to Jan 2, 2027')).toBeInTheDocument();
    expect(days()).toEqual([
      'Sunday, December 27, no open times (disabled)', 'Monday, December 28, no open times (disabled)', 'Tuesday, December 29, 2 open times', 'Wednesday, December 30, 1 open time',
      'Thursday, December 31, no open times (disabled)', 'Friday, January 1, no open times (disabled)', 'Saturday, January 2, no open times (disabled)',
    ]);
    expect(screen.getByRole('button', { name: /December 29/ })).toHaveAttribute('aria-pressed', 'true');
    expect(times()).toEqual(['10:00 AM, 2 instructors', '1:30 PM, Ben Ortiz']);
  });

  it('no request for a week nobody asked for: the week after next is the first one that costs anything', async () => {
    await openForm({ preselectedStudent: mia() });
    await press('The week after');
    await settle();
    expect(searches()).toHaveLength(1);
    await press('The week after');
    await settle();
    expect(searches().slice(1)).toEqual([expect.objectContaining({ startDate: '2027-01-10', endDate: '2027-01-16' })]);
    await press('The week before');
    await press('The week after');
    await settle();
    expect(searches()).toHaveLength(2);
  });

  it('no week that is over', async () => {
    await openForm({ preselectedStudent: mia() });
    await press('The week before');
    expect(screen.getByText('Dec 20 to 26')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'The week before' })).toBeDisabled();
    expect(screen.getByText('No open times, Dec 20 to 26.')).toBeInTheDocument();
  });

  it('nothing in two weeks: it says so, and looks eight weeks further on request', async () => {
    setOpen([at('2027-02-10', '09:00')]);
    await openForm({ preselectedStudent: mia() });
    expect(screen.getByText('No open times, Dec 24 to Jan 9, 2027.')).toBeInTheDocument();
    await press('Look further ahead');
    await settle();
    expect(searches()[1]).toMatchObject({ startDate: '2027-01-10', endDate: '2027-03-06' });
    expect(screen.getByText('Feb 7 to 13, 2027')).toBeInTheDocument();
    expect(times()).toEqual(['9:00 AM, Dana Kim']);
  });

  it('a missing ZIP is asked for first, in plain words, and nothing is searched until it is there', async () => {
    await openForm({ preselectedStudent: mia({ zipCode: null, addressLine1: null, city: null, state: null }) });
    expect(within(details()).getByText('There is no pickup address yet. Type one with a ZIP code, so we can find who is close.')).toBeInTheDocument();
    expect(searches()).toEqual([]);
    await showTimes();
    expect(searches()).toEqual([]);
    await press('Add the pickup address');
    await choose(/^Another place/);
    await type(screen.getByRole('textbox', { name: 'Address of the other place' }), '1 School Rd, San Diego');
    expect(within(details()).getByText(/has no ZIP code/)).toBeInTheDocument();
    await type(screen.getByRole('textbox', { name: 'Address of the other place' }), '1 School Rd, San Diego, CA 92102');
    expect(document.querySelector('[data-missing]')).toBeNull();
    await showTimes();
    expect(searches()).toEqual([expect.objectContaining({ pickupZip: '92102' })]);
    expect(document.body).not.toHaveTextContent(/zip code detected/i);
  });

  it('without the school date nothing is searched, and it can be asked for again', async () => {
    school.tenantNow = null;
    Object.assign(school, { error: 'failed', refreshSettings: vi.fn() });
    await openForm({ preselectedStudent: mia() });
    expect(screen.getByRole('alert')).toHaveTextContent('The school\'s own date didn\'t load.');
    expect(searches()).toEqual([]);
    Object.assign(school, { error: undefined, refreshSettings: undefined });
  });
});

describe('who the lesson is for', () => {
  const person = (over: object = {}) => ({ type: 'student', id: 's-mia-minor', name: 'Mia Minor', phone: '(619) 555-0100', email: 'mia@example.com', status: 'active', archivedAt: null, ...over });
  const box = () => screen.getByRole('textbox', { name: "Student's name, phone or email" });
  const search = async (text: string) => { await type(box(), text); await settle(450); await settle(); };

  it('asks the server, so a student past the first 100 is found too; then the times', async () => {
    school.rows = [mia() as never, ...Array.from({ length: 250 }, (_, i) => row(`Other ${i}`))];
    school.people = [person()];
    await openForm();
    expect(heading('Book a lesson')).toBeInTheDocument();
    await waitFor(() => expect(box()).toHaveFocus());
    await search('mia');
    await press(/^Mia Minor/);
    await settle();
    expect(heading('Book Mia Minor')).toBeInTheDocument();
    expect(times()).toHaveLength(2);
    // 250 students or 25: one for what was typed, one for the student, and one for what is still to book.
    expect(school.calls.filter(({ call }) => /^GET \/(students|search)/.test(call) && !call.includes('fee-flags')).map((c) => c.call)).toEqual(['GET /search/people', 'GET /students/s-mia-minor', 'GET /students/s-mia-minor']);
  });

  it('students only, and nobody who is archived; a phone number however it is typed', async () => {
    school.people = [person(), person({ id: 's-2', name: 'Old Minor', archivedAt: '2026-01-01' }), person({ type: 'guardian', id: 'g-1', name: 'Pat Minor' }), person({ id: 's-3', name: 'Tom Tall', phone: '(858) 555-0100' })];
    await openForm();
    await search('minor');
    expect(within(screen.getByRole('list', { name: 'Students' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mia Minor(619) 555-0100, mia@example.com', 'Tom Tall(858) 555-0100, mia@example.com']);
    await search('619.555.0100');
    expect(within(screen.getByRole('list', { name: 'Students' })).getAllByRole('button')).toHaveLength(1);
    expect(status()).toBe('1 student found');
  });

  it('by keyboard: down to a name, and up to the box again', async () => {
    school.people = [person(), person({ id: 's-3', name: 'Tom Tall' })];
    await openForm();
    await search('mi');
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: /^Mia Minor/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: /^Tom Tall/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(box()).toHaveFocus();
  });

  it('nobody found, and a search that failed, are said', async () => {
    await openForm();
    await search('zzz');
    expect(status()).toBe('No student matches');
    school.fail['GET /search/people'] = 500;
    await search('mia');
    expect(screen.getByRole('alert')).toHaveTextContent("The search didn't work.");
  });
});

describe('the times', () => {
  it('in the morning, the afternoon and the evening, by the limits of the server; nothing is left out', async () => {
    setOpen(['05:00', '11:59', '12:00', '16:59', '17:00', '21:30'].map((start) => at('2026-12-29', start)));
    await openForm({ preselectedStudent: mia() });
    const part = (name: string) => within(screen.getByRole('group', { name })).getAllByRole('button').map((b) => b.textContent);
    expect(part('Morning')).toEqual(['5:00 AMDana Kim', '11:59 AMDana Kim']);
    expect(part('Afternoon')).toEqual(['12:00 PMDana Kim', '4:59 PMDana Kim']);
    expect(part('Evening')).toEqual(['5:00 PMDana Kim', '9:30 PMDana Kim']);
  });

  it('one more day: its own times', async () => {
    await openForm({ preselectedStudent: mia() });
    await press(/December 30/);
    expect(times()).toEqual(['5:00 PM, Dana Kim']);
    expect(screen.getByRole('heading', { name: 'Wednesday, Dec 30' })).toBeInTheDocument();
  });

  it('while a week loads the last times stay, clearly busy, and can not be picked', async () => {
    setOpen([...WEEK, at('2027-01-12', '08:00')]);
    await openForm({ preselectedStudent: mia() });
    const release = hold(SLOTS);
    await press('The week after');
    await press('The week after');
    expect(screen.getByText('Jan 10 to 16, 2027')).toBeInTheDocument();
    expect(screen.getByTestId('times-busy')).toBeInTheDocument();
    expect(status()).toBe('Looking for open times');
    await release();
    await settle();
    expect(times()).toEqual(['8:00 AM, Dana Kim']);
    expect(screen.queryByTestId('times-busy')).toBeNull();
    expect(status()).toBe('1 open time, Jan 10 to 16, 2027');
  });

  it('an older answer that comes late never takes the place of a newer one', async () => {
    setOpen([...WEEK, at('2027-01-12', '08:00'), at('2027-01-19', '14:00')]);
    await openForm({ preselectedStudent: mia() });
    await press('The week after');
    // The first of the two is slow, the second is not.
    const release = hold(SLOTS, () => searches().slice(-1)[0].startDate === '2027-01-10');
    await press('The week after');
    await press('The week after');
    await settle();
    expect(times()).toEqual(['2:00 PM, Dana Kim']);
    await release();
    await settle();
    expect(screen.getByText('Jan 17 to 23, 2027')).toBeInTheDocument();
    expect(times()).toEqual(['2:00 PM, Dana Kim']);
  });

  it('a search that failed is said, with Try again', async () => {
    school.fail[SLOTS] = 500;
    await openForm({ preselectedStudent: mia() });
    expect(screen.getByRole('alert')).toHaveTextContent("The open times didn't load.");
    delete school.fail[SLOTS];
    await press('Try again');
    await settle();
    expect(times()).toHaveLength(2);
  });

  it('instructors who could not be checked are said', async () => {
    school.beside[SLOTS] = { failedInstructors: ['i-cleo'] };
    await openForm({ preselectedStudent: mia() });
    expect(screen.getByText("Couldn't check 1 instructor. These are the times of everyone else.")).toBeInTheDocument();
  });

  it('one instructor: a menu of the active ones, and the search is for them', async () => {
    school.instructors = [...INSTRUCTORS, { id: 'i-old', fullName: 'Olga Left', status: 'inactive' }];
    await openForm({ preselectedStudent: mia() });
    const menu = screen.getByRole('combobox', { name: 'Instructor' });
    expect(within(menu).getAllByRole('option').map((o) => o.textContent)).toEqual(['Any instructor', 'Dana Kim', 'Ben Ortiz', 'Cleo Park']);
    await type(menu, 'i-ben');
    await settle();
    expect(searches()[1]).toMatchObject({ instructorId: 'i-ben' });
    expect(times()).toEqual(['10:00 AM, Ben Ortiz', '1:30 PM, Ben Ortiz']);
    expect(searches()[0]).not.toHaveProperty('instructorId');
  });

  it('the arrow keys go through the times, and Tab stops once', async () => {
    await openForm({ preselectedStudent: mia() });
    const [ten, half] = [screen.getByRole('button', { name: /^10:00/ }), screen.getByRole('button', { name: /^1:30/ })];
    expect([ten.tabIndex, half.tabIndex]).toEqual([0, -1]);
    act(() => ten.focus());
    fireEvent.keyDown(ten, { key: 'ArrowRight' });
    expect(half).toHaveFocus();
    expect([ten.tabIndex, half.tabIndex]).toEqual([-1, 0]);
    fireEvent.keyDown(half, { key: 'Home' });
    expect(ten).toHaveFocus();
  });
});

describe('on a laptop', () => {
  beforeEach(() => setWidth(LAPTOP));

  it('a column for each day with times, the others are named; checking is beside it, with no step between', async () => {
    await openForm({ preselectedStudent: mia() });
    expect(screen.getByText('No open times on Sunday 27, Monday 28, Thursday 31, Friday 1 and Saturday 2')).toBeInTheDocument();
    await pick('Tuesday, December 29, 10:00 AM, 2 instructors');
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Tue, Dec 29, 10:00 AM' })).toBeInTheDocument();
    expect(times()).toContain('Tuesday, December 29, 10:00 AM, 2 instructors, picked');
    await act(async () => book().click());
    await settle();
    expect(booked()).toHaveLength(1);
  });

  it('one day without: "Sunday, Dec 27"', async () => {
    setOpen(['28', '29', '30', '31'].map((d) => at(`2026-12-${d}`, '10:00')).concat(at('2027-01-01', '10:00'), at('2027-01-02', '10:00')));
    await openForm({ preselectedStudent: mia() });
    expect(screen.getByText('No open times on Sunday, Dec 27')).toBeInTheDocument();
  });

  it('the arrow keys go to the day beside', async () => {
    await openForm({ preselectedStudent: mia() });
    const ten = screen.getByRole('button', { name: /December 29, 10:00/ });
    act(() => ten.focus());
    fireEvent.keyDown(ten, { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: /December 30, 5:00 PM/ })).toHaveFocus();
  });

  it('a smaller window while it is open: what was picked and typed stays', async () => {
    await openForm({ preselectedStudent: mia() });
    await pick(/December 29, 10:00/);
    await press('Add a note for the instructor');
    await type(screen.getByRole('textbox', { name: 'Note for the instructor' }), 'Gate code 12');
    act(() => setWidth(1024));
    await press('Continue');
    expect(screen.getByRole('textbox', { name: 'Note for the instructor' })).toHaveValue('Gate code 12');
  });
});

describe('the instructor', () => {
  it('everyone who is free then, in the server order, the first one chosen; the words are the server score', async () => {
    setOpen([at('2026-12-29', '10:00', 'cleo', { score: 85 }), at('2026-12-29', '10:00', 'dana', { score: 85 }), at('2026-12-29', '10:00', 'ben', { score: 50, outside: true })]);
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    expect(screen.getAllByRole('radio').map((r) => [r.closest('label')!.textContent, (r as HTMLInputElement).checked])).toEqual([
      ['Cleo ParkNearby', true], ['Dana KimNearby', false], ['Ben OrtizA bit further, outside usual area', false],
    ]);
    await choose(/^Ben Ortiz/);
    await act(async () => book().click());
    expect(booked()[0]).toMatchObject({ instructorId: 'i-ben' });
  });

  it('one: the name, and nothing to choose', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck(/^1:30 PM/);
    expect(screen.queryAllByRole('radio')).toEqual([]);
    expect(screen.getByText('Ben Ortiz')).toBeInTheDocument();
  });
});

describe('lesson details', () => {
  it('a home, a place of their own and the last one; the price and the number do not search again', async () => {
    const student = mia({ pickupAddressDifferentFromHome: true, pickupAddressLine1: 'Bayview High', pickupCity: 'San Diego', pickupState: 'CA', pickupZipCode: '92102' });
    school.lessons[student.id] = [lesson('2026-12-01', 'completed', { pickupAddress: '9 School Rd, San Diego, CA 92103' })];
    await openForm({ preselectedStudent: student });
    await change();
    expect(within(details()).getAllByRole('radio', { name: /Home|pickup place|last time|Another/ }).map((r) => r.closest('label')!.textContent)).toEqual([
      'Home342 Test Ave, San Diego', 'Usual pickup placeBayview High, San Diego', 'Same as last time9 School Rd, San Diego', 'Another placeType an address',
    ]);
    await press(/^More/);
    await type(screen.getByRole('spinbutton', { name: 'Price ($)' }), '99.5');
    await type(screen.getByRole('combobox', { name: 'Lesson number' }), '7');
    expect(within(details()).getByText(/driver education discount, it is taken off when the lesson is saved/)).toBeInTheDocument();
    await showTimes();
    expect(searches()).toHaveLength(1);
    await change();
    await choose(/^Same as last time/);
    await showTimes();
    expect(searches()).toHaveLength(2);
    expect(searches()[1]).toMatchObject({ pickupZip: '92103' });
  });

  it('another address without a ZIP: the one on file, never the one of the address before', async () => {
    await openForm({ preselectedStudent: mia(), prefilledPickupAddress: '9 School Rd, San Diego, CA 92102' });
    expect(searches()[0]).toMatchObject({ pickupZip: '92102' });
    await change();
    await choose(/^Another place/);
    await type(screen.getByRole('textbox', { name: 'Address of the other place' }), '10500 Main St, Poway');
    expect(details()).not.toHaveTextContent(/zip/i);
    await showTimes();
    expect(searches()[1]).toMatchObject({ pickupZip: '92101' });
  });

  it('the lesson number is the next one: a cancelled lesson does not count', async () => {
    const student = mia();
    school.lessons[student.id] = [lesson('2026-12-01', 'completed'), lesson('2026-12-02', 'cancelled'), lesson('2027-01-20', 'scheduled')];
    await openForm({ preselectedStudent: student });
    await toCheck();
    await act(async () => book().click());
    expect(booked()[0]).toMatchObject({ lessonNumber: 3 });
  });

  it('the picked time stays when it is still open', async () => {
    await openForm({ preselectedStudent: mia() });
    await pick(/^10:00/);
    await change();
    await choose('1 hour');
    await showTimes();
    expect(searches()[1]).toMatchObject({ duration: 60 });
    expect(times()[0]).toBe('10:00 AM, 2 instructors, picked');
    await press('Continue');
    await act(async () => book().click());
    expect(booked()[0]).toMatchObject({ duration: 60, startTime: '10:00:00', endTime: '11:00:00' });
  });

  it('when it is not open any more it is unpicked, and that is said', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    setOpen([at('2026-12-29', '13:30', 'ben')]);
    await change();
    await choose('1.5 hours');
    await showTimes();
    expect(screen.getByTestId('booking-notice')).toHaveTextContent("Tue, Dec 29, 10:00 AM isn't open any more. Pick another time.");
    expect(times()).toEqual(['1:30 PM, Ben Ortiz']);
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  });

  it('an instructor somebody chose, who is not free any more, is said', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    await choose(/^Ben Ortiz/);
    setOpen([at('2026-12-29', '10:00')]);
    await change();
    await choose('1 hour');
    await showTimes();
    expect(screen.getByTestId('booking-notice')).toHaveTextContent("Ben Ortiz isn't free then any more. Dana Kim is.");
  });

  it('a length of its own stays as a choice and is what is booked', async () => {
    await openForm({ preselectedStudent: mia(), prefilledDuration: '75.00' as never });
    expect(searches()[0].duration).toBe(75);
    await change();
    expect(within(details()).getByRole('radio', { name: '75 minutes' })).toBeChecked();
  });
});

describe('one kind of lesson (§119)', () => {
  it.each([PHONE, LAPTOP])('a new one, at %ipx: nothing to choose, and it is behind the wheel', async (width) => {
    setWidth(width);
    await openForm({ preselectedStudent: mia() });
    await change2(width === LAPTOP);
    expect(within(details()).getByRole('button', { name: /^More/ })).toHaveTextContent(/^MorePrice, lesson number$/);
    await press(/^More/);
    expect(details()).not.toHaveTextContent(/kind|wheel|road test|observation|classroom/i);
    await showTimes();
    await pick(/10:00 AM/);
    if (width === PHONE) await press('Continue');
    await act(async () => book().click());
    expect(booked()[0]).toMatchObject({ lessonType: 'behind_wheel', cost: 150 });
  });

  it.each([
    [PHONE, 'classroom', '2-hour classroom lesson'], [LAPTOP, 'classroom', '2-hour classroom lesson'],
    [PHONE, 'road_test_prep', '2-hour road test prep'], [LAPTOP, 'road_test_prep', '2-hour road test prep'],
  ])('moving an older one, at %ipx: %s is still said, and no kind is sent', async (width, lessonType, words) => {
    setWidth(width);
    await openForm(moving({ lessonType }));
    expect(form()).toHaveTextContent(`${words}, pickup at home`);
    await change2(width === LAPTOP);
    expect(within(details()).getByRole('button', { name: /^More/ })).toHaveTextContent(width === LAPTOP ? /^MorePrice$/ : /^MorePrice, note$/);
    await press(/^More/);
    expect(details()).not.toHaveTextContent(/kind|wheel|road test|observation|classroom/i);
    await showTimes();
    await pick(/10:00 AM/);
    await press('Move the lesson');
    expect(sent('PUT /lessons/l-2026-12-28')).toHaveLength(1);
    expect(sent('PUT /lessons/l-2026-12-28')[0]).not.toHaveProperty('lessonType');
  });
});

const moving = (over: object = {}, student: Student = mia()) => {
  const existingLesson = lesson('2026-12-28', 'scheduled', { studentId: student.id, instructorName: 'Dana Kim', pickupAddress: '342 Test Ave, San Diego, CA, 92101', ...over }) as unknown as Lesson;
  return {
    preselectedStudent: student, existingLesson, prefilledInstructorId: existingLesson.instructorId, prefilledDuration: Number(existingLesson.duration),
    prefilledPickupAddress: existingLesson.pickupAddress ?? undefined,
  };
};

describe('check and book', () => {
  it('the permit is a warning only', async () => {
    await openForm({ preselectedStudent: mia({ learnerPermitExpiration: '2026-12-28T00:00:00.000Z' }) });
    await toCheck();
    expect(form()).toHaveTextContent('Permit expires Dec 28, before this lesson');
    await act(async () => book().click());
    expect(booked()).toHaveLength(1);
  });

  it.each([['2026-12-29T00:00:00.000Z'], ['2026-12-30T00:00:00.000Z'], [null]])('a permit until %s: nothing is said for a lesson on December 29', async (learnerPermitExpiration) => {
    await openForm({ preselectedStudent: mia({ learnerPermitExpiration }) });
    await toCheck();
    expect(form()).not.toHaveTextContent(/permit/i);
  });

  it('an unpaid fee and a lesson that is not paid are notes; the button has no price', async () => {
    const student = mia({ hasOutstandingFee: true, outstandingFeeAmount: '50.00' });
    school.rows = [student as never];
    school.answers['GET /enrollments/btw-1/payment-status'] = { covered: false, hasPaymentArrangement: false };
    await openForm({ preselectedStudent: student });
    await toCheck();
    expect(form()).toHaveTextContent('Unpaid fee, $50.00Collected separately. You can still book.');
    expect(form()).toHaveTextContent('Not paid yetYou can still book it.');
    expect(book()).toHaveTextContent(/^Book lesson$/);
    await press('Take a payment');
    expect(screen.getByRole('dialog', { name: /payment/i })).toBeInTheDocument();
  });

  it('the note says where it is shown', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    expect(screen.getByRole('textbox', { name: 'Note for the instructor' })).toHaveAccessibleDescription(/calendar/);
  });

  it('a double tap books once; nothing closes it meanwhile', async () => {
    const release = hold('POST /lessons');
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    await act(async () => { book().click(); book().click(); });
    await phoneBack();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(heading('Check and book')).toBeInTheDocument();
    await release();
    expect(await screen.findByText('Lesson booked')).toBeInTheDocument();
    expect(booked()).toHaveLength(1);
  });

  it('any other failure is said beside the button, and it can be pressed again', async () => {
    school.fail['POST /lessons'] = 500;
    school.failWith = { error: 'Internal server error' };
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    await act(async () => book().click());
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('The lesson was not booked. Try again.');
    expect(screen.getByRole('alert')).toHaveFocus();
    delete school.fail['POST /lessons'];
    await act(async () => book().click());
    expect(await screen.findByText('Lesson booked')).toBeInTheDocument();
  });
});

describe('the server refuses a time', () => {
  const TAKEN = 'Nothing was booked. That time was just taken. Pick another one.';
  const NO_CAR = 'Nothing was booked. No car is free at that time. Pick another time.';
  const refusal = () => screen.queryByTestId('booking-refusal');
  /** What is read out at once: every text it has been, in order. */
  let readOut: string[];
  let scrolled: Element[];
  const refuse = (conflictType = 'vehicle_busy', call = 'POST /lessons') => {
    school.fail[call] = 409;
    school.failWith = { conflictType, error: 'Scheduling conflict: Vehicle is already assigned to another lesson' };
  };
  const accept = (call = 'POST /lessons') => { delete school.fail[call]; };
  const send = async (name = 'Book lesson') => { await act(async () => screen.getByRole('button', { name }).click()); await settle(); await settle(); };
  /** From here on: every change of the live region. One that comes with its text already in it is not read out. */
  let listener: MutationObserver | undefined;
  const listen = () => {
    expect(screen.getByTestId('booking-refusal-said')).toBeEmptyDOMElement();
    listener = new MutationObserver((changes) => {
      for (const { target } of changes) {
        const el = target instanceof Element ? target : target.parentElement;
        if (el?.getAttribute('data-testid') === 'booking-refusal-said' && el.textContent) readOut.push(el.textContent);
      }
    });
    listener.observe(document.body, { childList: true, characterData: true, subtree: true });
  };
  const scroll = Element.prototype.scrollIntoView;
  beforeEach(() => {
    readOut = [];
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
  });
  afterEach(() => {
    listener?.disconnect();
    Element.prototype.scrollIntoView = scroll;
  });

  it.each([PHONE, LAPTOP])('no car, at %ipx: the time is gone although the search still finds it, the rest is as it was, and it does not loop', async (width) => {
    setWidth(width);
    const wide = width === LAPTOP;
    setOpen([at('2026-12-29', '10:00'), at('2026-12-29', '13:30'), at('2026-12-30', '17:00')]);
    await openForm({ preselectedStudent: mia() });
    await change2(wide);
    await choose('1.5 hours');
    await showTimes();
    await pick(/10:00 AM/);
    if (wide) await press('Add a note for the instructor');
    else { await press('Continue'); await settle(); }
    await type(screen.getByRole('textbox', { name: 'Note for the instructor' }), 'Gate code 12');
    refuse();
    listen();
    await send();
    expect(refusal()).toHaveTextContent(new RegExp(`^${NO_CAR}$`));
    expect(refusal()).toHaveClass('bg-status-warning-bg', 'text-status-warning-text');
    expect(scrolled).toContain(refusal());
    expect(readOut).toEqual([NO_CAR]);
    // The search was asked again, and still has it.
    expect(searches().pop()).toMatchObject({ duration: 90 });
    expect(times().filter((t) => t!.includes('10:00 AM'))).toEqual([]);
    expect(times().some((t) => t!.includes('1:30 PM'))).toBe(true);
    // Directly under the header.
    const header = heading(/^Book Mia Minor/);
    expect(header.compareDocumentPosition(refusal()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const between = wide ? screen.getByRole('button', { name: 'The week after' }) : screen.getByRole('button', { name: 'Change the lesson details' });
    expect(refusal()!.compareDocumentPosition(between) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // It stays through anything but a new time, and is not read out again.
    await press('The week after');
    await settle();
    await press('The week before');
    await settle();
    expect(refusal()).toBeInTheDocument();
    expect(readOut).toHaveLength(1);
    accept();
    await pick(/1:30 PM/);
    expect(refusal()).toBeNull();
    if (!wide) { await press('Continue'); await settle(); }
    expect(screen.getByRole('textbox', { name: 'Note for the instructor' })).toHaveValue('Gate code 12');
    await send();
    expect(booked().map((b) => [b.startTime, b.duration, b.notes])).toEqual([['10:00:00', 90, 'Gate code 12'], ['13:30:00', 90, 'Gate code 12']]);
  });

  it.each([
    ['vehicle_busy', NO_CAR],
    ...['instructor_busy', 'student_busy', 'capacity_reached', 'buffer_violation'].map((type) => [type, TAKEN]),
    ['time_off', 'Nothing was booked. The instructor has time off during this period. Please choose a different time slot.'],
    ['student_daily_limit', 'Nothing was booked. This student has reached their maximum number of lessons for this day. Please choose a different day.'],
  ])('%s: the right words', async (type, words) => {
    await openForm({ preselectedStudent: mia() });
    await toCheck(/^1:30 PM/);
    refuse(type);
    await send();
    expect(refusal()).toHaveTextContent(words);
    expect(times()).toEqual(['10:00 AM, 2 instructors']);
  });

  it('somebody else is free then: the time stays with only them', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    refuse('instructor_busy');
    await send();
    expect(times()).toEqual(['10:00 AM, Ben Ortiz', '1:30 PM, Ben Ortiz']);
    await toCheck();
    await send();
    expect(booked().map((b) => b.instructorId)).toEqual(['i-dana', 'i-ben']);
    expect(times()).toEqual(['1:30 PM, Ben Ortiz']);
    expect(refusal()).toHaveTextContent(TAKEN);
  });

  it.each([['a day of this week', '2026-12-31', 'Thursday, Dec 31'], ['a later week', '2027-01-07', 'Thursday, Jan 7'], ['further than it had looked', '2027-01-28', 'Thursday, Jan 28']])(
    'nothing left that day: the next open day, %s, and it is named',
    async (_name, next, words) => {
      setOpen([at('2026-12-28', '09:00'), at('2026-12-29', '10:00'), at(next, '11:00')]);
      await openForm({ preselectedStudent: mia() });
      await press(/^Tuesday, December 29/);
      await toCheck();
      refuse();
      listen();
      await send();
      expect(refusal()).toHaveTextContent(`${NO_CAR} The next open day is ${words}.`);
      expect(times()).toEqual(['11:00 AM, Dana Kim']);
      expect(days().find((d) => d.startsWith(words.split(',')[0]))).toContain('1 open time');
      expect(readOut).toEqual([`${NO_CAR} The next open day is ${words}.`]);
    }
  );

  it('nothing left at all: it says so, and asks the server only once more', async () => {
    setOpen([at('2026-12-29', '10:00')]);
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    refuse();
    await send();
    expect(refusal()).toHaveTextContent(new RegExp(`^${NO_CAR}$`));
    expect(form()).toHaveTextContent('No open times');
    expect(searches()).toHaveLength(3);
  });

  it('another length or pickup makes it available again', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    refuse();
    await send();
    expect(times()[0]).toBe('10:00 AM, Ben Ortiz');
    await change();
    await choose('1 hour');
    await showTimes();
    expect(times()[0]).toBe('10:00 AM, 2 instructors');
    await toCheck();
    await send();
    expect(times()[0]).toBe('10:00 AM, Ben Ortiz');
    await change();
    await choose(/^Another place/);
    await type(screen.getByRole('textbox', { name: 'Address of the other place' }), '9 School Rd, San Diego, CA 92102');
    await showTimes();
    expect(times()[0]).toBe('10:00 AM, 2 instructors');
  });

  it('another student too', async () => {
    school.rows = [mia() as never, row('Ana Adult', { addressLine1: '1 Test St', city: 'San Diego', state: 'CA', zipCode: '92101' }) as never];
    school.people = ['Mia Minor', 'Ana Adult'].map((name) => ({ type: 'student', id: `s-${name.toLowerCase().replace(' ', '-')}`, name, phone: null, email: null, status: 'active', archivedAt: null }));
    await openForm();
    const who = async (typed: string, name: RegExp) => {
      await type(screen.getByRole('textbox'), typed);
      await settle(450);
      await settle();
      await press(name);
      await settle();
    };
    await who('mia', /^Mia Minor/);
    await toCheck();
    refuse();
    await send();
    expect(times()[0]).toBe('10:00 AM, Ben Ortiz');
    await press('Back');
    await who('ana', /^Ana Adult/);
    expect(times()[0]).toBe('10:00 AM, 2 instructors');
  });

  it('the new search fails too: Try again, and another time can still be booked, once', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    refuse('instructor_busy');
    school.fail[SLOTS] = 500;
    listen();
    await send();
    expect(refusal()).toHaveTextContent(TAKEN);
    expect(readOut).toEqual([TAKEN]);
    expect(times()).toEqual([]);
    accept();
    delete school.fail[SLOTS];
    await press('Try again');
    await settle();
    await toCheck();
    await act(async () => { book().click(); book().click(); });
    expect(await screen.findByText('Lesson booked')).toBeInTheDocument();
    expect(booked().map((b) => b.instructorId)).toEqual(['i-dana', 'i-ben']);
  });

  it.each([PHONE, LAPTOP])('moving, at %ipx: "The lesson was not moved.", and the same rules', async (width) => {
    setWidth(width);
    await openForm(moving());
    await pick(/10:00 AM/);
    refuse('vehicle_busy', 'PUT /lessons/l-2026-12-28');
    listen();
    await send('Move the lesson');
    // Dana had only that time.
    expect(refusal()).toHaveTextContent(/^The lesson was not moved\. No car is free at that time\. Pick another time\. The next open day is Wednesday, Dec 30\.$/);
    expect(readOut).toHaveLength(1);
    expect(scrolled).toContain(refusal());
    expect(times()).toEqual([expect.stringMatching(/5:00 PM/)]);
    expect(done).not.toHaveBeenCalled();
  });

  it.each([PHONE, LAPTOP])('a time clicked on the calendar, at %ipx: the open times of that day, without it', async (width) => {
    setWidth(width);
    setOpen([at('2026-12-30', '13:15', 'ben'), at('2026-12-30', '15:00', 'ben')]);
    await openForm({
      preselectedStudent: mia(), preselectedInstructor: { id: 'i-ben', fullName: 'Ben Ortiz' } as Instructor, preselectedDate: new Date(2026, 11, 30), preselectedTime: { start: '13:15', end: '14:30' }, prefilledDuration: 75,
    });
    refuse('outside_working_hours');
    listen();
    await send();
    expect(refusal()).toHaveTextContent("Nothing was booked. This time is outside the instructor's available hours. Please choose a different time slot.");
    expect(readOut).toHaveLength(1);
    expect(times()).toEqual([expect.stringMatching(/3:00 PM/)]);
  });
});

describe('booked', () => {
  /** The server's answer once the lesson is booked. */
  const bookThen = async (student: ReturnType<typeof mia>, after: ReturnType<typeof hours>) => {
    await toCheck();
    school.rows = [{ ...student, ...after } as never];
    await act(async () => book().click());
    await settle();
  };

  it('when, who and where, and what is still to book, as the server says it', async () => {
    const student = mia(hours(3, 12, 3, { booked: 2 }));
    school.rows = [student as never];
    await openForm({ preselectedStudent: student });
    await settle();
    expect(form()).toHaveTextContent('4 lessons left, 7 hours');
    await bookThen(student, hours(3, 12, 3, { booked: 4 }));
    expect(form()).toHaveTextContent('Mia Minor, 3 lessons left to book, 5 hours');
    expect(form()).toHaveTextContent('WhenTue, Dec 29, 10:00 AMInstructorDana KimPickupHome');
    expect(screen.getByRole('heading', { name: 'Lesson booked' })).toHaveFocus();
    school.after = {};
    await press('Done');
    expect(done).toHaveBeenCalledTimes(1);
    expect(question()).toBeNull();
  });

  it("the last one: all of the student's own hours are booked", async () => {
    const student = mia(hours(4, 10, 2, { booked: 4 }));
    school.rows = [student as never];
    await openForm({ preselectedStudent: student });
    await settle();
    expect(form()).toHaveTextContent('1 lesson left, 2 hours');
    await bookThen(student, hours(4, 10, 2, { booked: 6 }));
    expect(form()).toHaveTextContent('Mia Minor, all 10 hours are booked');
  });

  it('the hours are the server\'s, not those of the page the form was opened from', async () => {
    school.rows = [mia(hours(5, 6, 3)) as never];
    await openForm({ preselectedStudent: mia(hours(3, 6, 3)) });
    await settle();
    expect(form()).toHaveTextContent('1 lesson left, 1 hour');
  });

  it('an older classroom lesson is none of the lessons a new one is numbered after (§121)', async () => {
    const student = mia(hours(4, 6, 2));
    school.lessons[student.id] = [
      lesson('2026-12-01', 'completed'), lesson('2026-12-02', 'completed'), lesson('2026-12-03', 'completed', { lessonType: 'classroom' }), lesson('2027-01-20', 'scheduled', { lessonType: 'road_test_prep' }),
    ];
    await openForm({ preselectedStudent: student });
    await toCheck();
    await act(async () => book().click());
    await settle();
    expect(booked()[0]).toMatchObject({ lessonNumber: 3 });
  });

  it('the server no longer answers: nothing is said about what is left', async () => {
    const student = mia(hours(3, 6, 3));
    school.rows = [student as never];
    await openForm({ preselectedStudent: student });
    await toCheck();
    school.fail[`GET /students/${student.id}`] = 500;
    await act(async () => book().click());
    await settle();
    expect(screen.getByRole('heading', { name: 'Lesson booked' })).toBeInTheDocument();
    expect(form()).not.toHaveTextContent(/left|are booked/);
  });

  it('an adult has no fixed number: nothing is said', async () => {
    await openForm({ preselectedStudent: mia({ ...btw(1, 3, 'lessons'), dateOfBirth: '1990-01-01T00:00:00.000Z' }) });
    await settle();
    expect(form()).not.toHaveTextContent(/left/);
  });

  it('another one: the same student and details, on times after the one just booked', async () => {
    setOpen([...WEEK, at('2027-01-05', '08:00')]);
    await openForm({ preselectedStudent: mia(), prefilledDuration: 90, prefilledInstructorId: 'i-dana' });
    await toCheck();
    await type(screen.getByRole('textbox', { name: 'Note for the instructor' }), 'Only this time');
    await act(async () => book().click());
    await settle();
    await press('Book another lesson');
    await settle();
    expect(searches()[1]).toMatchObject({ duration: 90, instructorId: 'i-dana', startDate: '2026-12-27' });
    // December 30 is the first one after December 29.
    expect(times()).toEqual(['5:00 PM, Dana Kim']);
    await toCheck(/^5:00/);
    expect(screen.getByRole('textbox', { name: 'Note for the instructor' })).toHaveValue('');
    await act(async () => book().click());
    expect(booked()).toHaveLength(2);
  });
});

describe('moving', () => {
  it('what is booked now, the same times, one button, nothing about money owed', async () => {
    const student = mia({ hasOutstandingFee: true, outstandingFeeAmount: '50', balance: money({ owed: 50 }), learnerPermitExpiration: '2026-12-20' });
    school.rows = [student as never];
    school.answers['GET /enrollments/btw-1/payment-status'] = { covered: false, hasPaymentArrangement: false };
    await openForm(moving({}, student));
    expect(heading('Move a lesson')).toBeInTheDocument();
    expect(form()).toHaveTextContent('Now bookedMon, Dec 28, 9:00 AMDana Kim, home');
    expect(searches()[0]).toMatchObject({ excludeLessonId: 'l-2026-12-28', instructorId: 'i-dana' });
    await type(screen.getByRole('combobox', { name: 'Instructor' }), '');
    await settle();
    await pick(/^10:00/);
    expect(form()).toHaveTextContent('Permit expired Dec 20');
    const [, who] = screen.getAllByRole('combobox', { name: 'Instructor' });
    expect(within(who).getAllByRole('option').map((o) => o.textContent)).toEqual(['Dana Kim, closest', 'Ben Ortiz, nearby']);
    expect(form()).not.toHaveTextContent(/unpaid|not paid|payment/i);
    const move = screen.getByRole('button', { name: 'Move the lesson' });
    await act(async () => { move.click(); move.click(); });
    expect(sent('PUT /lessons/l-2026-12-28')).toHaveLength(1);
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(writes().filter((w) => w === 'POST /lessons')).toEqual([]);
  });

  describe.each([PHONE, LAPTOP])('the price, at %ipx (§119)', (width) => {
    const box = () => screen.getByRole('spinbutton', { name: 'Price ($)' });
    const openMore = async () => { await change2(width === LAPTOP); await press(/^More/); };
    const leave = () => act(async () => { fireEvent.blur(box()); });
    const move = async () => { await press('Move the lesson'); return sent('PUT /lessons/l-2026-12-28')[0]; };
    beforeEach(async () => {
      setWidth(width);
      await openForm(moving({ cost: '70.00' }));
    });

    it('is the lesson\'s own, not the school\'s: nothing is said and nothing is sent, also with another length, pickup and instructor', async () => {
      await openMore();
      expect(box()).toHaveValue(70);
      await choose('1 hour');
      await choose(/^Another place/);
      await type(screen.getByRole('textbox', { name: 'Address of the other place' }), '9 School Rd, San Diego, CA 92102');
      expect(box()).toHaveValue(70);
      await showTimes();
      await type(screen.getAllByRole('combobox', { name: 'Instructor' })[0], 'i-ben');
      await settle();
      await pick(/10:00 AM/);
      expect(form()).not.toHaveTextContent(/The price will be/);
      const body = await move();
      expect(body).toMatchObject({ duration: 60, instructorId: 'i-ben', pickupAddress: '9 School Rd, San Diego, CA 92102' });
      expect(body).not.toHaveProperty('cost');
    });

    it('typed: it is said and sent', async () => {
      await openMore();
      await type(box(), '150');
      await showTimes();
      await pick(/10:00 AM/);
      expect(form()).toHaveTextContent('The price will be $150.00. It is $70.00 now.');
      expect(await move()).toMatchObject({ cost: 150 });
    });

    it('typed and put back: nothing is said and nothing is sent', async () => {
      await openMore();
      await type(box(), '80');
      await showTimes();
      await pick(/10:00 AM/);
      await press('Change the price');
      expect(box()).toHaveValue(80);
      await type(box(), '70.00');
      await showTimes();
      expect(form()).not.toHaveTextContent(/The price will be/);
      expect(await move()).not.toHaveProperty('cost');
    });

    it('emptied: not changed, and the old price is there again when the box is left', async () => {
      await openMore();
      await type(box(), '80');
      await type(box(), '');
      expect(box()).toHaveValue(null);
      await leave();
      expect(box()).toHaveValue(70);
      await type(box(), '');
      // Shut without leaving the box.
      await showTimes();
      await pick(/10:00 AM/);
      expect(form()).not.toHaveTextContent(/The price will be/);
      await openMore();
      expect(box()).toHaveValue(70);
      await showTimes();
      expect(await move()).not.toHaveProperty('cost');
    });

    it('0 is a price: it is said and sent', async () => {
      await openMore();
      await type(box(), '0');
      await leave();
      expect(box()).toHaveValue(0);
      await showTimes();
      await pick(/10:00 AM/);
      expect(form()).toHaveTextContent('The price will be $0.00. It is $70.00 now.');
      expect(await move()).toMatchObject({ cost: 0 });
    });

    it('typed is something to lose; put back is not', async () => {
      await openMore();
      await type(box(), '80');
      await showTimes();
      await press('Close');
      expect(question()).toBeInTheDocument();
      await press('Keep editing');
      await openMore();
      await type(box(), '70');
      await showTimes();
      await press('Close');
      expect(cancelled).toHaveBeenCalledTimes(1);
    });
  });

  it('its instructor has left: everyone is shown, and that is said', async () => {
    school.instructors = [{ ...INSTRUCTORS[0], status: 'inactive' }, INSTRUCTORS[1]];
    await openForm(moving());
    expect(searches()).toHaveLength(1);
    expect(searches()[0].instructorId).toBeUndefined();
    expect(form()).toHaveTextContent("Dana Kim isn't teaching at the moment. These are everyone's times.");
  });
});

describe('a time that was clicked', () => {
  const clicked = { preselectedInstructor: { id: 'i-ben', fullName: 'Ben Ortiz' } as Instructor, preselectedDate: new Date(2026, 11, 30), preselectedTime: { start: '13:15', end: '14:30' }, prefilledDuration: 75 };

  it.each([PHONE, LAPTOP])('at %ipx: straight to checking, with no search', async (width) => {
    setWidth(width);
    await openForm({ ...clicked, preselectedStudent: mia() });
    expect(heading('Check and book')).toBeInTheDocument();
    expect(form()).toHaveTextContent('Wed, Dec 30, 1:15 PM');
    expect(searches()).toEqual([]);
    await act(async () => book().click());
    expect(booked()[0]).toMatchObject({ instructorId: 'i-ben', date: '2026-12-30', startTime: '13:15:00', endTime: '14:30:00', duration: 75 });
    expect(await screen.findByText('Lesson booked')).toBeInTheDocument();
  });

  it('"Find another time" goes to the week of that day', async () => {
    setOpen([...WEEK, at('2027-01-12', '08:00', 'ben')]);
    await openForm({ ...clicked, preselectedDate: new Date(2027, 0, 13), preselectedStudent: mia() });
    await press('Find another time');
    await settle();
    expect(searches()).toEqual([expect.objectContaining({ startDate: '2027-01-10', endDate: '2027-01-16', instructorId: 'i-ben', duration: 75 })]);
    expect(times()).toEqual(['8:00 AM, Ben Ortiz']);
  });

  it('without a student: who first, then checking', async () => {
    school.rows = [mia() as never];
    school.people = [{ type: 'student', id: 's-mia-minor', name: 'Mia Minor', phone: null, email: null, status: 'active', archivedAt: null }];
    await openForm(clicked);
    await type(screen.getByRole('textbox'), 'mia');
    await settle(450);
    await settle();
    await press(/^Mia Minor/);
    await settle();
    expect(heading('Check and book')).toBeInTheDocument();
    expect(searches()).toEqual([]);
    await phoneBack();
    expect(screen.getByText('Who is the lesson for?')).toBeInTheDocument();
  });
});

describe('nothing is lost', () => {
  it('Back: the details, then checking, then the times, then it asks', async () => {
    await openForm({ preselectedStudent: mia() });
    await toCheck();
    await type(screen.getByRole('textbox', { name: 'Note for the instructor' }), 'Gate code 12');
    await change();
    await settle();
    await phoneBack();
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Lesson details' })).toBeNull();
    expect(heading('Check and book')).toBeInTheDocument();
    await phoneBack();
    await settle();
    expect(times()[0]).toMatch(/picked$/);
    await phoneBack();
    await settle();
    expect(question()).toBeInTheDocument();
    await press('Keep editing');
    await press('Continue');
    expect(screen.getByRole('textbox', { name: 'Note for the instructor' })).toHaveValue('Gate code 12');
  });

  it.each(['X', 'Escape', 'Back'])('untouched: %s closes at once', async (way) => {
    await openForm({ preselectedStudent: mia() });
    if (way === 'X') await press('Close');
    else if (way === 'Back') await phoneBack();
    else fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await settle();
    expect(question()).toBeNull();
    expect(cancelled).toHaveBeenCalledTimes(1);
  });

  it('a picked time is something to lose; Escape shuts the details first', async () => {
    await openForm({ preselectedStudent: mia() });
    await pick(/^10:00/);
    await change();
    await settle();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Lesson details' })).toBeNull();
    expect(question()).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await settle();
    expect(question()).toBeInTheDocument();
  });

  it('a reload with something picked is asked about by the browser; without, it is not', async () => {
    const warned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await openForm({ preselectedStudent: mia() });
    expect(warned()).toBe(false);
    await pick(/^10:00/);
    expect(warned()).toBe(true);
  });
});

describe('the clocks', () => {
  it.each([
    ['go forward', '2027-03-13', 'Mar 14 to 20, 2027', '2027-03-14'],
    ['go back', '2027-11-06', 'Nov 7 to 13, 2027', '2027-11-07'],
  ])('the week they %s is one week like any other', async (_, today, title, sunday) => {
    school.tenantNow = { ...TENANT_NOW, today };
    setOpen([at(sunday, '10:00'), at(sunday, '13:00')]);
    await openForm({ preselectedStudent: mia() });
    expect(document.body).toHaveTextContent(title.replace(', 2027', ''));
    expect(times()).toEqual(['10:00 AM, Dana Kim', '1:00 PM, Dana Kim']);
    await toCheck();
    await act(async () => book().click());
    expect(booked()[0]).toMatchObject({ date: sunday, startTime: '10:00:00', endTime: '12:00:00' });
  });

  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/New_York'])('a browser in %s shows and books the same', async (zone) => {
    const before = process.env.TZ;
    process.env.TZ = zone;
    try {
      await openForm({ preselectedStudent: mia() });
      expect(searches()[0]).toMatchObject({ startDate: '2026-12-24', endDate: '2027-01-09' });
      expect(times()).toEqual(['10:00 AM, 2 instructors', '1:30 PM, Ben Ortiz']);
      await toCheck();
      await act(async () => book().click());
      expect(booked()[0]).toMatchObject({ date: '2026-12-29', startTime: '10:00:00', endTime: '12:00:00' });
    } finally {
      process.env.TZ = before;
    }
  });
});

