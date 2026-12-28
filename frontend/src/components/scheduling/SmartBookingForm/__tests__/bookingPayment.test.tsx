import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, choose, details, INSTRUCTORS, mia, openForm, phoneBack, pick, press, setOpen, settle, type } from '@/test/booking';
import { installSchool, lesson, lessonNumbers, removeSchool, row, school, sent, setWidth, writes } from '@/test/studentsPage';
import type { Lesson } from '@/types';

/** The payment is taken while a lesson is booked (docs/ARCHITECTURE.md §127), over the fake school. */
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const PHONE = 375;
const LAPTOP = 1366;
const NUMBERS = 'GET /enrollments/btw-1/payment-status';
const LESSONS = 'GET /lessons/student/s-mia-minor';
const PAYMENTS = 'GET /payments/student/s-mia-minor';
const DUPLICATE = 'GET /payments/student/s-mia-minor/duplicate-check';
const NEITHER = 'Nothing was booked and no payment was recorded.';
const LOST = 'No answer came back. It may have been booked.';

let wide = false;
const form = () => screen.getByRole('dialog', { name: /a lesson/ });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const buttons = () => within(form()).getAllByRole('button').map((b) => b.textContent).filter((t) => /book|record|pay|paid|type the|check now/i.test(t ?? '') && !/^(Book Mia|Take a)/.test(t ?? ''));
const radios = () => screen.queryAllByRole('radio').filter((r) => !/Dana|Ben/.test(r.closest('label')?.textContent ?? '')).map((r) => `${r.closest('label')!.textContent}${(r as HTMLInputElement).checked ? ' (chosen)' : ''}`);
const booked = () => sent('POST /lessons');
const paid = () => booked().map((b) => (b as { payment?: object }).payment);
const count = (call: string) => school.calls.filter((c) => c.call === call).length;
const lastAsked = () => school.calls.filter((c) => c.call === NUMBERS).slice(-1)[0].query;
const numbers = (price: number, over: Parameters<typeof lessonNumbers>[1] = {}) => { school.answers[NUMBERS] = lessonNumbers(price, over); };
const click = async (name: string | RegExp) => { await act(async () => button(name).click()); await settle(); await settle(); };
const amountBox = () => screen.getByRole('spinbutton', { name: /Amount/ });
/** Opens on "Check and book" for Tue, Dec 29, 10:00. */
const toCheck = async (student = mia()) => {
  await openForm({ preselectedStudent: student });
  await pick(/10:00 AM/);
  if (!wide) { await press('Continue'); await settle(); }
};
const saves = (over: object = {}) => {
  school.answers['POST /lessons'] = ({ body }: { body: { payment?: { amount: number; paymentMethod: string } } }) => ({
    id: 'l-new', ...(body.payment && { payment: { id: 'p-new', amount: body.payment.amount, paymentMethod: body.payment.paymentMethod }, balance: { owed: 0, credit: 0 } }), ...over,
  });
};
const change = async (what: () => Promise<void>) => {
  await press(wide ? /^Lesson details/ : 'Change the lesson details');
  await what();
  await press('Show times');
  await settle();
};

beforeEach(() => {
  installSchool();
  school.instructors = INSTRUCTORS;
  school.rows = [mia() as never];
  setOpen([at('2026-12-29', '10:00'), at('2026-12-29', '10:00', 'ben'), at('2026-12-29', '13:30'), at('2026-12-30', '17:00')]);
  setWidth(PHONE);
  wide = false;
  saves();
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
  document.documentElement.style.overflow = '';
});

