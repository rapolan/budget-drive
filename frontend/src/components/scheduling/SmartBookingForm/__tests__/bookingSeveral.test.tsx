import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, choose, daySearches, details, INSTRUCTORS, mia, openForm, phoneBack, pick, press, searches, setOpen, settle, status, times, type } from '@/test/booking';
import { btw, hours, installSchool, lesson, numbersForSeveral, removeSchool, row, school, sent, setWidth, writes } from '@/test/studentsPage';

/** Several lessons at once, with one payment (docs/ARCHITECTURE.md §128), over the fake school. */
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const PHONE = 375;
const LAPTOP = 1366;
const BOTH = [PHONE, LAPTOP];
const NUMBERS = 'GET /enrollments/btw-1/payment-status';
const SEVERAL = 'POST /lessons/several';
const LESSONS = 'GET /lessons/student/s-mia-minor';
const NEITHER = 'Nothing was booked and no payment was recorded.';
const LOST = 'No answer came back. It may have been booked.';
const HOME = '342 Test Ave, San Diego, CA, 92101';

let wide = false;
const form = () => screen.getByRole('dialog', { name: /a lesson/ });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const has = (name: string | RegExp) => screen.queryByRole('button', { name }) !== null;
const click = async (name: string | RegExp) => { await act(async () => button(name).click()); await settle(); await settle(); };
const several = () => sent(SEVERAL);
const rows = () => within(screen.getByRole('list', { name: 'Lessons' })).getAllByRole('listitem').map((li) => li.textContent);
const amounts = () => within(screen.getByRole('radiogroup', { name: 'Amount' })).getAllByRole('radio').map((r) => `${r.closest('label')!.textContent}${(r as HTMLInputElement).checked ? ' (chosen)' : ''}`);
const lastAsked = () => school.calls.filter((c) => c.call === NUMBERS).slice(-1)[0].query;
const count = (call: string) => school.calls.filter((c) => c.call === call).length;
const panel = () => screen.getByRole('dialog', { name: /^Lesson \d/ });
const paymentOf = (id: string, over: object = {}) => ({ id, amount: '300.00', paymentMethod: 'zelle', status: 'confirmed', ...over });

/** On a phone its day comes first. */
const press_ = async (day: RegExp, time: RegExp) => {
  if (!wide) await press(day);
  await pick(wide ? new RegExp(`${day.source}.*${time.source}`) : time);
};
/** One that others could teach as well: it asks first (§130). */
const takeOff = async (day: RegExp, time: RegExp) => { await press_(day, time); await press('Remove this lesson'); await settle(); };
const TUE = /December 29/;
const WED = /December 30/;
const THU = /December 31/;
const pickTwo = async () => { await press_(TUE, /10:00 AM/); await press_(THU, /11:00 AM/); };
const toCheck = async () => { if (!wide) { await press('Continue'); await settle(); } };
const open = (student = mia(hours(0, 6, 3)), props = {}) => {
  school.rows = [student as never];
  return openForm({ preselectedStudent: student, ...props });
};
const ready = async (student?: ReturnType<typeof mia>) => { await open(student); await pickTwo(); await toCheck(); await settle(); };
const answer = (over: object = {}) => {
  school.answers[SEVERAL] = ({ body }: { body: { lessons: object[]; payment?: { amount: number; paymentMethod: string } } }) => ({
    lessons: body.lessons.map((l, i) => ({ id: `l-new-${i + 1}`, ...l })), leftOut: [],
    payment: body.payment ? { id: 'p-new', amount: body.payment.amount, paymentMethod: body.payment.paymentMethod } : null,
    balance: { owed: 0, credit: 0 }, keptAsCredit: 0, ...over,
  });
};
const taken = (conflictType = 'instructor_busy') => ({ date: '2026-12-31', startTime: '11:00:00', instructorId: 'i-dana', conflictType, conflicts: [] });

const WEEK = [
  at('2026-12-29', '10:00'), at('2026-12-29', '10:00', 'ben'), at('2026-12-29', '11:00'), at('2026-12-29', '14:00', 'ben'),
  at('2026-12-30', '17:00'), at('2026-12-31', '11:00'), at('2027-01-05', '09:00'), at('2027-01-06', '09:00'),
];

beforeEach(() => {
  installSchool();
  school.instructors = INSTRUCTORS;
  setOpen(WEEK);
  setWidth(PHONE);
  wide = false;
  answer();
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
  document.documentElement.style.overflow = '';
});
const at_ = (width: number) => { wide = width === LAPTOP; setWidth(width); };

