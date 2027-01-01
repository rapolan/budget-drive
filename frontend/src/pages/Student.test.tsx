// A student's own page (docs/ARCHITECTURE.md §111), over a fake server.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  add, asked, book, btw, hours, call, classroom, enrollment, fee, feeFlag, finish, guardian, installSchool, lesson, lessonOn, menuButton, menuButtons, minor, money, openAt, online, pay, payment, quiet,
  removeSchool, row, school, sent, setWidth, writes, findCard, type Row,
} from '@/test/studentsPage';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

// The forms have tests of their own: here, only what they are opened with.
vi.mock('@/components/students/StudentModal', () => ({
  StudentModal: ({ student, initialTab, onClose, canCloseOut, canSeeMoney }: Record<string, any>) => (
    <div data-testid="record" data-tab={initialTab} data-close-out={canCloseOut} data-money={canSeeMoney}>
      <p>Record of {student?.fullName ?? 'a new student'}</p>
      <button type="button" onClick={onClose}>Close record</button>
    </div>
  ),
}));
vi.mock('@/components/scheduling/SmartBookingForm', () => ({
  SmartBookingForm: ({ preselectedStudent, existingLesson, lastLesson, onBookingComplete, onCancel }: Record<string, any>) => (
    <div data-testid="booking" data-lesson={existingLesson?.id} data-prefilled={JSON.stringify([lastLesson?.id, lastLesson?.duration])}>
      <p>Booking for {preselectedStudent?.fullName}</p>
      <button type="button" onClick={() => onBookingComplete('l-new')}>Book it</button>
      <button type="button" onClick={onCancel}>Cancel booking</button>
    </div>
  ),
}));
vi.mock('@/components/payments/PaymentModal', () => ({
  PaymentModal: ({ isOpen, student, onClose }: Record<string, any>) => isOpen && <div data-testid="payment"><input aria-label="Amount" autoFocus /><p>Payment of {student.fullName}</p><button type="button" onClick={onClose}>Close payment</button></div>,
}));
vi.mock('@/components/payments/PaymentHistoryModal', () => ({
  PaymentHistoryModal: ({ isOpen, student }: Record<string, any>) => isOpen && <p>Every payment of {student.fullName}</p>,
}));
vi.mock('@/components/lessons/LessonDetailsPanel', () => ({
  LessonDetailsPanel: ({ lesson: l, onReschedule, onClose }: Record<string, any>) => <div><p>Details of {l.id}</p><button type="button" onClick={() => onReschedule(l)}>Move it</button><button type="button" onClick={onClose}>Close lesson</button></div>,
}));

const user = () => userEvent.setup();
const press = (el: HTMLElement) => user().click(el);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const part = (name: string) => screen.getByRole('region', { name });
const pages = { '/students': StudentsPage, '/students/:id': StudentPage };
const idOf = (name: string) => `s-${name.toLowerCase().replace(/\W+/g, '-')}`;
/** Waits for the name; everything else may still be on its way. */
const open = async (student: Row, at: { state?: object; before?: string[] } = {}) => {
  school.rows = [...school.rows.filter((r) => r.id !== student.id), student];
  const view = openAt(pages, { pathname: `/students/${student.id}`, state: at.state }, at.before);
  await screen.findByRole('heading', { level: 1, name: student.fullName });
  return view;
};
const settled = () => waitFor(() => expect(document.querySelector('[aria-busy="true"], .animate-pulse')).toBeNull());
const hold = () => {
  let release!: () => void;
  const until = new Promise<void>((r) => (release = r));
  return { until, release: () => act(async () => release()) };
};

const mia = (over: object = {}) => row('Mia Minor', { ...minor, ...btw(1, 3), nextLesson: { ...lessonOn('2026-12-26', '09:00:00'), id: 'l-2026-12-26' }, scheduledLessons: 1, ...over });
const nora = (over: object = {}) => row('Nora Hayes', { ...book(), ...btw(2, 2, 'lessons'), ...over });

beforeEach(() => {
  installSchool();
  school.guardians['s-mia-minor'] = [guardian('Bert', '(555) 010-0008', { relationship: 'father' }), guardian('Asha', '(555) 010-0009', { isPrimary: true, email: 'asha@example.com' })];
  school.lessons['s-mia-minor'] = [
    lesson('2026-12-26', 'scheduled', { pickupAddress: '342 Test Ave' }),
    lesson('2026-12-19', 'completed', { instructorNote: 'Smooth stops. Practice left turns.' }),
    lesson('2026-12-14', 'no_show'),
  ];
  school.lessons['s-nora-hayes'] = [lesson('2026-12-17', 'completed'), lesson('2026-12-10', 'completed')];
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.useRealTimers();
});