describe.each([PHONE, LAPTOP])('at %ipx', (width) => {
  beforeEach(() => { wide = width === LAPTOP; setWidth(width); });

  it('the price, the amounts and the methods; nothing says how they paid until somebody does', async () => {
    numbers(150, { owedAfter: 300 });
    await toCheck();
    expect(screen.getByRole('heading', { name: 'Payment' })).toBeInTheDocument();
    expect(form()).toHaveTextContent('PaymentLesson price $150');
    expect(radios()).toEqual(['$150This lesson (chosen)', '$300All owed', 'OtherType it', 'Cash', 'Card', 'Zelle', 'Venmo', 'Check', 'PayPal']);
    expect(screen.getAllByRole('radiogroup', { name: /Amount|How they paid/ })).toHaveLength(2);
    expect(buttons()).toEqual(['Choose how they paid', 'Book without payment']);
    expect(button('Choose how they paid')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Choose how they paid')).toBeEnabled();
  });

  it('pressed too early: it says so and goes to the methods, and nothing is sent', async () => {
    await toCheck();
    await click('Choose how they paid');
    expect(screen.getByRole('radio', { name: 'Cash' })).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose how they paid.');
    expect(writes()).not.toContain('POST /lessons');
    await choose('Zelle');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['this lesson', '$150', 150], ['all of it', /^\$300/, 300],
  ])('%s: what the button says is what is sent', async (_, amount, value) => {
    numbers(150, { owedAfter: 300 });
    await toCheck();
    await choose(typeof amount === 'string' ? /^\$150/ : amount);
    await choose('Card');
    await click(`Record $${value} and book`);
    expect(paid()).toEqual([{ amount: value, paymentMethod: 'credit', referenceNumber: null }]);
    expect(screen.getByRole('heading', { name: 'Lesson booked' })).toHaveFocus();
  });

  it('another amount: the box gets the focus, and the button follows it', async () => {
    await toCheck();
    await choose('Zelle');
    await choose(/^Other/);
    expect(amountBox()).toHaveFocus();
    expect(amountBox()).toHaveAttribute('inputmode', 'decimal');
    expect(buttons()).toEqual(['Type the amount', 'Book without payment']);
    await act(async () => amountBox().blur());
    await click('Type the amount');
    expect(amountBox()).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('Type the amount.');
    await type(amountBox(), '49.5');
    await click('Record $49.50 and book');
    expect(paid()).toEqual([{ amount: 49.5, paymentMethod: 'zelle', referenceNumber: null }]);
  });

  it('"Book without payment" never sends one, whatever was chosen', async () => {
    await toCheck();
    await choose('Check');
    await type(screen.getByRole('textbox', { name: /Check number/ }), '1042');
    await click('Book without payment');
    expect(booked()).toHaveLength(1);
    expect('payment' in (booked()[0] as object)).toBe(false);
    expect(count(PAYMENTS)).toBe(0);
    expect(form()).not.toHaveTextContent('Paid today');
    expect(screen.queryByRole('button', { name: 'Receipt' })).toBeNull();
  });

  it('a check has a number, sent as the reference; another method has none', async () => {
    await toCheck();
    expect(screen.queryByRole('textbox', { name: /Check number/ })).toBeNull();
    await choose('Check');
    await type(screen.getByRole('textbox', { name: /Check number/ }), ' 1042 ');
    await choose('Cash');
    expect(screen.queryByRole('textbox', { name: /Check number/ })).toBeNull();
    await choose('Check');
    await click('Record $150 and book');
    expect(paid()).toEqual([{ amount: 150, paymentMethod: 'check', referenceNumber: '1042' }]);
  });

  it('a double tap: one lesson, one payment; what was pressed stays on the button', async () => {
    let release!: () => void;
    const until = new Promise<void>((ready) => (release = ready));
    school.holdWhen = (call) => (call === 'POST /lessons' ? until : undefined);
    await toCheck();
    await choose('Zelle');
    await act(async () => { button('Record $150 and book').click(); button('Record $150 and book').click(); button('Book without payment').click(); });
    await settle();
    expect(button('Record $150 and book')).toBeDisabled();
    expect(button('Book without payment')).toBeDisabled();
    await act(async () => release());
    await settle();
    expect(paid()).toEqual([{ amount: 150, paymentMethod: 'zelle', referenceNumber: null }]);
  });
});

describe('the numbers', () => {
  it.each([
    [{ discount: 25 }, 125, 'Lesson price $125, $25 discount'],
    [{ credit: 50, owedAfter: 100 }, 150, 'Lesson price $150, $50 credit'],
    [{ discount: 25, credit: 50, owedAfter: 75 }, 125, 'Lesson price $125, $25 discount, $50 credit'],
  ])('%j', async (over, price, words) => {
    numbers(price, over);
    await toCheck();
    expect(form()).toHaveTextContent(words);
    expect(radios()[0]).toBe(`$${(over as { owedAfter?: number }).owedAfter ?? price}This lesson (chosen)`);
    expect(radios()[1]).toBe('OtherType it');
  });

  it('more than is owed is allowed, and says what stays; after a write-off only what really becomes credit', async () => {
    numbers(150, { owedAfter: 150, creditAbove: 200 });
    await toCheck();
    await choose(/^Other/);
    await type(amountBox(), '250');
    expect(form()).toHaveTextContent('$50 will stay as credit.');
    await type(amountBox(), '180');
    expect(form()).not.toHaveTextContent('will stay as credit');
    expect(form()).toHaveTextContent('This is more than is owed.');
    await type(amountBox(), '150');
    expect(form()).not.toHaveTextContent(/more than|will stay/);
  });

  it('the same amount and method in the last 24 hours: a warning that stops nobody', async () => {
    school.answers[DUPLICATE] = ({ query }: { query: Record<string, string> }) => ({ isDuplicate: String(query.amount) === '150' && query.paymentMethod === 'cash', amount: 150 });
    await toCheck();
    await choose('Cash');
    await settle(350);
    await settle();
    expect(form()).toHaveTextContent('A $150 payment was already recorded today. Record it again?');
    await choose('Zelle');
    await settle(350);
    await settle();
    expect(form()).not.toHaveTextContent('already recorded');
    await choose('Cash');
    await click('Record $150 and book');
    expect(paid()).toHaveLength(1);
  });

  it.each([
    ['credit covers it', 150, { covered: true, credit: 200, owedAfter: 0 }, 'Paid from credit'],
    ['it costs nothing', 0, { credit: 0, owedAfter: 0 }, 'Nothing to pay'],
    ['it costs nothing, older ones do', 0, { owedAfter: 300 }, 'Nothing to pay$300 is still owed for earlier lessons.'],
  ])('%s: one button, no amounts and no methods', async (_, price, over, words) => {
    numbers(price, over);
    await toCheck();
    expect(form()).toHaveTextContent(words);
    expect(radios()).toEqual([]);
    expect(buttons()).toEqual(['Book the lesson']);
    await click('Book the lesson');
    expect('payment' in (booked()[0] as object)).toBe(false);
  });

  it('a payment arrangement: it says so; a payment can still be taken', async () => {
    numbers(150, { covered: true, hasPaymentArrangement: true });
    await toCheck();
    expect(form()).toHaveTextContent('Payment arrangement on file');
    expect(radios()).toEqual([]);
    expect(buttons()).toEqual(['Book the lesson']);
    await press('Take a payment');
    expect(screen.getByRole('radio', { name: /^\$150/ })).toHaveFocus();
    expect(buttons()).toEqual(['Choose how they paid', 'Book without payment']);
    await choose('Venmo');
    await click('Record $150 and book');
    expect(paid()).toEqual([{ amount: 150, paymentMethod: 'venmo', referenceNumber: null }]);
  });

  it("they didn't load: no price is guessed, booking without a payment works, and they can be asked for again", async () => {
    school.fail[NUMBERS] = 500;
    await toCheck();
    expect(form()).toHaveTextContent("The price and what is owed didn't load.");
    expect(form()).not.toHaveTextContent('$');
    expect(radios()).toEqual([]);
    expect(buttons()).toEqual(['Book without payment']);
    delete school.fail[NUMBERS];
    await press('Try again');
    await settle();
    expect(form()).toHaveTextContent('Lesson price $150');
    school.fail[NUMBERS] = 500;
    await click('Book without payment');
    expect(booked()).toHaveLength(1);
    // And after it, no balance is made up either.
    expect(screen.getByRole('heading', { name: 'Lesson booked' })).toBeInTheDocument();
    expect(form()).not.toHaveTextContent('Balance');
  });

  it('while they are on their way there is no price; booking without a payment works', async () => {
    school.holdWhen = (call) => (call === NUMBERS ? new Promise<void>(() => undefined) : undefined);
    await toCheck();
    expect(form()).not.toHaveTextContent('$');
    expect(button('Book without payment')).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Record/ })).toBeNull();
  });

  it('an unpaid fee stays a note of its own and is in no amount', async () => {
    const student = mia({ hasOutstandingFee: true, outstandingFeeAmount: '50.00' });
    school.rows = [student as never];
    await toCheck(student);
    expect(form()).toHaveTextContent('Unpaid fee, $50.00Collected separately. You can still book.');
    expect(radios()[0]).toBe('$150This lesson (chosen)');
  });

  it('they change while somebody is looking: the button changes with them, but not once it is pressed', async () => {
    await toCheck();
    await choose('Zelle');
    expect(button('Record $150 and book')).toBeInTheDocument();
    numbers(150, { credit: 50, owedAfter: 100 });
    // Somebody else's change is loaded: opening and shutting the details asks again.
    await change(async () => { await choose('1.5 hours'); });
    expect(button('Record $100 and book')).toBeInTheDocument();
    let release!: () => void;
    const until = new Promise<void>((ready) => (release = ready));
    school.holdWhen = (call) => (call === PAYMENTS ? until : undefined);
    await act(async () => button('Record $100 and book').click());
    numbers(150);
    await act(async () => release());
    await settle();
    expect(paid()).toEqual([{ amount: 100, paymentMethod: 'zelle', referenceNumber: null }]);
  });

  it.each([PHONE, LAPTOP])('another price or length asks again, for that price, and the method stays, at %ipx', async (width) => {
    wide = width === LAPTOP;
    setWidth(width);
    delete school.answers[NUMBERS];
    await toCheck();
    await choose('Zelle');
    const before = count(NUMBERS);
    await change(async () => { await press(/^More/, details()); await type(screen.getByRole('spinbutton', { name: 'Price ($)' }), '99.5'); });
    if (wide) expect(form()).toHaveTextContent('Lesson price $99.50');
    expect(lastAsked()).toMatchObject({ lessonCost: 99.5 });
    expect(button('Record $99.50 and book')).toBeInTheDocument();
    const between = count(NUMBERS);
    expect(between).toBeGreaterThan(before);
    await change(async () => { await choose('1.5 hours'); });
    expect(count(NUMBERS)).toBeGreaterThan(between);
    expect(button('Record $99.50 and book')).toBeInTheDocument();
  });

  it('another student: the whole payment is cleared', async () => {
    school.rows = [mia() as never, row('Leo Long', { ...mia(), id: 's-leo-long', fullName: 'Leo Long', firstName: 'Leo', lastName: 'Long' })];
    school.people = ['Mia Minor', 'Leo Long'].map((name) => ({ type: 'student', id: `s-${name.toLowerCase().replace(' ', '-')}`, name, phone: null, email: null, status: 'active', archivedAt: null }));
    const find = async (name: string) => {
      await type(screen.getByRole('textbox'), name);
      await settle(450);
      await settle();
      await press(new RegExp(`^${name}`));
      await settle();
      await pick(/^10:00 AM/);
      await press('Continue');
      await settle();
    };
    await openForm();
    await find('Mia Minor');
    await choose('Zelle');
    await choose(/^Other/);
    await type(amountBox(), '75');
    await press('Back');
    await press('Back');
    await find('Leo Long');
    expect(radios().filter((r) => r.endsWith('(chosen)'))).toEqual(['$150This lesson (chosen)']);
    expect(buttons()).toEqual(['Choose how they paid', 'Book without payment']);
  });
});