describe.each(BOTH)('picking times, at %ipx', (width) => {
  beforeEach(() => at_(width));

  it('numbered by date, not by the order of pressing; pressed again it is taken off, and picks stay in another week', async () => {
    await open();
    expect(form()).toHaveTextContent('3 lessons left. Pick one time or more.');
    await press_(THU, /11:00 AM/);
    expect(times().find((t) => /11:00 AM.*picked/.test(t!))).toMatch(/, picked, lesson 1, Dana Kim$/);
    await press_(TUE, /10:00 AM/);
    expect(times().find((t) => /10:00 AM/.test(t!))).toMatch(/picked, lesson 1, Dana Kim$/);
    if (!wide) await press(THU);
    expect(times().find((t) => /picked, lesson 2/.test(t!))).toMatch(/11:00 AM, picked, lesson 2, Dana Kim/);
    await press('The week after');
    await settle();
    await press_(/January 5/, /9:00 AM/);
    expect(times().find((t) => /9:00 AM/.test(t!))).toMatch(/picked, lesson 3, Dana Kim$/);
    await press('The week before');
    await settle();
    await takeOff(TUE, /10:00 AM/);
    expect(times().find((t) => /10:00 AM/.test(t!))).toMatch(/2 instructors$/);
    if (!wide) await press(THU);
    expect(times().find((t) => /11:00 AM.*picked/.test(t!))).toMatch(/picked, lesson 1, Dana Kim$/);
  });

  it('three at once (§129); one more says why and changes nothing', async () => {
    await open(mia(hours(2, 6, 1)));
    await pickTwo();
    await press_(WED, /5:00 PM/);
    await press_(TUE, /2:00 PM/);
    expect(times().filter((t) => /2:00 PM/.test(t!))[0]).not.toMatch(/picked/);
    expect(form()).toHaveTextContent('Three lessons at once.');
    expect(status()).toContain('Three lessons at once.');
    if (!wide) expect(screen.getByTestId('booking-bar')).toHaveTextContent('3 lessons picked');
    // Taking one off makes room.
    await takeOff(TUE, /10:00 AM/);
    expect(form()).not.toHaveTextContent('Three lessons at once.');
    await press_(TUE, /2:00 PM/);
    if (!wide) expect(screen.getByTestId('booking-bar')).toHaveTextContent('3 lessons picked');
  });

  it('without a number from the server: three too, and nothing about extra ones', async () => {
    setOpen(['28', '29', '30', '31'].map((d) => at(`2026-12-${d}`, '10:00')).concat(at('2027-01-01', '10:00'), at('2027-01-02', '10:00'), at('2026-12-28', '15:00')));
    await open(mia({ ...btw(1, 3, 'lessons'), dateOfBirth: '1990-01-01T00:00:00.000Z' }));
    expect(form()).toHaveTextContent('Pick one time or more.');
    for (const day of [/December 28/, TUE, WED]) await press_(day, /10:00 AM/);
    await press_(/December 28/, /3:00 PM/);
    expect(form()).toHaveTextContent('Three lessons at once.');
    expect(screen.queryByTestId('booking-extra')).toBeNull();
    expect(times().filter((t) => /3:00 PM/.test(t!))[0]).not.toMatch(/picked/);
  });

  it('the server is told what is picked, and what no longer goes together is not offered', async () => {
    await open();
    await press_(TUE, /10:00 AM/);
    expect(daySearches()).toEqual([{
      studentId: 's-mia-minor', pickupZip: '92101', duration: 120, startDate: '2026-12-29', endDate: '2026-12-29',
      picked: [{ date: '2026-12-29', startTime: '10:00:00', endTime: '12:00:00', instructorId: 'i-dana', pickupAddress: HOME }],
    }]);
    const tuesday = times().filter((t) => !wide || /December 29/.test(t!));
    expect(tuesday.map((t) => t!.match(/\d+:\d\d [AP]M/)![0])).toEqual(['10:00 AM', '2:00 PM']);
    expect(form()).toHaveTextContent(/don't go together with what is picked/);
    await takeOff(TUE, /10:00 AM/);
    await settle();
    expect(times().some((t) => /11:00 AM, Dana/.test(t!) && (!wide || /December 29/.test(t!)))).toBe(true);
  });

  it('until the server has answered for that day nothing else on it can be picked; other days can', async () => {
    await open();
    let release!: () => void;
    const until = new Promise<void>((go) => (release = go));
    school.holdWhen = (call) => (call.includes('find-slots') ? until : undefined);
    await press_(TUE, /10:00 AM/);
    await press_(TUE, /2:00 PM/);
    expect(times().filter((t) => /picked/.test(t!))).toHaveLength(1);
    await press_(WED, /5:00 PM/);
    if (!wide) expect(screen.getByTestId('booking-bar')).toHaveTextContent('2 lessons pickedTue and Wed');
    await act(async () => release());
    await settle();
    await press_(TUE, /2:00 PM/);
    if (!wide) expect(screen.getByTestId('booking-bar')).toHaveTextContent('3 lessons picked');
  });

  it('that search fails: the other times of the day stay shut, and it can be asked again', async () => {
    await open();
    school.fail['POST /availability/find-slots-ranked'] = 500;
    await press_(TUE, /10:00 AM/);
    await press_(TUE, /2:00 PM/);
    expect(times().filter((t) => /picked/.test(t!))).toHaveLength(1);
    delete school.fail['POST /availability/find-slots-ranked'];
    await press('Try again');
    await settle();
    await press_(TUE, /2:00 PM/);
    expect(times().filter((t) => /picked/.test(t!))).toHaveLength(2);
  });

  it('another length: only the one that is not open any more is taken off, and it is named', async () => {
    await open();
    await pickTwo();
    await press_(WED, /5:00 PM/);
    setOpen(WEEK.filter((o) => o.date !== '2026-12-31'));
    await press(wide ? /^Lesson details/ : 'Change the lesson details');
    await choose('1 hour');
    await press('Show times');
    await settle();
    await settle();
    expect(screen.getByTestId('booking-notice')).toHaveTextContent("Thu, Dec 31, 11:00 AM isn't open any more, so it was taken off.");
    await toCheck();
    expect(rows().map((r) => r!.slice(0, 22))).toEqual(['1Tue, Dec 29, 10:00 AMD'.slice(0, 22), '2Wed, Dec 30, 5:00 PMDa'.slice(0, 22)]);
    await click('Book without payment');
    expect(several()[0]).toMatchObject({ duration: 60, lessons: [{ endTime: '11:00:00' }, { endTime: '18:00:00' }] });
  });

  it('a longer one makes two of them overlap: the last one that was pressed goes', async () => {
    setOpen([at('2026-12-29', '10:00'), at('2026-12-29', '11:00'), at('2026-12-31', '11:00')]);
    await open(mia(hours(0, 6, 3)), { lastLesson: { id: 'l-1', duration: 60, pickupAddress: null } });
    await press_(TUE, /11:00 AM/);
    await press_(TUE, /10:00 AM/);
    await press_(THU, /11:00 AM/);
    await press(wide ? /^Lesson details/ : 'Change the lesson details');
    await choose('1.5 hours');
    await press('Show times');
    await settle();
    await settle();
    expect(screen.getByTestId('booking-notice')).toHaveTextContent(/^Tue, Dec 29, 10:00 AM isn't open any more, so it was taken off\.$/);
    await toCheck();
    expect(rows()).toHaveLength(2);
  });

  it('a longer length leaves fewer to book: all stay, and what is extra is said (§129)', async () => {
    await open(mia(hours(2, 6, 1)), { lastLesson: { id: 'l-1', duration: 60, pickupAddress: null } });
    await pickTwo();
    await press_(WED, /5:00 PM/);
    await press(wide ? /^Lesson details/ : 'Change the lesson details');
    await choose('2 hours');
    await press('Show times');
    await settle();
    await settle();
    expect(screen.queryByTestId('booking-notice')).toBeNull();
    expect(screen.getByTestId('booking-extra')).toHaveTextContent('Mia has 2 lessons left. Lesson 3 is an extra one.');
    await toCheck();
    expect(rows()).toHaveLength(3);
  });

  it('the instructor menu changes what is shown, and takes no pick away', async () => {
    await open();
    await pickTwo();
    fireEvent.change(screen.getByRole('combobox', { name: 'Instructor' }), { target: { value: 'i-ben' } });
    await settle();
    await settle();
    if (!wide) await press(TUE);
    expect(times().filter((t) => !wide || /December 29/.test(t!)).map((t) => t!.replace('Tuesday, December 29, ', ''))).toEqual(['10:00 AM, picked, lesson 1, Dana Kim', '2:00 PM, Ben Ortiz']);
    await toCheck();
    expect(rows()).toEqual([expect.stringContaining('Dana Kim'), expect.stringContaining('Dana Kim')]);
  });

  it('one pick too is not taken away by the menu', async () => {
    await open();
    await press_(THU, /11:00 AM/);
    fireEvent.change(screen.getByRole('combobox', { name: 'Instructor' }), { target: { value: 'i-ben' } });
    await settle();
    await settle();
    expect(screen.queryByTestId('booking-notice')).toBeNull();
    await toCheck();
    await click('Book without payment');
    expect(sent('POST /lessons')[0]).toMatchObject({ date: '2026-12-31', instructorId: 'i-dana' });
  });

  it('closing asks first', async () => {
    await open();
    await pickTwo();
    await phoneBack();
    await settle();
    expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument();
  });
});

describe('on a phone', () => {
  it('one pick: the time and who, and "Add lesson" (§129); two: how many and the days', async () => {
    await open();
    await press_(TUE, /10:00 AM/);
    expect(screen.getByTestId('booking-bar')).toHaveTextContent('Tue, Dec 29, 10:00 AMwith DanaAdd lesson 2Continue');
    await press_(THU, /11:00 AM/);
    expect(screen.getByTestId('booking-bar')).toHaveTextContent('2 lessons pickedTue and ThuAdd lesson 3Continue');
    expect(button(/December 29/)).toHaveAccessibleName('Tuesday, December 29, 2 open times, lesson 1 picked');
    expect(button(/December 31/)).toHaveAccessibleName('Thursday, December 31, 1 open time, lesson 2 picked');
  });

  it('in two weeks the days have their dates', async () => {
    await open();
    await press_(TUE, /10:00 AM/);
    await press('The week after');
    await settle();
    await press_(/January 5/, /9:00 AM/);
    expect(screen.getByTestId('booking-bar')).toHaveTextContent('2 lessons pickedDec 29 and Jan 5');
  });

  it('going to another student asks first, and then clears everything', async () => {
    const leo = row('Leo Long', { ...mia(hours(0, 6, 3)), id: 's-leo-long', fullName: 'Leo Long', firstName: 'Leo', lastName: 'Long' });
    school.rows = [mia(hours(0, 6, 3)) as never, leo];
    school.people = ['Mia Minor', 'Leo Long'].map((name) => ({ type: 'student', id: `s-${name.toLowerCase().replace(' ', '-')}`, name, phone: null, email: null, status: 'active', archivedAt: null }));
    const find = async (name: string) => { await type(screen.getByRole('searchbox'), name); await settle(450); await settle(); await press(new RegExp(`^${name}`)); await settle(); };
    await openForm();
    await find('Mia Minor');
    await pickTwo();
    await press('Back');
    await find('Leo Long');
    expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument();
    await press('Leave');
    await settle();
    expect(screen.getByRole('heading', { name: 'Book Leo Long' })).toBeInTheDocument();
    expect(times().some((t) => /picked/.test(t!))).toBe(false);
  });
});

describe.each(BOTH)('"Check and book" with two, at %ipx', (width) => {
  beforeEach(() => at_(width));

  it('a row for each, and what is sent', async () => {
    await ready();
    expect(form()).toHaveTextContent(wide ? '2 lessons1 more to book' : 'Check and bookMia Minor, 2 lessons');
    expect(rows()).toEqual(['1Tue, Dec 29, 10:00 AMDana Kim, homeChange', '2Thu, Dec 31, 11:00 AMDana Kim, homeChange']);
    await press('Add a note for the instructor');
    await type(screen.getByRole('textbox', { name: 'Note for the instructor' }), 'Gate code 12');
    expect(screen.getByRole('textbox', { name: 'Note for the instructor' })).toHaveAccessibleDescription(/goes on every lesson/i);
    await choose('Zelle');
    await click('Record $300 and book 2 lessons');
    expect(writes().filter((w) => /lessons/.test(w))).toEqual([SEVERAL]);
    expect(several()).toEqual([{
      studentId: 's-mia-minor', duration: 120, cost: 150, notes: 'Gate code 12',
      lessons: [
        { date: '2026-12-29', startTime: '10:00:00', endTime: '12:00:00', instructorId: 'i-dana', pickupAddress: HOME },
        { date: '2026-12-31', startTime: '11:00:00', endTime: '13:00:00', instructorId: 'i-dana', pickupAddress: HOME },
      ],
      payment: { amount: 300, paymentMethod: 'zelle', referenceNumber: null },
    }]);
  });

  it('"Change" is for that lesson only: another instructor, and another place that does not lose the time', async () => {
    await ready();
    await press('Change lesson 1, Tue, Dec 29, 10:00 AM');
    expect(within(panel()).getAllByRole('radio').slice(0, 2).map((r) => r.closest('label')!.textContent)).toEqual(['Dana KimClosest', 'Ben OrtizNearby']);
    await choose(/^Ben Ortiz/);
    await press('Done', panel());
    await settle();
    await press('Change lesson 2, Thu, Dec 31, 11:00 AM');
    // Nobody is found from there: the time stays all the same.
    const open_ = school.answers['POST /availability/find-slots-ranked'] as (q: { body: { pickupZip: string } }) => unknown;
    school.answers['POST /availability/find-slots-ranked'] = (q: { body: { pickupZip: string } }) => (q.body.pickupZip === '92102' ? [] : open_(q));
    await choose(/^Another place/);
    await type(screen.getByRole('textbox', { name: 'Address of the other place' }), 'Bayview High, San Diego, CA 92102');
    await press('Done', panel());
    await settle();
    await settle();
    expect(rows()).toEqual(['1Tue, Dec 29, 10:00 AMBen Ortiz, homeChange', '2Thu, Dec 31, 11:00 AMDana Kim, Bayview HighChange']);
    expect(screen.queryByTestId('booking-notice')).toBeNull();
    await click('Book without payment');
    expect(several()[0].lessons).toMatchObject([{ instructorId: 'i-ben', pickupAddress: HOME }, { instructorId: 'i-dana', pickupAddress: 'Bayview High, San Diego, CA 92102' }]);
    expect(several()[0]).not.toHaveProperty('payment');
  });

  it('another place left empty is no change', async () => {
    await ready();
    await press(/^Change lesson 2/);
    await choose(/^Another place/);
    await press('Done', panel());
    await settle();
    expect(rows()[1]).toBe('2Thu, Dec 31, 11:00 AMDana Kim, homeChange');
  });

  it('removing: the focus goes to the next one, and with one left it is still a row (§129), and the request of one lesson', async () => {
    await open();
    await pickTwo();
    await press_(WED, /5:00 PM/);
    await toCheck();
    await press(/^Change lesson 2/);
    await press('Remove this lesson');
    await settle();
    expect(rows()).toHaveLength(2);
    expect(button(/^Change lesson 2/)).toHaveFocus();
    await press(/^Change lesson 1/);
    await press('Remove this lesson');
    await settle();
    expect(rows()).toEqual(['1Thu, Dec 31, 11:00 AMDana Kim, homeChange']);
    expect(button(/^Change lesson 1/)).toHaveFocus();
    expect(form()).toHaveTextContent('Lesson price $150');
    await click('Book without payment');
    expect(several()).toEqual([]);
    expect(sent('POST /lessons')).toEqual([{
      studentId: 's-mia-minor', instructorId: 'i-dana', vehicleId: null, date: '2026-12-31', startTime: '11:00:00', endTime: '13:00:00', duration: 120,
      lessonType: 'behind_wheel', cost: 150, pickupAddress: HOME, lessonNumber: 1,
    }]);
  });

  it('the one that is left keeps its own place', async () => {
    await ready();
    await press(/^Change lesson 2/);
    await choose(/^Another place/);
    await type(screen.getByRole('textbox', { name: 'Address of the other place' }), 'Bayview High, San Diego, CA 92102');
    await press('Done', panel());
    await settle();
    await press(/^Change lesson 1/);
    await press('Remove this lesson');
    await settle();
    await settle();
    expect(form()).toHaveTextContent('Bayview High');
    await click('Book without payment');
    expect(sent('POST /lessons')[0]).toMatchObject({ date: '2026-12-31', pickupAddress: 'Bayview High, San Diego, CA 92102' });
  });

  it('the permit names the first lesson it is about, and stops nothing', async () => {
    await ready(mia({ ...hours(0, 6, 3), learnerPermitExpiration: '2026-12-30T00:00:00.000Z' }));
    expect(form()).toHaveTextContent('Permit expires Dec 30, before lesson 2');
    await click('Book without payment');
    expect(several()).toHaveLength(1);
  });

  it('a number can only be typed with one lesson', async () => {
    await open();
    await press_(TUE, /10:00 AM/);
    const look = async () => { await press(wide ? /^Lesson details/ : 'Change the lesson details'); await press(/^More/, details()); };
    await look();
    expect(screen.getByRole('combobox', { name: 'Lesson number' })).toBeInTheDocument();
    await press('Show times');
    await settle();
    await press_(THU, /11:00 AM/);
    await look();
    expect(screen.queryByRole('combobox', { name: 'Lesson number' })).toBeNull();
  });

  it('a double click: once', async () => {
    let release!: () => void;
    const until = new Promise<void>((go) => (release = go));
    await ready();
    await choose('Zelle');
    school.holdWhen = (call) => (call === SEVERAL ? until : undefined);
    await act(async () => { button('Record $300 and book 2 lessons').click(); button('Record $300 and book 2 lessons').click(); button('Book without payment').click(); });
    await settle();
    await act(async () => release());
    await settle();
    expect(several()).toHaveLength(1);
  });
});

describe('the payment', () => {
  it('asked for this many, and nothing is added up here', async () => {
    await ready();
    expect(lastAsked()).toEqual({ lessonCost: 150, count: 2 });
    expect(form()).toHaveTextContent('Payment2 lessons, $150 each');
    expect(amounts()).toEqual(['$300Both lessons (chosen)', '$150First lesson', 'OtherType it']);
    expect(has('Choose how they paid')).toBe(true);
    expect(has('Book without payment')).toBe(true);
  });

  it('one lesson asks without a count', async () => {
    await open();
    await press_(TUE, /10:00 AM/);
    await toCheck();
    expect(lastAsked()).toEqual({ lessonCost: 150 });
  });

  it('three; and four choices when more is owed', async () => {
    school.answers[NUMBERS] = numbersForSeveral(125, 3, { discount: 25, credit: 50, owedAfter: 475, dueForLesson: 375, dueForFirst: 125 });
    await open();
    await pickTwo();
    await press_(WED, /5:00 PM/);
    await toCheck();
    expect(form()).toHaveTextContent('3 lessons, $125 each, $25 discount each, $50 credit');
    expect(amounts()).toEqual(['$375All 3 lessons (chosen)', '$125First lesson', '$475All owed', 'OtherType it']);
  });

  it.each([[0], [250]])('"First lesson" is not there when it is $%i', async (dueForFirst) => {
    school.answers[NUMBERS] = numbersForSeveral(150, 2, { owedAfter: 250, dueForLesson: 250, dueForFirst });
    await ready();
    expect(amounts()).toEqual(['$250Both lessons (chosen)', 'OtherType it']);
  });

  it('the first lesson: what the server says is due for it', async () => {
    school.answers[NUMBERS] = numbersForSeveral(150, 2, { credit: 50, owedAfter: 250, dueForLesson: 250, dueForFirst: 100 });
    answer({ balance: { owed: 150, credit: 0 } });
    await ready();
    await choose(/First lesson/);
    await choose('Cash');
    await click('Record $100 and book 2 lessons');
    expect(several()[0].payment).toEqual({ amount: 100, paymentMethod: 'cash', referenceNumber: null });
    expect(form()).toHaveTextContent('Paid today$100, CashBalance$150 owed');
  });

  it.each([
    [{ covered: true, credit: 400, owedAfter: 0, dueForLesson: 0, dueForFirst: 0 }, 'Paid from credit'],
    [{ covered: true, hasPaymentArrangement: true }, 'Payment arrangement on file'],
  ])('nothing to pay now: "Book 2 lessons"', async (over, words) => {
    school.answers[NUMBERS] = numbersForSeveral(150, 2, over);
    await ready();
    expect(form()).toHaveTextContent(words);
    await click('Book 2 lessons');
    expect(several()[0]).not.toHaveProperty('payment');
  });

  it("the numbers don't load: booking without a payment works", async () => {
    school.fail[NUMBERS] = 500;
    await ready();
    expect(form()).toHaveTextContent("The price and what is owed didn't load.");
    await click('Book without payment');
    expect(several()).toHaveLength(1);
  });
});

describe('after booking', () => {
  const pay = async () => { await choose('Zelle'); await click('Record $300 and book 2 lessons'); };

  it('all of them: how many, what is left, the rows, the money, the buttons', async () => {
    await ready();
    school.rows = [mia(hours(0, 6, 3, { booked: 4 })) as never];
    const receipt = vi.spyOn(window, 'open').mockReturnValue(null);
    await pay();
    expect(screen.getByRole('heading', { name: '2 lessons booked' })).toHaveFocus();
    expect(form()).toHaveTextContent('Mia Minor, 1 lesson left to book');
    expect(form()).not.toHaveTextContent('left to book, 2 hours');
    expect(rows()).toEqual(['1Tue, Dec 29, 10:00 AMDana Kim, home', '2Thu, Dec 31, 11:00 AMDana Kim, home']);
    expect(form()).toHaveTextContent('Paid today$300, ZelleBalancePaid');
    expect(within(form()).getAllByRole('button').map((b) => b.textContent).filter(Boolean)).toEqual(['Done', 'Book another', 'Receipt']);
    await press('Receipt');
    expect(receipt).toHaveBeenCalledWith('/payments/p-new/receipt', '_blank', 'noopener');
    await press('Book another');
    await settle();
    expect(times().some((t) => /picked/.test(t!))).toBe(false);
    expect(searches().pop()!.startDate >= '2026-12-27').toBe(true);
  });

  it.each([
    ['instructor_busy', 'Somebody else just took it.'], ['vehicle_busy', 'No car is free then.'], ['time_off', 'The instructor has time off then.'],
    ['outside_working_hours', "It is outside the instructor's hours."], ['student_busy', 'The student has another lesson then.'],
    ['buffer_violation', 'It is too close to another lesson.'], ['capacity_reached', "The instructor's day is full."],
    ['student_daily_limit', 'The student has no more lessons free that day.'],
  ])('one was left out, %s: which one and why, and what stays as credit', async (type_, words) => {
    answer({ lessons: [{ id: 'l-new-1' }], leftOut: [taken(type_)], balance: { owed: 0, credit: 150 }, keptAsCredit: 150 });
    await ready();
    await pay();
    expect(screen.getByRole('heading', { name: '1 of 2 lessons booked' })).toHaveFocus();
    expect(form()).toHaveTextContent(`Thu, Dec 31, 11:00 AM is not booked. ${words} The $150 for it stays as credit.`);
    expect(rows()).toEqual(['1Tue, Dec 29, 10:00 AMDana Kim, home']);
    expect(form()).toHaveTextContent('Paid today$300, ZelleBalance$150 credit');
    expect(within(form()).getAllByRole('button').map((b) => b.textContent).filter(Boolean)).toEqual(['Pick another time', 'Done', 'Receipt']);
  });

  it('nothing stays as credit: nothing is said about it', async () => {
    answer({ lessons: [{ id: 'l-new-1' }], leftOut: [taken()], payment: null, balance: { owed: 150, credit: 0 } });
    await ready();
    await click('Book without payment');
    expect(form()).toHaveTextContent('Somebody else just took it.');
    expect(form()).not.toHaveTextContent(/credit/);
  });

  it.each(BOTH)('"Pick another time", at %ipx: that day, without the taken one, one lesson, and new numbers', async (width) => {
    at_(width);
    setOpen([...WEEK, at('2026-12-31', '15:00')]);
    answer({ lessons: [{ id: 'l-new-1' }], leftOut: [taken()], balance: { owed: 0, credit: 150 }, keptAsCredit: 150 });
    await ready();
    await pay();
    const before = count(NUMBERS);
    await press('Pick another time');
    await settle();
    await settle();
    if (!wide) expect(button(/December 31/)).toHaveAttribute('aria-pressed', 'true');
    expect(times().filter((t) => !wide || /December 31/.test(t!)).join()).toMatch(/3:00 PM/);
    expect(times().filter((t) => !wide || /December 31/.test(t!)).join()).not.toMatch(/11:00 AM/);
    school.answers[NUMBERS] = { ...numbersForSeveral(150, 1), covered: true, credit: 150, owedAfter: 0, dueForLesson: 0 };
    await pick(/3:00 PM/);
    await toCheck();
    expect(count(NUMBERS)).toBeGreaterThan(before);
    expect(form()).toHaveTextContent('Paid from credit');
  });

  it.each(BOTH)('none was free, at %ipx: back to the times; the method stays, and nothing is sent by itself', async (width) => {
    at_(width);
    await ready();
    school.fail[SEVERAL] = 409;
    school.failWith = { conflictType: 'instructor_busy', error: 'Scheduling conflict', meta: { leftOut: [{ ...taken(), date: '2026-12-29', startTime: '10:00:00' }, taken()] } };
    await pay();
    expect(screen.getByTestId('booking-refusal')).toHaveTextContent(`${NEITHER} These times were just taken. Pick others.`);
    expect(times().some((t) => /picked/.test(t!))).toBe(false);
    delete school.fail[SEVERAL];
    // Dana isn't offered then any more; Ben is.
    if (!wide) await press(TUE);
    expect(times().find((t) => /10:00 AM/.test(t!))).toMatch(/Ben Ortiz$/);
    await press_(TUE, /10:00 AM/);
    await press_(WED, /5:00 PM/);
    await toCheck();
    expect(several()).toHaveLength(1);
    await click('Record $300 and book 2 lessons');
    expect(several()).toHaveLength(2);
  });

  it('any other refusal: nothing was saved, in plain words', async () => {
    await ready();
    school.fail[SEVERAL] = 400;
    school.failWith = { error: 'The payment amount is too large.' };
    await pay();
    expect(screen.getByRole('alert')).toHaveTextContent(`${NEITHER} The payment amount is too large.`);
    expect(rows()).toHaveLength(2);
  });

  it('some are booked already: nothing was saved, and it says to look', async () => {
    await ready();
    school.fail[SEVERAL] = 409;
    school.failWith = { code: 'ALREADY_BOOKED', conflictType: 'student_busy', error: 'Some of these lessons are booked already. Look at the lessons first.', meta: { leftOut: [taken()] } };
    await pay();
    expect(form()).toHaveTextContent(`${NEITHER} Some of these lessons are booked already. Look at the lessons first.`);
  });
});

describe.each(BOTH)('no answer came back, at %ipx', (width) => {
  beforeEach(() => at_(width));
  const mine = (date: string, startTime: string, id: string) => lesson(date, 'scheduled', { id, startTime, instructorId: 'i-dana' });
  const FIRST = mine('2026-12-29', '10:00:00', 'l-1');
  const SECOND = mine('2026-12-31', '11:00:00', 'l-2');
  const lose = async (did: () => void = () => undefined) => {
    school.lost[SEVERAL] = did;
    await ready();
    await choose('Zelle');
    await click('Record $300 and book 2 lessons');
    expect(screen.getByRole('alert')).toHaveTextContent(LOST);
    expect(has(/^Record|^Book without/)).toBe(false);
    expect(has(/^Change/)).toBe(false);
  };

  it('all of them are there', async () => {
    await lose(() => { school.lessons['s-mia-minor'] = [FIRST, SECOND]; school.payments['s-mia-minor'] = [paymentOf('p-1')]; });
    school.answers[NUMBERS] = numbersForSeveral(0, 1, { owedAfter: 0 });
    await click('Check now');
    expect(screen.getByRole('heading', { name: '2 lessons booked' })).toBeInTheDocument();
    expect(form()).toHaveTextContent('Paid today$300, ZelleBalancePaid');
    expect(several()).toHaveLength(1);
  });

  it('some of them are there: which, and the payment and the real balance', async () => {
    await lose(() => { school.lessons['s-mia-minor'] = [FIRST]; school.payments['s-mia-minor'] = [paymentOf('p-1')]; });
    school.answers[NUMBERS] = numbersForSeveral(0, 1, { owedAfter: 0, credit: 150 });
    await click('Check now');
    expect(screen.getByRole('heading', { name: '1 of 2 lessons booked' })).toBeInTheDocument();
    expect(form()).toHaveTextContent("Thu, Dec 31, 11:00 AM is not booked. It wasn't free any more.");
    expect(form()).toHaveTextContent('Balance$150 credit');
  });

  it('none is there: it can be tried again, and only then is it sent again', async () => {
    await lose();
    await click('Check now');
    expect(screen.getByRole('alert')).toHaveTextContent(`${NEITHER} You can try again.`);
    expect(several()).toHaveLength(1);
    school.lost = {};
    await click('Record $300 and book 2 lessons');
    expect(several()).toHaveLength(2);
    expect(screen.getByRole('heading', { name: '2 lessons booked' })).toBeInTheDocument();
  });

  it('a lesson and a payment that were there before are not taken for these', async () => {
    school.lessons['s-mia-minor'] = [FIRST];
    school.payments['s-mia-minor'] = [paymentOf('p-old')];
    await lose();
    await click('Check now');
    expect(screen.getByRole('alert')).toHaveTextContent(`${NEITHER} You can try again.`);
  });

  it('what was there before could not be read: nothing is sent', async () => {
    await ready();
    await choose('Zelle');
    school.fail[LESSONS] = 500;
    await click('Record $300 and book 2 lessons');
    expect(several()).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent(`${NEITHER} Try again.`);
  });

  it('saved after all, just after the check: a new press finds it and sends nothing', async () => {
    await lose();
    await click('Check now');
    school.lost = {};
    school.lessons['s-mia-minor'] = [FIRST, SECOND];
    school.payments['s-mia-minor'] = [paymentOf('p-1')];
    await click('Record $300 and book 2 lessons');
    expect(several()).toHaveLength(1);
    expect(screen.getByRole('heading', { name: '2 lessons booked' })).toBeInTheDocument();
  });

  it('it arrives while the second one is sent: the refusal is not believed', async () => {
    await lose();
    await click('Check now');
    school.lost = {};
    let sentAgain = false;
    school.holdWhen = (call) => { if (call === SEVERAL) { sentAgain = true; school.lessons['s-mia-minor'] = [FIRST, SECOND]; school.payments['s-mia-minor'] = [paymentOf('p-1')]; } return undefined; };
    school.fail[SEVERAL] = 409;
    school.failWith = { code: 'ALREADY_BOOKED', conflictType: 'student_busy', error: 'Some of these lessons are booked already.' };
    await click('Record $300 and book 2 lessons');
    expect(sentAgain).toBe(true);
    expect(screen.getByRole('heading', { name: '2 lessons booked' })).toBeInTheDocument();
    expect(form()).toHaveTextContent('Paid today$300, Zelle');
  });
});

it('moving a lesson: one time, and another press is another time', async () => {
  await openForm({ preselectedStudent: mia(), existingLesson: lesson('2026-12-28', 'scheduled') as never });
  await pick(/10:00 AM/);
  await pick(/11:00 AM/);
  expect(times().filter((t) => /picked/.test(t!))).toEqual(['11:00 AM, Dana Kim, picked']);
  expect(daySearches()).toEqual([]);
  expect(form()).not.toHaveTextContent('Pick one time or more');
});