describe('who it is, in one line', () => {
  it.each<[string, () => Row, string, string?]>([
    ['a minor on the hours track', () => mia(), '16 years old|2 lessons to go', '1 lesson done, 2 to go'],
    ['nothing yet', () => mia(btw(0, 3)), '16 years old|3 lessons to go', 'No lessons yet, 3 to go'],
    ['short lessons', () => mia(hours(3, 6, 3)), '16 years old|2 lessons to go', '3 lessons done, 2 to go'],
    ['all hours done, something else first', () => mia({ ...btw(3, 3), nextLesson: null }), '16 years old|All hours done', '3 lessons done'],
    ['an adult on the lessons track', () => nora(), '36 years old', '2 lessons done'],
    ['no birth date', () => mia({ dateOfBirth: null }), 'Birth date missing|2 lessons to go', '1 lesson done, 2 to go'],
    ['driver education only', () => row('Dee Class', { ...minor, ...classroom(2) }), '16 years old|Driver education'],
    ['driver education online', () => row('Olga Online', online('5.5')), '36 years old|Driver education'],
    ['both programs', () => row('Bo Both', { ...minor, ...classroom(2), ...btw(1, 3) }), '16 years old|2 lessons to go', '1 lesson done, 2 to go'],
    ['no program', () => row('Newt New', { ...add('no_program'), progress: undefined, activeEnrollment: null }), '36 years old|No program yet'],
    ['paused', () => row('Pia Paused', { ...quiet(), reason: { code: 'suspended' }, progress: undefined, activeEnrollment: null }), '36 years old|Program suspended'],
    ['dropped', () => row('Dora Dropped', { lifecycleStatus: 'dropped', group: null, closeOut: { id: 'c', reasonCode: 'moved_away', note: null, closedOnDate: '2026-12-04', closedByName: 'Sam Owner' } }), '36 years old|Dropped Dec 4'],
    ['completed', () => row('Cora Completed', { lifecycleStatus: 'completed', group: null }), '36 years old|Completed'],
    ['archived', () => row('Arno Archived', { lifecycleStatus: 'archived', group: null, archivedAt: '2026-01-15T00:00:00.000Z' }), '36 years old|Archived'],
  ])('%s', async (_what, student, words, lessons) => {
    await open(student());
    expect([...screen.getByTestId('who').children].map((part) => part.textContent).join('|')).toBe(words);
    if (lessons) expect(screen.getByTestId('lessons')).toHaveTextContent(new RegExp(`^${lessons}$`));
  });

  // What left the line under the name is still on the page.
  it('the program and the hours of an online class are at Programs', async () => {
    school.enrollments['s-olga-online'] = [enrollment({ id: 'de-1', programType: 'driver_education', deDeliveryMode: 'online' })];
    await open(row('Olga Online', online('5.5')));
    await settled();
    expect(part('Programs')).toHaveTextContent('Online class, 5.5 hours');
  });

  it('one h1, the ring of the cards, and the focus on the name', async () => {
    await open(mia());
    await settled();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('img', { name: '2 of 6 driving hours', hidden: true })).toHaveTextContent('2/6hours');
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('a long name is written out', async () => {
    const long = 'Maximiliana-Alexandrina Featherstonehaugh-Cholmondeley';
    await open(row(long));
    expect(screen.getByRole('heading', { level: 1 }).className).toMatch(/break-words|overflow-wrap/);
    expect(screen.getByRole('main').innerHTML).not.toMatch(/truncate|line-clamp|text-ellipsis/);
  });
});

describe('Next lesson', () => {
  it('day, time, instructor and pickup; it opens that lesson', async () => {
    await open(mia());
    await settled();
    expect(part('Next lesson')).toHaveTextContent('Sat, Dec 26, 9:00 AM');
    expect(part('Next lesson')).toHaveTextContent('Dana Kim, pickup at 342 Test Ave');
    await press(within(part('Next lesson')).getByRole('button', { name: /^Open lesson/ }));
    expect(await screen.findByText('Details of l-2026-12-26')).toBeInTheDocument();
  });

  it('pickup at home is said as that', async () => {
    await open(mia({ addressLine1: '342 Test Ave' }));
    await settled();
    expect(part('Next lesson')).toHaveTextContent('Dana Kim, pickup at home');
  });

  it('none: "None booked", and the day of the last lesson that took place', async () => {
    await open(nora());
    await settled();
    expect(part('Next lesson')).toHaveTextContent('None booked');
    expect(part('Next lesson')).toHaveTextContent('Last lesson Thu, Dec 17');
  });

  it('an adult who may be done: Finish, for the owner; it asks first and sends once', async () => {
    await open(nora());
    await press(within(part('Next lesson')).getByRole('button', { name: 'Finish Nora Hayes' }));
    const ask = await screen.findByRole('dialog', { name: "Finish Nora Hayes's program?" });
    expect(writes()).toEqual([]);
    const yes = within(ask).getByRole('button', { name: 'Finish program' });
    await within(ask).findByText('Nora moves from Active to Completed.');
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(writes()).toEqual(['POST /enrollments/btw-1/complete']));
  });

  it('no Finish while a lesson is booked, for a minor who is not done, or without a birth date', async () => {
    for (const student of [nora({ ...btw(2, 3, 'lessons'), nextStep: null, reason: null, nextLesson: lessonOn('2026-12-26'), scheduledLessons: 1 }), mia({ nextLesson: null, ...book(btw(1, 3)) }), nora({ dateOfBirth: null })]) {
      await open(student);
      expect(screen.queryByRole('button', { name: /^Finish/ })).toBeNull();
      cleanup();
    }
  });

  it('all hours done: it says so, and Finish is the main button of the page', async () => {
    await open(mia({ ...finish(), nextLesson: null }));
    expect(part('Next lesson')).toHaveTextContent('All 6 hours are done');
    expect(within(part('Next lesson')).queryByRole('button')).toBeNull();
    expect(button('Finish program')).toBeInTheDocument();
  });
});