describe('unsaved work (§116)', () => {
  const clicked = { preselectedInstructor: { id: 'i-dana', fullName: 'Dana Kim' } as never, preselectedDate: new Date(2026, 11, 29), preselectedTime: { start: '13:15', end: '15:15' } };
  const asks = async () => {
    await phoneBack();
    await settle();
    return screen.queryByRole('dialog', { name: 'Leave without saving?' }) !== null;
  };

  it('nothing chosen is not unsaved work', async () => {
    await openForm({ preselectedStudent: mia(), ...clicked });
    expect(await asks()).toBe(false);
  });
  it('a method is', async () => {
    await openForm({ preselectedStudent: mia(), ...clicked });
    await choose('Zelle');
    expect(await asks()).toBe(true);
  });
  it('a typed amount is', async () => {
    await openForm({ preselectedStudent: mia(), ...clicked });
    await choose(/^Other/);
    await type(amountBox(), '20');
    expect(await asks()).toBe(true);
  });
});

describe('booked', () => {
  it.each([
    [{ owed: 0, credit: 0 }, 'Paid'], [{ owed: 150, credit: 0 }, '$150 owed'], [{ owed: 0, credit: 50 }, '$50 credit'],
  ])('%j: what was paid today and the balance, both as the server answered, and the receipt', async (balance, words) => {
    saves({ payment: { id: 'p-7', amount: 150, paymentMethod: 'zelle' }, balance });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await toCheck();
    await choose('Zelle');
    await click('Record $150 and book');
    expect(form()).toHaveTextContent(`WhenTue, Dec 29, 10:00 AMInstructorDana KimPickupHomePaid today$150, ZelleBalance${words}`);
    expect(buttons().concat(within(form()).getAllByRole('button').map((b) => b.textContent!))).toEqual(expect.arrayContaining(['Done', 'Book another', 'Receipt']));
    await press('Receipt');
    expect(open).toHaveBeenCalledWith('/payments/p-7/receipt', '_blank', 'noopener');
  });

  it('without a payment: the real balance, asked for once the lesson is there', async () => {
    school.answers[NUMBERS] = ({ query }: { query: Record<string, string> }) => (booked().length ? lessonNumbers(Number(query.lessonCost), { owedAfter: 300 }) : lessonNumbers(150));
    await toCheck();
    await click('Book without payment');
    await settle();
    expect(lastAsked()).toMatchObject({ lessonCost: 0 });
    expect(form()).toHaveTextContent('Balance$300 owed');
    expect(form()).not.toHaveTextContent('Paid today');
  });

  it('another one starts with no method and with new numbers, never with the old ones', async () => {
    await toCheck();
    await choose('Zelle');
    await choose(/^Other/);
    await type(amountBox(), '75');
    await click('Record $75 and book');
    let release!: () => void;
    const until = new Promise<void>((ready) => (release = ready));
    school.holdWhen = (call) => (call === NUMBERS ? until : undefined);
    numbers(150, { owedAfter: 225 });
    await press('Book another');
    await settle();
    await pick(/^5:00 PM/);
    await press('Continue');
    await settle();
    expect(form()).not.toHaveTextContent('$150');
    await act(async () => release());
    await settle();
    expect(radios().slice(0, 3)).toEqual(['$150This lesson (chosen)', '$225All owed', 'OtherType it']);
    expect(buttons()).toEqual(['Choose how they paid', 'Book without payment']);
  });
});