describe('Balance, only from student.balance', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['paid', {}, 'Paid'],
    ['owes', pay(150, true), 'Owes $150'],
    ['credit', { balance: money({ credit: 300 }) }, '$300 credit'],
    ['cents', pay(150.5, true), 'Owes $150.50'],
    ['a fee and nothing else', fee(50), 'Fee due $50'],
    ['nothing ever paid', { balance: money({ hasMoneyHistory: false }) }, 'No payments yet'],
    ['not known', { balance: money({ unknown: true }) }, 'Balance unknown'],
  ])('%s', async (_what, over, words) => {
    await open(row('Pat Payer', over));
    expect(within(part('Balance')).getByTestId('answer')).toHaveTextContent(words);
    if (words !== 'Paid') expect(part('Balance')).not.toHaveTextContent(/\bPaid\b/);
  });

  it('a credit and an unpaid fee: both, the fee named in amber, and "See fee" opens the fee dialog', async () => {
    school.fees['s-mia-minor'] = [feeFlag(50)];
    await open(mia({ ...fee(50), balance: money({ credit: 300 }) }));
    await settled();
    expect(part('Balance')).toHaveTextContent('$300 credit');
    const named = within(part('Balance')).getByText('$50 no-show fee not paid');
    expect(named.className).toContain('status-warning-text');
    await press(within(part('Balance')).getByRole('button', { name: 'See fee' }));
    expect(await screen.findByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
  });

  it('a payment that was for a fee is named as the fee, one for lessons is not', async () => {
    school.payments['s-mia-minor'] = [payment('2026-12-04', 50, { paymentType: 'cancellation_fee', feeKind: 'late_cancellation' }), payment('2026-12-03', 90, { paymentType: 'cancellation_fee' })];
    await open(mia());
    await settled();
    if (screen.queryByRole('button', { name: /^Payments/ })) await press(button(/^Payments/));
    expect(await screen.findByText(/^Zelle, late-cancellation fee/)).toBeInTheDocument();
    expect(screen.getAllByText(/late-cancellation fee/)).toHaveLength(1);
  });

  it('"Last paid" under the balance is the last one for lessons, not a fee', async () => {
    school.payments['s-mia-minor'] = [payment('2026-12-04', 50, { paymentType: 'cancellation_fee', feeKind: 'no_show' }), payment('2026-12-03', 90)];
    await open(mia());
    await settled();
    expect(part('Balance')).toHaveTextContent('Last paid Dec 3, $90');
  });

  it('two unpaid fees are counted, not one of them named', async () => {
    school.fees['s-mia-minor'] = [feeFlag(50), feeFlag(30, { id: 'fee-2', reason: 'late_cancellation' })];
    await open(mia(fee(80)));
    await settled();
    expect(part('Balance')).toHaveTextContent('2 fees not paid, $80');
  });

  it('the last payment that counts, not one that was voided', async () => {
    school.payments['s-nora-hayes'] = [payment('2026-12-20', 90, { displayStatus: 'voided' }), payment('2026-12-17', 300)];
    await open(nora());
    await settled();
    expect(part('Balance')).toHaveTextContent('Last paid Dec 17, $300');
  });
});

describe('who to call', () => {
  const who = () => screen.getByTestId('who-to-call');
  it('a minor: the primary guardian, with their number', async () => {
    await open(mia());
    await settled();
    expect(who()).toHaveTextContent('Mother');
    expect(who()).toHaveTextContent('Asha Lee');
    expect(who()).toHaveTextContent('(555) 010-0009');
    expect(within(who()).getByRole('link', { name: 'Call Asha Lee' })).toHaveAttribute('href', 'tel:5550100009');
    expect(within(who()).getByRole('link', { name: 'Text Asha Lee' })).toHaveAttribute('href', 'sms:5550100009');
  });

  it('an adult: the student', async () => {
    await open(nora());
    await settled();
    expect(who()).toHaveTextContent('(555) 010-0001');
    expect(within(who()).getByRole('link', { name: 'Call Nora Hayes' })).toBeInTheDocument();
  });

  it('a minor without a guardian: said, with Add, which opens the panel where one is added', async () => {
    school.guardians = {};
    await open(mia({ needsGuardian: true, ...add('no_guardian') }));
    await settled();
    expect(who()).toHaveTextContent('Guardian missing');
    expect(within(who()).queryByRole('link')).toBeNull();
    await press(within(who()).getByRole('button', { name: 'Add' }));
    expect(within(screen.getByRole('dialog', { name: 'Edit contact and address' })).getByRole('heading', { name: 'Add a parent or guardian' })).toBeInTheDocument();
  });

  it('no number: said, and nothing to press', async () => {
    school.guardians['s-mia-minor'] = [guardian('Asha', null, { isPrimary: true })];
    await open(mia());
    await settled();
    expect(who()).toHaveTextContent('No phone number');
    expect(within(who()).queryByRole('link')).toBeNull();
    cleanup();
    await open(nora({ phone: null }));
    expect(who()).toHaveTextContent('No phone number');
    expect(within(who()).queryByRole('link')).toBeNull();
  });
});