describe('when something goes wrong', () => {
  const pay = async () => { await choose('Zelle'); await click('Record $150 and book'); };
  const mine = () => lesson('2026-12-29', 'scheduled', { id: 'l-new', startTime: '10:00:00', instructorId: 'i-dana' });
  const payment = (id: string, over: object = {}) => ({ id, amount: '150.00', paymentMethod: 'zelle', status: 'confirmed', ...over });

  it.each([PHONE, LAPTOP])('the time was taken, at %ipx: neither was saved, back to the times; the method stays and nothing is sent by itself', async (width) => {
    wide = width === LAPTOP;
    setWidth(width);
    school.fail['POST /lessons'] = 409;
    school.failWith = { conflictType: 'instructor_busy', error: 'Scheduling conflict' };
    await toCheck();
    await pay();
    expect(screen.getByTestId('booking-refusal')).toHaveTextContent(`${NEITHER} That time was just taken. Pick another one.`);
    delete school.fail['POST /lessons'];
    school.failWith = {};
    expect(booked()).toHaveLength(1);
    await pick(/1:30 PM/);
    if (!wide) { await press('Continue'); await settle(); }
    expect(booked()).toHaveLength(1);
    await click('Record $150 and book');
    expect(booked()).toHaveLength(2);
    expect(booked()[1]).toMatchObject({ startTime: '13:30:00', payment: { amount: 150, paymentMethod: 'zelle' } });
  });

  it.each([
    [500, 'Internal server error', `${NEITHER} Try again.`], [400, 'The payment amount is too large.', `${NEITHER} The payment amount is too large.`], [403, 'Not allowed', `${NEITHER} Not allowed`],
  ])('refused with %d: in plain words, neither was saved', async (code, error, words) => {
    school.fail['POST /lessons'] = code;
    school.failWith = { error };
    await toCheck();
    await pay();
    expect(screen.getByRole('alert')).toHaveTextContent(words);
    expect(screen.getByRole('alert')).toHaveFocus();
    expect(button('Record $150 and book')).toBeEnabled();
  });

  it('what was there before could not be read: nothing is sent', async () => {
    school.fail[PAYMENTS] = 500;
    await toCheck();
    await pay();
    expect(booked()).toEqual([]);
    expect(screen.getByRole('alert')).toHaveTextContent(`${NEITHER} Try again.`);
    delete school.fail[PAYMENTS];
    await click('Record $150 and book');
    expect(booked()).toHaveLength(1);
  });

  describe.each([PHONE, LAPTOP])('no answer came back, at %ipx', (width) => {
    beforeEach(() => { wide = width === LAPTOP; setWidth(width); });
    /** Sends it; the answer is lost, and `did` is what the server did. */
    const lose = async (did: () => void = () => undefined) => {
      school.lost['POST /lessons'] = did;
      await toCheck();
      await pay();
      expect(screen.getByRole('alert')).toHaveTextContent(LOST);
      expect(buttons()).toEqual(['Check now']);
    };

    it('it can only be checked: nothing can be sent, also not at another time', async () => {
      await lose();
      expect(radios()).toEqual([]);
      if (wide) await press(/1:30 PM/);
      else {
        await press('Back');
        await press(/1:30 PM/);
        await press('Continue');
        await settle();
      }
      expect(buttons()).toEqual(['Check now']);
      expect(booked()).toHaveLength(1);
    });

    it('the time, the instructor and the details stay as they were sent, so "Check now" stays too', async () => {
      await lose();
      if (!wide) await press('Back');
      fireEvent.change(screen.getByRole('combobox', { name: 'Instructor' }), { target: { value: 'i-ben' } });
      await settle();
      expect(screen.getByRole('combobox', { name: 'Instructor' })).toHaveValue('');
      expect(screen.queryByRole('button', { name: wide ? /^Lesson details/ : 'Change the lesson details' })).toBeNull();
      if (!wide) { await press('Continue'); await settle(); }
      expect(screen.queryByRole('button', { name: 'Change the lesson details' })).toBeNull();
      expect(buttons()).toEqual(['Check now']);
    });

    it('both are there: booked, with the payment and the real balance', async () => {
      school.payments['s-mia-minor'] = [payment('p-old')];
      await lose(() => { school.lessons['s-mia-minor'] = [mine()]; school.payments['s-mia-minor'] = [payment('p-old'), payment('p-new')]; });
      numbers(0, { owedAfter: 0 });
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      await click('Check now');
      expect(form()).toHaveTextContent('Paid today$150, ZelleBalancePaid');
      await press('Receipt');
      expect(open).toHaveBeenCalledWith('/payments/p-new/receipt', '_blank', 'noopener');
      expect(booked()).toHaveLength(1);
      await press('Done');
    });

    it('the lesson is there, the payment is not: an older payment just like it is not taken for it', async () => {
      school.payments['s-mia-minor'] = [payment('p-old')];
      await lose(() => { school.lessons['s-mia-minor'] = [mine()]; });
      numbers(0, { owedAfter: 150 });
      await click('Check now');
      expect(screen.getByRole('heading', { name: 'Lesson booked' })).toBeInTheDocument();
      expect(form()).not.toHaveTextContent('Paid today');
      expect(form()).toHaveTextContent('Balance$150 owed');
      expect(screen.queryByRole('button', { name: 'Receipt' })).toBeNull();
    });

    it('neither is there: it can be tried again', async () => {
      school.lessons['s-mia-minor'] = [lesson('2026-12-29', 'cancelled', { startTime: '10:00:00', instructorId: 'i-dana' }), lesson('2026-12-29', 'scheduled', { startTime: '15:00:00', instructorId: 'i-dana' })];
      await lose();
      school.lost = {};
      await click('Check now');
      expect(screen.getByRole('alert')).toHaveTextContent(`${NEITHER} You can try again.`);
      expect(booked()).toHaveLength(1);
      await click('Record $150 and book');
      expect(booked()).toHaveLength(2);
      expect(screen.getByRole('heading', { name: 'Lesson booked' })).toBeInTheDocument();
    });

    it('the check fails too: it says so, and can be done again', async () => {
      await lose(() => { school.lessons['s-mia-minor'] = [mine()]; });
      school.fail[LESSONS] = 500;
      await click('Check now');
      expect(screen.getByRole('alert')).toHaveTextContent("The check didn't work either. It may still have been booked.");
      expect(buttons()).toEqual(['Check now']);
      delete school.fail[LESSONS];
      await click('Check now');
      expect(screen.getByRole('heading', { name: 'Lesson booked' })).toBeInTheDocument();
    });

    it('it was saved after all, just after the check: a new press finds it, and sends nothing', async () => {
      await lose();
      await click('Check now');
      school.lost = {};
      school.lessons['s-mia-minor'] = [mine()];
      school.payments['s-mia-minor'] = [payment('p-new')];
      await click('Record $150 and book');
      expect(booked()).toHaveLength(1);
      expect(form()).toHaveTextContent('Paid today$150, Zelle');
    });
  });

  it.each([502, 503, 504])('%d is no answer either: it may have been saved', async (code) => {
    school.fail['POST /lessons'] = code;
    await toCheck();
    await pay();
    expect(screen.getByRole('alert')).toHaveTextContent(LOST);
    expect(buttons()).toEqual(['Check now']);
  });

  it('without a payment it is the same: it may have been booked', async () => {
    school.lost['POST /lessons'] = () => { school.lessons['s-mia-minor'] = [mine()]; };
    await toCheck();
    await click('Book without payment');
    expect(screen.getByRole('alert')).toHaveTextContent(LOST);
    await click('Check now');
    expect(screen.getByRole('heading', { name: 'Lesson booked' })).toBeInTheDocument();
    expect(form()).not.toHaveTextContent('Paid today');
  });

  it('"Check now" twice at once looks once', async () => {
    school.lost['POST /lessons'] = () => undefined;
    await toCheck();
    await pay();
    const before = count(PAYMENTS);
    await act(async () => { button('Check now').click(); button('Check now').click(); });
    await settle();
    expect(count(PAYMENTS)).toBe(before + 1);
  });
});