describe('what needs attention', () => {
  it.each([
    [{ code: 'permit_expired', date: '2026-12-01' }, 'Permit expired Dec 1'],
    [{ code: 'no_show', date: '2026-12-24' }, 'No-show today'],
    [{ code: 'cancelled', date: '2026-12-20' }, 'Lesson cancelled Dec 20'],
    [{ code: 'lesson_gap', date: '2026-12-01', days: 23 }, 'No lesson for 23 days'],
  ])('%j: one amber line, and marking it contacted sends one request and reads both again', async (reason, words) => {
    await open(nora(call(reason)));
    const line = screen.getByTestId('attention');
    expect(line).toHaveTextContent(words);
    expect(line.innerHTML + line.className).toContain('status-warning');
    const before = sent('GET /students/s-nora-hayes/overview').length;
    const mark = within(line).getByRole('button', { name: 'Mark as contacted' });
    fireEvent.click(mark);
    fireEvent.click(mark);
    await waitFor(() => expect(sent('GET /students/s-nora-hayes/overview').length).toBeGreaterThan(before));
    expect(writes()).toEqual(['POST /students/s-nora-hayes/contacted']);
  });

  const openAlert = { noShowAlert: { notificationId: 'n-1', date: '2026-12-24' } };
  const CONTACTED = 'POST /students/s-nora-hayes/contacted';
  const noraIs = (over: object) => (school.rows = [nora(over)]);

  it('a no-show with its alert: one button, one press, and the line is gone, also after a reload', async () => {
    school.after[CONTACTED] = () => {
      noraIs({ contactedOn: '2026-12-24' });
      return { onList: false, back: { date: '2027-01-01', reason: 'no_show' } };
    };
    await open(nora(call({ code: 'no_show', date: '2026-12-24' }, openAlert)));
    expect(within(screen.getByTestId('attention')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mark as contacted']);
    await press(button('Mark as contacted'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nora marked as contacted. If no lesson is booked, Nora is back on the list on Jan 1, 2027.');
    expect(screen.queryByTestId('attention')).toBeNull();
    expect(writes()).toEqual([CONTACTED]);
    cleanup();
    await open(school.rows[0]);
    expect(screen.queryByTestId('attention')).toBeNull();
  });

  it.each([
    ['nothing would bring them back', { onList: false, back: null }, 'Nora marked as contacted.'],
    ['the server could not say', null, 'Nora marked as contacted.'],
    ['the permit expires first', { onList: false, back: { date: '2026-12-29', reason: 'permit_expired' } }, 'Nora marked as contacted. The permit runs out, so Nora is back on the list on Dec 29.'],
    ['the permit has expired', { onList: true, back: null }, 'Nora marked as contacted. Nora stays on the list until the permit date is updated.'],
  ])('the message says only what is true: %s', async (_what, answer, words) => {
    school.answers[CONTACTED] = answer;
    await open(nora(call({ code: 'cancelled', date: '2026-12-20' })));
    await press(button('Mark as contacted'));
    expect((await screen.findByRole('alert')).querySelector('p')!.textContent).toBe(words);
  });

  describe('an expired permit', () => {
    const expired = (over: object = {}) => nora(call({ code: 'permit_expired', date: '2026-12-12' }, over));
    const line = () => screen.getByTestId('attention');

    it('stays, says that they were contacted, and has no button, also after a reload', async () => {
      school.after[CONTACTED] = () => {
        school.rows = [expired({ contactedOn: '2026-12-24' })];
        return { onList: true, back: null };
      };
      await open(expired());
      await press(button('Mark as contacted'));
      await waitFor(() => expect(line()).toHaveTextContent('Permit expired Dec 12. Contacted today.'));
      expect(within(line()).queryByRole('button')).toBeNull();
      cleanup();
      await open(school.rows[0]);
      expect(line()).toHaveTextContent(/^Permit expired Dec 12\. Contacted today\.$/);
      expect(within(line()).queryByRole('button')).toBeNull();
    });

    it.each([['2026-12-23', 'yesterday'], ['2026-12-19', 'Dec 19']])('contacted on %s: %s', async (contactedOn, words) => {
      await open(expired({ contactedOn }));
      expect(line()).toHaveTextContent(`Permit expired Dec 12. Contacted ${words}.`);
    });

    it('a no-show since then: said, and the button is back, because its alert is open', async () => {
      await open(expired({ contactedOn: '2026-12-19', ...openAlert }));
      expect(line()).toHaveTextContent('Permit expired Dec 12. No-show today.');
      expect(within(line()).getByRole('button', { name: 'Mark as contacted' })).toBeEnabled();
    });

    it('a viewer sees what they saw, and no button', async () => {
      school.role = 'viewer';
      await open(expired({ contactedOn: '2026-12-24' }));
      expect(line()).toHaveTextContent(/^Permit expired Dec 12$/);
    });
  });

  it('a save that fails is said', async () => {
    school.fail['POST /students/s-nora-hayes/contacted'] = 500;
    await open(nora(call({ code: 'lesson_gap', date: '2026-12-01', days: 23 })));
    await press(button('Mark as contacted'));
    expect(await screen.findByRole('alert')).toHaveTextContent("The server had a problem, so this didn't save. Try again.");
    expect(screen.getByTestId('attention')).toHaveTextContent('No lesson for 23 days');
    expect(button('Mark as contacted')).toBeEnabled();
  });

  it.each([['on track', nora({ nextStep: null, reason: null })], ['quiet', nora(quiet())], ['to book', nora()]])('%s: no line', async (_what, student) => {
    await open(student);
    expect(screen.queryByTestId('attention')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark as contacted' })).toBeNull();
  });
});

describe('Lessons', () => {
  it('the last one done with its note, the booked one with Reschedule, and the one not booked with Book', async () => {
    await open(mia(btw(1, 3, 'hours', 1)));
    await settled();
    const rows = within(part('Lessons')).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toHaveLength(4);
    expect(rows[3]).toBe('Add hours from another school');
    expect(rows[0]).toMatch(/Sat, Dec 19, 9:00 AM.*Dana Kim, 2 hours.*Smooth stops. Practice left turns\./);
    expect(rows[1]).toMatch(/Sat, Dec 26, 9:00 AM.*Reschedule/);
    expect(rows[2]).toMatch(/Lesson 3.*2 more hours to book.*Book/);
    await press(within(part('Lessons')).getByRole('button', { name: /^Reschedule/ }));
    expect(await screen.findByTestId('booking')).toHaveAttribute('data-lesson', 'l-2026-12-26');
    await press(button('Cancel booking'));
    await press(within(part('Lessons')).getByRole('button', { name: 'Book lesson 3' }));
    // From the student's last lesson.
    expect((await screen.findByTestId('booking')).dataset.prefilled).toBe('["l-2026-12-26","120.00"]');
  });

  it('an older lesson of another kind says so; a normal one says nothing (§119)', async () => {
    school.lessons['s-mia-minor'] = [
      lesson('2026-12-28', 'scheduled', { lessonType: 'road_test_prep' }), lesson('2026-12-26', 'scheduled', { lessonType: 'classroom' }), lesson('2026-12-19', 'completed'),
    ];
    await open(mia());
    await settled();
    const rows = within(part('Lessons')).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows[0]).toMatch(/Dana Kim, 2 hours(?!, )/);
    expect(rows[0]).not.toMatch(/count/);
    expect(rows[1]).toContain("Dana Kim, 2 hours, classroomDoesn't count toward driving hours");
    expect(rows[2]).toContain("Dana Kim, 2 hours, road test prepDoesn't count toward driving hours");
  });

  it('an older lesson of another kind that is booked is not one of the planned ones: Lesson 3 is still to book (§121)', async () => {
    school.lessons['s-mia-minor'] = [
      lesson('2026-12-26', 'scheduled', { lessonType: 'classroom' }), lesson('2026-12-19', 'completed'), lesson('2026-12-12', 'completed'), lesson('2026-12-05', 'completed', { lessonType: 'classroom' }),
    ];
    await open(mia({ ...btw(2, 3), ...book(), scheduledLessons: 1, scheduledDrivingLessons: 0, nextLesson: lessonOn('2026-12-26') }));
    await settled();
    const rows = within(part('Lessons')).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toHaveLength(4);
    // No number in its circle.
    expect(rows[1]).toMatch(/^Sat, Dec 26, 9:00 AM/);
    expect(rows[2]).toMatch(/^3Lesson 32 more hours to bookBook$/);
  });

  it('no row for a lesson to book on the lessons track, once all are booked, or after they left', async () => {
    for (const student of [nora(), mia(btw(1, 2, 'hours', 1)), mia({ lifecycleStatus: 'dropped', group: null })]) {
      await open(student);
      await settled();
      expect(part('Lessons')).not.toHaveTextContent('to book');
      cleanup();
    }
  });

  it('a past lesson nobody marked is there and says so', async () => {
    school.lessons['s-mia-minor'].push(lesson('2026-12-22', 'scheduled'));
    await open(mia());
    await settled();
    expect(within(part('Lessons')).getByText(/Not marked yet/)).toBeInTheDocument();
  });

  it('All lessons: every one of them here, with what became of it', async () => {
    school.lessons['s-mia-minor'].push(lesson('2026-12-03', 'cancelled', { cancelReason: 'student_requested' }));
    await open(mia());
    await settled();
    await press(within(part('Lessons')).getByRole('button', { name: 'All lessons' }));
    const all = part('Lessons').textContent!;
    for (const words of ['Sat, Dec 26', 'Sat, Dec 19', 'Mon, Dec 14', 'No-show', 'Thu, Dec 3', 'Cancelled', 'Student asked to cancel']) expect(all).toContain(words);
    await press(within(part('Lessons')).getByRole('button', { name: 'Fewer lessons' }));
    expect(part('Lessons')).not.toHaveTextContent('Dec 14');
  });

  it('never the whole school’s lessons or students', async () => {
    await open(mia());
    await settled();
    const calls = school.calls.map((c) => c.call);
    expect(calls).not.toContain('GET /lessons');
    expect(calls).not.toContain('GET /students');
    expect(calls).not.toContain('GET /students/overview');
    expect(new Set(calls).size).toBe(calls.length);
  });
});

describe('Payments', () => {
  it('the latest few and every unpaid fee, marked "not paid"; All payments opens the history', async () => {
    school.payments['s-mia-minor'] = [1, 2, 3, 4, 5].map((n) => payment(`2026-12-0${n}`, n * 100)).reverse();
    school.fees['s-mia-minor'] = [feeFlag(50), feeFlag(20, { id: 'fee-2', status: 'waived', waivedOn: '2026-12-15', markedByName: 'Sam Owner' })];
    await open(mia(fee(50)));
    await settled();
    const text = part('Payments').textContent!;
    expect(text).toContain('No-show fee, not paid');
    expect(text).toContain('$500');
    expect(text).not.toContain('$100');
    expect(text).not.toContain('$20');
    await press(within(part('Payments')).getByRole('button', { name: 'All payments' }));
    expect(await screen.findByText('Every payment of Mia Minor')).toBeInTheDocument();
  });

  it.each([
    ['owner', 'Refund credit', { balance: money({ credit: 90 }) }],
    ['admin', 'Write off', { ...pay(90, false), writeOffAvailable: true, lifecycleStatus: 'dropped' }],
    ['staff', 'Request credit refund', { balance: money({ credit: 90 }) }],
    ['staff', 'Request write-off', { ...pay(90, false), writeOffAvailable: true, lifecycleStatus: 'dropped' }],
  ] as const)('%s: %s, by the rule of the Balance box', async (role, name, over) => {
    school.role = role;
    await open(row('Pat Payer', over));
    await settled();
    expect(within(part('Payments')).getByRole('button', { name })).toBeInTheDocument();
  });

  it('an archived student: the balance stays, and nothing about money can be pressed', async () => {
    await open(row('Arno Archived', { lifecycleStatus: 'archived', group: null, archivedAt: '2026-01-15T00:00:00.000Z', balance: money({ credit: 90 }) }));
    await settled();
    expect(part('Balance')).toHaveTextContent('$90 credit');
    expect(screen.queryByRole('button', { name: /refund|write|take a payment|book a lesson/i })).toBeNull();
    await press(within(part('Payments')).getByRole('button', { name: 'All payments' }));
    expect(await screen.findByText('Every payment of Arno Archived')).toBeInTheDocument();
  });
});

describe('the rest of it', () => {
  it('Contact and address: everybody and everything there is', async () => {
    school.linked = { 'g-Asha': [{ id: 's-mia-minor', fullName: 'Mia Minor' }, { id: 's-ben-minor', fullName: 'Ben Minor' }], 'g-Bert': [{ id: 's-ben-minor', fullName: 'Ben Minor' }] };
    await open(mia({
      addressLine1: '342 Test Ave', city: 'National City', state: 'CA', zipCode: '91950',
      pickupAddressDifferentFromHome: true, pickupAddressLine1: '9 School Rd', pickupCity: 'Chula Vista', pickupState: 'CA',
      emergencyContactFirstName: 'Uma', emergencyContactLastName: 'Uncle', emergencyContactPhone: '(555) 010-0077', emergencyContact2FirstName: 'Ted', emergencyContact2Phone: '(555) 010-0078',
    }));
    await settled();
    const text = part('Contact and address').textContent!;
    for (const words of ['(555) 010-0001', 'mia@example.com', 'Asha Lee', 'Bert Lee', 'Father', '342 Test Ave, National City, CA, 91950', '9 School Rd, Chula Vista, CA', 'Uma Uncle', '(555) 010-0077', 'Ted', '(555) 010-0078'])
      expect(text).toContain(words);
    await waitFor(() => expect(within(part('Contact and address')).getAllByRole('link', { name: 'Ben Minor' })).toHaveLength(1));
    expect(within(part('Contact and address')).getByRole('link', { name: 'Ben Minor' })).toHaveAttribute('href', '/students/s-ben-minor');
    expect(within(part('Contact and address')).queryByRole('link', { name: 'Mia Minor' })).toBeNull();
  });

  it('Permit and DMV: birth date, permit, hours and certificates, or that they are missing', async () => {
    school.enrollments['s-mia-minor'] = [enrollment({ id: 'btw-1', completed: true, status: 'completed' })];
    school.certificates = { 'btw-1': { id: 'c1', enrollmentId: 'btw-1', serialNumber: 'T-1001', status: 'issued', issueDate: '2026-12-20T00:00:00.000Z' } };
    await open(mia({ learnerPermitNumber: 'TEST-1', learnerPermitExpiration: '2027-03-01T00:00:00.000Z' }));
    await settled();
    await waitFor(() => expect(part('Permit and DMV')).toHaveTextContent('T-1001'));
    const text = part('Permit and DMV').textContent!;
    for (const words of ['May 5, 2010', 'TEST-1', 'Mar 1, 2027', '2 of 6 done', 'Dec 20, 2026']) expect(text).toContain(words);
    cleanup();
    await open(mia({ dateOfBirth: null }));
    await settled();
    expect(part('Permit and DMV')).toHaveTextContent('Birth dateMissing');
    expect(part('Permit and DMV')).toHaveTextContent('PermitNot entered yet');
  });

  it('Programs: every enrollment and its state', async () => {
    school.enrollments['s-mia-minor'] = [
      enrollment(),
      enrollment({ id: 'de-1', programType: 'driver_education', deDeliveryMode: 'classroom', status: 'completed', completed: true, completionDate: '2026-11-20' }),
      enrollment({ id: 'btw-0', status: 'withdrawn', withdrawnReason: 'Moved for the summer' }),
    ];
    await open(mia());
    await settled();
    const items = within(part('Programs')).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatch(/Behind the wheel.*Active/);
    expect(items[1]).toMatch(/Driver education.*Completed Nov 20/);
    expect(items[2]).toMatch(/Withdrawn.*Moved for the summer/);
  });

  it('18 by now and not enough booked: said, and the choice is in the form', async () => {
    await open(mia({ dateOfBirth: '2008-01-01T00:00:00.000Z', nextLesson: null, ...btw(1, 3) }));
    await settled();
    expect(part('Programs')).toHaveTextContent(/turned 18/i);
    await press(within(part('Programs')).getByRole('button', { name: 'Choose' }));
    expect(screen.getByTestId('record')).toHaveAttribute('data-tab', 'progress');
  });

  it('Notes and History', async () => {
    school.fees['s-mia-minor'] = [feeFlag(50, { status: 'waived', waivedOn: '2026-12-15', markedByName: 'Sam Owner' })];
    await open(mia({ notes: 'Gets car sick.\nFront seat.', createdByName: 'Olive Owner', createdAt: '2026-12-02T05:00:00.000Z', updatedByName: 'Sid Staff', updatedAt: '2026-12-24T01:00:00.000Z' }));
    await settled();
    expect(part('Notes')).toHaveTextContent('Gets car sick. Front seat.');
    // 5:00 UTC on Dec 2 is still Dec 1 at the school.
    expect(part('History')).toHaveTextContent('Added Dec 1 by Olive Owner');
    expect(part('History')).toHaveTextContent('Last edited yesterday by Sid Staff');
    expect(part('History')).toHaveTextContent(/\$50 no-show, Dec 14 - Waived Dec 15 by Sam Owner/);
  });

  // The other parts have a panel of their own: Student.edit.test.tsx.
  // Edit at Programs: Student.programs.test.tsx.
});

describe('who sees what', () => {
  const everything = () => mia({ ...fee(50), balance: money({ credit: 300 }), noShowAlert: { notificationId: 'n-1', date: '2026-12-14' }, ...btw(3, 3), scheduledLessons: 0, nextLesson: null, canDelete: true });
  const menu = async () => {
    await press(button('More actions for Mia Minor'));
    return menuButtons();
  };
  it.each([
    ['owner', ['Finish program', 'Waive', 'Mark paid', 'Call', 'Text', 'Email', 'Edit contact info', 'Full record', 'No-show follow-up', 'Drop student', 'Delete']],
    ['admin', ['Finish program', 'Waive', 'Mark paid', 'Call', 'Text', 'Email', 'Edit contact info', 'Full record', 'No-show follow-up', 'Drop student', 'Delete']],
    ['staff', ['Finish program', 'Mark paid', 'Call', 'Text', 'Email', 'Edit contact info', 'Full record', 'No-show follow-up']],
    ['viewer', ['Call', 'Text', 'Email']],
  ] as const)('%s: the menu of the list', async (role, items) => {
    school.role = role;
    await open(everything());
    expect(await menu()).toEqual(items);
  });

  it('a finished program can still be archived or held: in the form, from the menu', async () => {
    school.enrollments['s-mia-minor'] = [enrollment({ completed: true, status: 'completed' })];
    await open(mia());
    await settled();
    await press(button('More actions for Mia Minor'));
    await press(menuButton('Archive or hold'));
    expect(screen.getByTestId('record')).toHaveAttribute('data-tab', 'progress');
  });

  it('owner and staff see the money; both can finish a program', async () => {
    for (const role of ['owner', 'staff'] as const) {
      school.role = role;
      await open(nora({ balance: money({ credit: 300 }) }));
      await settled();
      expect(part('Balance')).toHaveTextContent('$300 credit');
      expect(part('Payments')).toBeInTheDocument();
      expect(button('Take a payment')).toBeInTheDocument();
      expect(screen.queryAllByRole('button', { name: /^Finish/ })).toHaveLength(1);
      cleanup();
    }
  });

  it('a viewer reads the page without money and without a button that writes, and is refused nothing', async () => {
    school.role = 'viewer';
    school.enrollments['s-mia-minor'] = [enrollment()];
    school.fees['s-mia-minor'] = [feeFlag(50)];
    await open(mia({ ...call({ code: 'no_show', date: '2026-12-14' }), hasOutstandingFee: true, outstandingFeeAmount: '50', balance: money({ owed: 300 }) }));
    await settled();
    const main = screen.getByRole('main');
    expect(main.textContent).not.toMatch(/\$|Paid|Owes|fee/i);
    expect(screen.queryByRole('region', { name: 'Balance' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Payments' })).toBeNull();
    expect(screen.queryByRole('button', { name: /book|payment|edit|reschedule|contacted|finish|add/i })).toBeNull();
    expect(within(main).queryAllByRole('button').every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
    expect(school.refused).toEqual([]);
  });
});

describe('loading and failing', () => {
  it('while the student loads nothing is claimed', async () => {
    const slow = hold();
    school.rows = [nora()];
    school.holdWhen = () => slow.until;
    openAt(pages, '/students/s-nora-hayes');
    expect(await screen.findByRole('status', { name: 'Loading the student' })).toBeInTheDocument();
    expect(screen.getByRole('main').textContent).not.toMatch(/Paid|None|missing|yet|No /);
    await slow.release();
    expect(await screen.findByRole('heading', { level: 1, name: 'Nora Hayes' })).toBeInTheDocument();
  });

  it('while a part loads it claims nothing, and the rest is there', async () => {
    const slow = hold();
    school.holdWhen = (called) => (/^GET \/(lessons|payments|instructors)|guardians|enrollments|history/.test(called) ? slow.until : undefined);
    await open(mia({ nextLesson: null, ...book(btw(1, 3)) }));
    expect(part('Next lesson')).toHaveTextContent('None booked');
    expect(part('Balance')).toHaveTextContent('Paid');
    for (const name of ['Lessons', 'Payments', 'Programs']) expect(part(name).textContent).not.toMatch(/\bno\b|none|yet/i);
    expect(screen.getByTestId('who-to-call')).not.toHaveTextContent(/missing|No phone/);
    expect(part('Next lesson')).not.toHaveTextContent('No lessons');
    await slow.release();
    await settled();
    expect(part('Lessons')).toHaveTextContent('Smooth stops');
  });

  it.each([
    ['The lessons', 'GET /lessons/student/s-mia-minor', 'Lessons'],
    ['The payments', 'GET /payments/student/s-mia-minor', 'Payments'],
    ['The guardians', 'GET /students/s-mia-minor/guardians', 'Contact and address'],
    ['The programs', 'GET /students/s-mia-minor/enrollments', 'Programs'],
    ['The fees', 'GET /students/s-mia-minor/fee-flags/history', 'History'],
  ])('%s fail alone: said there, with Try again, and the rest works', async (what, called, name) => {
    school.fail[called] = 500;
    await open(mia());
    await settled();
    const failed = within(part(name)).getAllByRole('alert')[0];
    expect(failed).toHaveTextContent(`${what} didn't load`);
    expect(part(name).textContent).not.toMatch(/No lessons|No payments|No program|none/i);
    expect(part('Next lesson')).toHaveTextContent('Sat, Dec 26, 9:00 AM');
    school.fail = {};
    await press(within(failed).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(within(part(name)).queryByText(`${what} didn't load.`)).toBeNull());
  });

  it('a failed load of the student says so with Try again', async () => {
    school.rows = [nora()];
    school.fail['GET /students/s-nora-hayes/overview'] = 500;
    openAt(pages, '/students/s-nora-hayes');
    expect(await screen.findByRole('alert')).toHaveTextContent("This student didn't load");
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('main').textContent).not.toMatch(/Paid|None booked/);
    school.fail = {};
    await press(button('Try again'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Nora Hayes' })).toBeInTheDocument();
  });

  it.each([[404, 's-another-school'], [400, 'not-an-id']])('a %s: "This student wasn\'t found", with the way to Students', async (status, id) => {
    school.fail[`GET /students/${id}/overview`] = status;
    openAt(pages, `/students/${id}`);
    expect(await screen.findByRole('heading', { level: 1, name: "This student wasn't found" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await press(screen.getByRole('link', { name: 'Go to Students' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Students' })).toBeInTheDocument();
  });
});

// Both clicks land before the page can draw the button as busy.
describe('a double click sends one request', () => {
  const twice = async (find: () => HTMLElement) => {
    const target = find();
    act(() => {
      fireEvent.click(target);
      fireEvent.click(target);
    });
    await waitFor(() => expect(writes().length).toBeGreaterThan(0));
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    return writes();
  };

  it('a fee marked paid', async () => {
    school.fees['s-mia-minor'] = [feeFlag(50)];
    await open(mia(fee(50)));
    await settled();
    await press(button('See fee'));
    await press(await screen.findByLabelText('Cash'));
    expect(await twice(() => button('Mark paid'))).toEqual(['POST /students/s-mia-minor/fee-flags/mark-paid']);
  });

  it('Undo of a fee paid to the instructor', async () => {
    school.fees['s-mia-minor'] = [feeFlag(50, { status: 'paid_to_instructor' })];
    await open(mia());
    await settled();
    await press(within(part('History')).getByRole('button', { name: 'Undo' }));
    expect(await twice(() => within(screen.getByRole('dialog')).getByRole('button', { name: /^Undo|^Yes/ }))).toHaveLength(1);
  });

  it('Delete', async () => {
    await open(nora({ canDelete: true }));
    await press(button('More actions for Nora Hayes'));
    await press(menuButton('Delete'));
    expect(await twice(() => button('Delete permanently'))).toEqual(['DELETE /students/s-nora-hayes']);
  });
});

describe('what refreshes', () => {
  it.each([
    ['a booking', async () => { await press(button('Book a lesson')); await press(await screen.findByRole('button', { name: 'Book it' })); }],
    ['a payment', async () => { await press(button('Take a payment')); expect(screen.getByLabelText('Amount')).toHaveFocus(); await press(button('Close payment')); }],
  ])('after %s the student, the lessons and the payments are read again', async (_what, act) => {
    await open(nora());
    await settled();
    const reads = () => ['GET /students/s-nora-hayes/overview', 'GET /lessons/student/s-nora-hayes', 'GET /payments/student/s-nora-hayes'].map((c) => sent(c).length);
    const before = reads();
    await act();
    await waitFor(() => reads().forEach((n, i) => expect(n).toBeGreaterThan(before[i])));
  });

  it('after Delete the person is back at the students', async () => {
    await open(nora({ canDelete: true }));
    school.after['DELETE /students/s-nora-hayes'] = () => {
      school.rows = [];
    };
    await press(button('More actions for Nora Hayes'));
    await press(menuButton('Delete'));
    await press(within(document.querySelector<HTMLElement>('[data-modal]')!).getByRole('button', { name: /^Delete/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Students' })).toBeInTheDocument();
  });
});

describe('there and back', () => {
  it('from the list: the same filter, search, view, open "Quiet", loaded pages and student', async () => {
    school.rows = [...Array.from({ length: 80 }, (_, i) => row(`Tess Track${String(i).padStart(2, '0')}`)), row('Quinn Quiet', quiet())];
    localStorage.setItem('students_view', 'cards');
    openAt(pages, '/students');
    await findCard('Tess Track00');
    await press(button('Show more'));
    await findCard('Tess Track70');
    await press(button(/^Quiet/));
    await findCard('Quinn Quiet');
    await press(button('Tess Track70'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Tess Track70' })).toHaveFocus();
    await press(button('Back'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Students' })).toBeInTheDocument();
    await waitFor(() => expect(button('Tess Track70')).toHaveFocus());
    expect(button('Quinn Quiet')).toBeInTheDocument();
    expect(asked().length).toBeGreaterThan(0);
  });

  it('from a search: the same words are still searched', async () => {
    school.rows = [nora()];
    school.people = [{ type: 'student', id: 's-nora-hayes', name: 'Nora Hayes', email: null, phone: null, archivedAt: null }];
    openAt(pages, '/students');
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search students and guardians' }), { target: { value: 'nora' } });
    await press(await screen.findByRole('button', { name: /^Nora Hayes/ }));
    await press(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('searchbox', { name: 'Search students and guardians' })).toHaveValue('nora');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Nora Hayes/ })).toHaveFocus());
  });

  it('opened by its address: Back goes to Students', async () => {
    await open(nora(), { before: [] });
    await press(button('Back'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Students' })).toBeInTheDocument();
  });

  it('from any other page: Back goes there', async () => {
    await open(nora(), { before: ['/lessons'] });
    await press(button('Back'));
    expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
  });

  it('an old link lands on the page, and Back does not land on the link again', async () => {
    school.rows = [nora()];
    openAt(pages, { pathname: '/students', state: { openStudentId: idOf('Nora Hayes') } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Nora Hayes' })).toBeInTheDocument();
    expect(asked()).toEqual([]);
    await press(button('Back'));
    expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
  });

  it('nothing personal is kept in the browser or in the address', async () => {
    await open(mia());
    await settled();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/Mia|Minor|555|example/);
  });
});

describe('on a phone', () => {
  beforeEach(() => setWidth(false));
  const rowOf = (name: string) => button(new RegExp(`^${name}`));

  it('the parts are rows with a short answer, in this order', async () => {
    school.payments['s-mia-minor'] = [payment('2026-12-04', 450)];
    school.enrollments['s-mia-minor'] = [enrollment()];
    await open(mia({ updatedAt: '2026-12-23T20:00:00.000Z' }));
    await settled();
    expect(within(screen.getByRole('list', { name: 'More about Mia Minor' })).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Lessons1 done, 1 booked',
      'NotesNone',
      'PaymentsLast Dec 4, $450',
      'Contact and address2 parents',
      'Permit and DMVPermit missing',
      'ProgramsBehind the wheel',
      'HistoryEdited yesterday',
    ]);
  });

  it('the Lessons row counts drives, like the ring (§121)', async () => {
    school.lessons['s-mia-minor'].push(lesson('2026-12-12', 'completed', { lessonType: 'classroom' }), lesson('2026-12-28', 'scheduled', { lessonType: 'classroom' }));
    await open(mia());
    await settled();
    expect(rowOf('Lessons')).toHaveTextContent('1 done, 1 booked');
  });

  it('a tap opens the part over the whole screen, and Back closes it and nothing else', async () => {
    await open(mia());
    await settled();
    await press(rowOf('Lessons'));
    const full = await screen.findByRole('dialog', { name: 'Lessons' });
    expect(full).toHaveTextContent('Smooth stops');
    await press(within(full).getByRole('button', { name: 'Back to Mia Minor' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('heading', { level: 1, name: 'Mia Minor' })).toBeInTheDocument();
    await waitFor(() => expect(rowOf('Lessons')).toHaveFocus());
    await press(button('Back'));
    expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
  });

  it('a part that did not load says so in its row', async () => {
    school.fail['GET /lessons/student/s-mia-minor'] = 500;
    await open(mia());
    await settled();
    expect(rowOf('Lessons')).toHaveTextContent("Didn't load");
  });

  it('Take payment and Book a lesson are there for the office, and not for a viewer', async () => {
    await open(mia());
    expect(button('Take payment')).toBeInTheDocument();
    expect(button('Book a lesson')).toBeInTheDocument();
    cleanup();
    school.role = 'viewer';
    await open(mia());
    expect(screen.queryByRole('button', { name: /Take payment|Book a lesson/ })).toBeNull();
  });
});