it('moving a lesson shows no payment and sends none', async () => {
  const existing = lesson('2026-12-28', 'scheduled', { cost: '150.00', instructorId: 'i-dana' }) as unknown as Lesson;
  await openForm({ preselectedStudent: mia(), existingLesson: existing, prefilledInstructorId: 'i-dana' });
  await pick(/^10:00 AM/);
  expect(form()).not.toHaveTextContent(/payment|lesson price/i);
  expect(count(NUMBERS)).toBe(0);
  await act(async () => button('Move the lesson').click());
  await waitFor(() => expect(sent(`PUT /lessons/${existing.id}`)).toHaveLength(1));
  expect('payment' in (sent(`PUT /lessons/${existing.id}`)[0] as object)).toBe(false);
});

it('the arrow keys and the names are the browser\'s own: real radio buttons, one group each', async () => {
  await toCheck();
  const [amounts, methods] = ['Amount', 'How they paid'].map((name) => within(screen.getByRole('radiogroup', { name })).getAllByRole('radio') as HTMLInputElement[]);
  for (const group of [amounts, methods]) {
    expect(new Set(group.map((r) => r.name)).size).toBe(1);
    expect(group.every((r) => r.type === 'radio' && r.name !== '')).toBe(true);
  }
  expect(amounts[0].name).not.toBe(methods[0].name);
  fireEvent.keyDown(methods[0], { key: 'Enter' });
  expect(booked()).toEqual([]);
});
