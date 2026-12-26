// The older forms ask before typed work is lost (docs/ARCHITECTURE.md §116), over a fake server.
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuardianModal } from '@/components/guardians/GuardianModal';
import { InstructorModal } from '@/components/instructors/InstructorModal';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { SmartBookingForm } from '@/components/scheduling/SmartBookingForm';
import * as history from '@/hooks/useBackCloses';
import { DeleteStudentDialog } from '@/components/students/DeleteStudentDialog';
import { StudentModal } from '@/components/students/StudentModal';
import { VehicleModal } from '@/components/vehicles/VehicleModal';
import { installSchool, minor, money, removeSchool, row, school, sent, writes } from '@/test/studentsPage';
import type { Guardian, Instructor, Student, Vehicle } from '@/types';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const LEAVE = 'Leave without saving?';
const SLOTS = 'POST /availability/find-slots-ranked';
const PRESETS = {
  next2Weeks: { start: '2026-12-24', end: '2027-01-06' },
  thisMonth: { start: '2026-12-01', end: '2026-12-31' },
  nextMonth: { start: '2027-01-01', end: '2027-01-31' },
};
const SLOT = {
  date: '2026-12-28', startTime: '10:00', endTime: '12:00', startTimeLocal: '10:00', endTimeLocal: '12:00', instructorId: 'i-dana', available: true,
  proximityScore: 100, instructorName: 'Dana Kim', instructorZip: '92101', comingFrom: 'home', outsideServiceArea: false,
};
const address = { addressLine1: '342 Test Ave', city: 'San Diego', state: 'CA', zipCode: '92101' };
const mia = row('Mia Minor', { ...minor, ...address, notes: 'Prefers mornings.', balance: money({ owed: 50 }) }) as unknown as Student;
const car = { id: 'v1', tenantId: 't', make: 'Toyota', model: 'Corolla', year: 2022, licensePlate: '8ABC123', ownershipType: 'school_owned', currentMileage: 41000, status: 'active', notes: null } as unknown as Vehicle;
const dana = { id: 'i-dana', tenantId: 't', fullName: 'Dana Kim', firstName: 'Dana', lastName: 'Kim', email: 'dana@example.com', phone: '(555) 010-0003', employmentType: 'w2_employee', hourlyRate: '35.00', hireDate: '2025-01-15T00:00:00.000Z', dateOfBirth: '1985-02-03T00:00:00.000Z', instructorLicenseExpiration: '2027-05-05T00:00:00.000Z', status: 'active' } as unknown as Instructor;
const bert = { id: 'g1', tenantId: 't', firstName: 'Bert', lastName: 'Lee', email: 'bert@example.com', phone: '(555) 010-0008' } as unknown as Guardian;

interface Form {
  form: (close: () => void) => React.ReactElement;
  /** What the dialog is called. */
  name: string;
  field: () => HTMLElement;
  typed: string;
  /** What is in the field when it opens. */
  empty: string;
  /** Everything the form needs before it can be saved. */
  fill?: () => void;
  save: string | RegExp;
  request: string;
  cancel: boolean;
}
const named = (name: string) => () => document.querySelector<HTMLElement>(`[name="${name}"]`)!;
const first = (placeholder: string) => () => screen.getAllByPlaceholderText(placeholder)[0];
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

const FORMS: Record<string, Form> = {
  'Add a vehicle': {
    form: (close) => <VehicleModal vehicle={null} onClose={close} />,
    name: 'Add a vehicle', field: named('make'), typed: 'Honda', empty: '', save: 'Create Vehicle', request: 'POST /vehicles', cancel: true,
  },
  'Edit a vehicle': {
    form: (close) => <VehicleModal vehicle={car} onClose={close} />,
    name: 'Edit vehicle', field: named('make'), typed: 'Honda', empty: 'Toyota', save: 'Update Vehicle', request: 'PUT /vehicles/v1', cancel: true,
  },
  'Add an instructor': {
    form: (close) => <InstructorModal instructor={null} onClose={close} />,
    name: 'Add an instructor', field: first('First'), typed: 'Max', empty: '', save: /^(Create|Add) Instructor$/, request: 'POST /instructors', cancel: true,
    fill: () => { type(first('Last')(), 'Hill'); type(named('email')(), 'max@example.com'); type(named('phone')(), '5550100004'); },
  },
  'Edit an instructor': {
    form: (close) => <InstructorModal instructor={dana} onClose={close} />,
    name: 'Edit instructor', field: first('First'), typed: 'Max', empty: 'Dana', save: 'Update Instructor', request: 'PUT /instructors/i-dana', cancel: true,
  },
  'Add a student': {
    form: (close) => <StudentModal student={null} onClose={close} />,
    name: 'Add a student', field: first('First'), typed: 'Ava', empty: '', save: 'Create Student', request: 'POST /students', cancel: true,
    fill: () => { type(first('Last')(), 'Test'); type(first('(555) 123-4567')(), '5550100005'); },
  },
  'The full student form': {
    form: (close) => <StudentModal student={mia} onClose={close} />,
    name: 'Full form of Mia Minor', field: named('student_notes_input'), typed: 'Prefers evenings.', empty: 'Prefers mornings.', save: 'Save Changes', request: 'PUT /students/s-mia-minor', cancel: true,
  },
  'Take a payment': {
    form: (close) => <PaymentModal isOpen student={mia} onClose={close} />,
    name: 'Take a payment from Mia Minor', field: named('notes'), typed: 'Paid at the door', empty: '', save: 'Record Payment', request: 'POST /payments', cancel: false,
    fill: () => { type(named('amount')(), '50'); fireEvent.click(screen.getByRole('button', { name: 'Cash' })); },
  },
  'Add a guardian': {
    form: (close) => <GuardianModal guardian={null} onClose={close} />,
    name: 'Add a guardian', field: first('First'), typed: 'Pat', empty: '', save: 'Create Guardian', request: 'POST /guardians', cancel: true,
    fill: () => type(first('email@example.com')(), 'pat@example.com'),
  },
  'Edit a guardian': {
    form: (close) => <GuardianModal guardian={bert} onClose={close} />,
    name: 'Edit guardian', field: first('First'), typed: 'Pat', empty: 'Bert', save: 'Save Changes', request: 'PUT /guardians/g1', cancel: true,
  },
  'Book a lesson': {
    form: (close) => <SmartBookingForm preselectedStudent={mia} onCancel={close} onBookingComplete={close} />,
    name: 'Book a lesson', field: () => screen.getByPlaceholderText(/pickup address/), typed: '1 School Rd, San Diego, CA 92101', empty: '342 Test Ave, San Diego, CA, 92101',
    save: '', request: 'POST /lessons', cancel: true,
  },
};
const names = Object.keys(FORMS);
const saved = names.filter((name) => FORMS[name].save);

// ---- The page the form is over ---------------------------------------------------

let navigate: ReturnType<typeof useNavigate>;
/** The phone's own Back button. */
const phoneBack = (by = -1) => act(async () => navigate(by));
const closed = vi.fn();
let place = '';

const Page: React.FC<{ form: Form['form'] }> = ({ form }) => {
  const [open, setOpen] = useState(false);
  // As App.tsx has it, around every page.
  history.useFollowHistory?.();
  navigate = useNavigate();
  const { pathname, search } = useLocation();
  place = pathname + search;
  if (pathname !== '/page') return <p>Another page</p>;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open the form</button>
      {open && form(() => { closed(); setOpen(false); })}
    </>
  );
};

const opener = () => screen.getByRole('button', { name: 'Open the form' });
const show = async (form: Form['form'], entries: (string | { pathname: string; search?: string; state?: object })[] = ['/before', '/page?filter=pay']) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Page form={form} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await waitFor(() => expect(place).toBe('/page?filter=pay'));
  opener().focus();
  await act(async () => fireEvent.click(opener()));
};
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
const start = async (name: string) => {
  await show(FORMS[name].form);
  await waitFor(() => expect(FORMS[name].field()).toHaveValue(FORMS[name].empty));
  await settle();
  return FORMS[name];
};
const press = (name: string | RegExp, within_: HTMLElement = document.body) => act(async () => fireEvent.click(within(within_).getAllByRole('button', { name })[0]));
const question = () => screen.queryByRole('dialog', { name: LEAVE });
const answer = (words: 'Keep editing' | 'Leave') => press(words, screen.getByRole('dialog', { name: LEAVE }));
/** On the page itself, with the form gone and nothing of it left in the history. */
const onThePage = async () => {
  expect(closed).toHaveBeenCalledTimes(1);
  await settle();
  expect(place).toBe('/page?filter=pay');
  await phoneBack();
  expect(place).toBe('/before');
};

const X = async () => {
  // The first button of the header: two of the forms had one without a name.
  const x = screen.queryAllByRole('button', { name: /^Close/ })[0] ?? document.querySelector('.fixed h2, h2')!.parentElement!.querySelector('button');
  await act(async () => fireEvent.click(x!));
};
const WAYS: Record<string, () => Promise<unknown>> = {
  'the X': X,
  Cancel: () => press('Cancel'),
  Escape: () => act(async () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })),
  Back: () => phoneBack(),
};
const everyWay = names.flatMap((name) => Object.keys(WAYS).filter((way) => way !== 'Cancel' || FORMS[name].cancel).map((way) => [name, way] as const));
const warned = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  installSchool();
  closed.mockClear();
  school.rows = [mia as never];
  school.answers['GET /availability/date-presets'] = PRESETS;
  school.answers[SLOTS] = [SLOT];
  school.answers['GET /payments/quick-amounts/s-mia-minor'] = {};
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as never;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

// ---- Every form -------------------------------------------------------------------

describe('nothing typed', () => {
  it.each(everyWay)('%s: %s closes it at once, and the page under it stays', async (name, way) => {
    await start(name);
    await WAYS[way]();
    expect(question()).toBeNull();
    await onThePage();
    expect(writes().filter((w) => w !== SLOTS)).toEqual([]);
  });

  it.each(names)('%s: typed and taken out again is no change', async (name) => {
    const { field, typed, empty } = await start(name);
    type(field(), typed);
    type(field(), empty);
    await phoneBack();
    expect(question()).toBeNull();
    await onThePage();
  });
});

describe('something typed', () => {
  it.each(everyWay)('%s: %s asks; Keep editing keeps it all with the focus, Leave closes and sends nothing', async (name, way) => {
    const { field, typed } = await start(name);
    field().focus();
    type(field(), typed);
    await WAYS[way]();
    expect(question()).toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
    expect(place).toBe('/page?filter=pay');

    await answer('Keep editing');
    expect(question()).toBeNull();
    expect(field()).toHaveValue(typed);
    await waitFor(() => expect(field()).toHaveFocus());
    await settle();

    // And again: it is still unsaved.
    await WAYS[way]();
    await answer('Leave');
    await onThePage();
    expect(writes()).toEqual([]);
  });

  it.each(names)('%s: Back on the question is Keep editing or stays; it never leaves the page', async (name) => {
    const { field, typed } = await start(name);
    type(field(), typed);
    await phoneBack();
    await settle();
    await phoneBack();
    await settle();
    expect(place).toBe('/page?filter=pay');
    expect(field()).toHaveValue(typed);
    expect(closed).not.toHaveBeenCalled();
  });

  it.each(names)('%s: the browser warns before a reload, only while something is unsaved', async (name) => {
    const { field, typed, empty } = await start(name);
    expect(warned()).toBe(false);
    type(field(), typed);
    expect(warned()).toBe(true);
    type(field(), empty);
    expect(warned()).toBe(false);
    type(field(), typed);
    await phoneBack();
    await answer('Leave');
    expect(warned()).toBe(false);
  });

  it('nothing typed is kept in the browser or the address', async () => {
    const { field, typed } = await start('Add a student');
    type(field(), typed);
    await settle();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(typed);
    expect(place).toBe('/page?filter=pay');
  });
});

describe('saving', () => {
  const ready = async (name: string) => {
    const form = await start(name);
    type(form.field(), form.typed);
    form.fill?.();
    await settle();
    return form;
  };
  const save = (form: Form) => {
    const button = screen.getAllByRole('button', { name: form.save })[0];
    // Both clicks of a double click, before the page is drawn again.
    return act(async () => {
      button.click();
      button.click();
    });
  };

  it.each(saved)('%s: nothing closes it while it saves, a double click sends once, and then closing never asks', async (name) => {
    let release!: () => void;
    const until = new Promise<void>((done) => (release = done));
    const form = await ready(name);
    school.holdWhen = (call) => (call === form.request ? until : undefined);
    await save(form);
    await settle();
    expect(sent(form.request)).toHaveLength(1);
    for (const way of ['the X', 'Escape', 'Back']) {
      await WAYS[way]();
      await settle();
      expect(question()).toBeNull();
      expect(closed).not.toHaveBeenCalled();
      expect(place).toBe('/page?filter=pay');
    }
    await act(async () => release());
    await settle();
    // Two of them say what was saved first.
    if (closed.mock.calls.length === 0) {
      expect(warned()).toBe(false);
      await phoneBack();
      expect(question()).toBeNull();
    }
    await onThePage();
    expect(sent(form.request)).toHaveLength(1);
  });

  it.each(saved)('%s: a save that failed keeps the form, and leaving still asks', async (name) => {
    const form = await ready(name);
    school.fail[form.request] = 500;
    await save(form);
    await settle();
    expect(sent(form.request)).toHaveLength(1);
    expect(closed).not.toHaveBeenCalled();
    expect(form.field()).toHaveValue(form.typed);
    await phoneBack();
    expect(question()).toBeInTheDocument();
    await answer('Keep editing');
    expect(form.field()).toHaveValue(form.typed);
  });
});

describe('a real dialog', () => {
  it.each(names)('%s: has its name, keeps the focus inside, and gives it back', async (name) => {
    await start(name);
    const dialog = screen.getByRole('dialog', { name: FORMS[name].name });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    const stops = [...dialog.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')];
    stops[stops.length - 1].focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(stops[0]).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(stops[stops.length - 1]).toHaveFocus();
    await WAYS.Escape();
    await waitFor(() => expect(opener()).toHaveFocus());
  });

  it('Delete student is one too, and Escape closes it', async () => {
    await show((close) => <DeleteStudentDialog student={mia} onClose={close} onOpenStudentRecord={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Delete student' })).toHaveAttribute('aria-modal', 'true');
    await WAYS.Escape();
    expect(closed).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(opener()).toHaveFocus());
    expect(writes()).toEqual([]);
  });

  it('the payment form starts in its amount', async () => {
    await start('Take a payment');
    expect(named('amount')()).toHaveFocus();
  });

  it('the ways to pay are high enough for a finger', async () => {
    await start('Take a payment');
    for (const name of ['Cash', 'Check', 'Card', 'Zelle', 'Venmo', 'PayPal']) expect(screen.getByRole('button', { name }).className).toMatch(/\bmin-h-11\b/);
  });
});

// ---- What is particular to one form ----------------------------------------------------

describe('what the form filled in by itself is not typed', () => {
  it('a new student: the hours that follow from the date of birth, also when that is taken out again', async () => {
    await start('Add a student');
    const birth = document.querySelector<HTMLInputElement>('input[type="date"]')!;
    type(birth, '1990-01-01');
    await settle();
    type(birth, '');
    await phoneBack();
    expect(question()).toBeNull();
    await onThePage();
  });

  it('a sibling: the guardian and the address it starts with', async () => {
    await show((close) => <StudentModal student={null} prefillFromGuardian={{ guardianId: 'g1', lastName: 'Lee', addressLine1: '1 A St', emergencyContactFirstName: 'Em' }} onClose={close} />);
    await settle();
    await phoneBack();
    expect(question()).toBeNull();
    await onThePage();
  });

  it('a payment: the student who was chosen for you; one you chose does count', async () => {
    await show((close) => <PaymentModal isOpen student={null} onClose={close} />);
    await screen.findByRole('option', { name: /Mia Minor/ });
    type(named('studentId')(), 's-mia-minor');
    await phoneBack();
    expect(question()).toBeInTheDocument();
    await answer('Keep editing');
    type(named('studentId')(), '');
    await settle();
    await phoneBack();
    await onThePage();
  });
});

describe('guardians in the student form', () => {
  it('one that is typed, and one that is staged, count as typed work', async () => {
    await start('Add a student');
    const picker = () => screen.getAllByPlaceholderText('First')[1];
    type(picker(), 'Pat');
    type(screen.getAllByPlaceholderText('(555) 123-4567')[1], '5550100009');
    await phoneBack();
    expect(question()).toBeInTheDocument();
    await answer('Keep editing');
    await press(/^Add Guardian$/i);
    await waitFor(() => expect(screen.getAllByText(/Pat/).length).toBeGreaterThan(0));
    await settle();
    await WAYS.Cancel();
    expect(question()).toBeInTheDocument();
    await answer('Leave');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(writes().filter((w) => w.startsWith('POST /students') || w === 'POST /guardians')).toEqual([]);
  });
});

describe('dialogs inside the full student form', () => {
  it('Back closes the payment over it first, asking when something is typed; the form stays with what it had', async () => {
    await show((close) => <StudentModal student={mia} initialTab="enrollments" canSeeMoney onClose={close} />);
    await press('Record payment', await screen.findByRole('region', { name: 'Balance' }));
    await settle();
    type(named('notes')(), 'Cash in hand');
    await phoneBack();
    expect(question()).toBeInTheDocument();
    await answer('Leave');
    await settle();
    expect(screen.queryByRole('dialog', { name: /^Take a payment/ })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Full form of Mia Minor' })).toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
    await phoneBack();
    await onThePage();
  });

  it('the payment history closes first too, and its small dialogs before it', async () => {
    await show((close) => <StudentModal student={mia} initialTab="enrollments" canSeeMoney onClose={close} />);
    // Two are called History: the tab, and the button in the Balance box.
    await press('History', await screen.findByRole('region', { name: 'Balance' }));
    await screen.findByText('Payment History');
    await settle();
    await phoneBack();
    await settle();
    expect(screen.queryByText('Payment History')).toBeNull();
    expect(closed).not.toHaveBeenCalled();
    await phoneBack();
    await onThePage();
  }, 10_000);
});

// ---- Booking ------------------------------------------------------------------------------

describe('booking a lesson, step by step', () => {
  const find = async () => {
    await press(/find available instructors/i);
    await act(async () => fireEvent.click(await screen.findByText('Dana Kim')));
    await screen.findByText(/10:00 AM - 12:00 PM/);
    await settle();
  };
  const choose = async () => {
    await act(async () => fireEvent.click(screen.getByText(/10:00 AM - 12:00 PM/)));
    await screen.findByText('Booking Summary');
    await settle();
  };
  const note = () => screen.getByPlaceholderText(/notes for the instructor/);
  const book = () => screen.getByRole('button', { name: /^(Book|Confirm)/i });

  it('Back goes a step back each time and keeps what was chosen; on the first step it closes or asks', async () => {
    const { field, typed } = await start('Book a lesson');
    type(field(), typed);
    await find();
    await choose();
    type(note(), 'Gate code 12');
    await phoneBack();
    expect(question()).toBeNull();
    expect(screen.getByText('Dana Kim')).toBeInTheDocument();
    expect(screen.queryByText('Booking Summary')).toBeNull();
    await settle();
    await phoneBack();
    expect(question()).toBeNull();
    expect(field()).toHaveValue(typed);
    await settle();
    await phoneBack();
    expect(question()).toBeInTheDocument();
    await answer('Keep editing');
    // Forward again: the note is still there.
    await find();
    await choose();
    expect(note()).toHaveValue('Gate code 12');
    expect(place).toBe('/page?filter=pay');
    expect(writes().filter((w) => w !== SLOTS)).toEqual([]);
  });

  it('nothing changed: Back through the steps, and then it closes at once', async () => {
    await start('Book a lesson');
    await find();
    await phoneBack();
    await settle();
    expect(closed).not.toHaveBeenCalled();
    await phoneBack();
    expect(question()).toBeNull();
    await onThePage();
  });

  it('the student is loaded again while it is open: what was typed stays, and what was not follows them', async () => {
    const moved = { ...mia, addressLine1: '9 New St' } as Student;
    const Live = ({ close }: { close: () => void }) => {
      const [student, setStudent] = useState(mia);
      return (
        <>
          <button type="button" onClick={() => setStudent({ ...moved })}>Loaded again</button>
          <SmartBookingForm preselectedStudent={student} onCancel={close} />
        </>
      );
    };
    await show((close) => <Live close={close} />);
    const { field, typed } = FORMS['Book a lesson'];
    await press('Loaded again');
    expect(field()).toHaveValue('9 New St, San Diego, CA, 92101');
    type(field(), typed);
    await press('Loaded again');
    expect(field()).toHaveValue(typed);
    await phoneBack();
    expect(question()).toBeInTheDocument();
  });

  it.each(['the X', 'Escape'])('%s on the last step asks about the whole form', async (way) => {
    await start('Book a lesson');
    await find();
    await choose();
    await WAYS[way]();
    expect(question()).toBeInTheDocument();
    await answer('Keep editing');
    expect(screen.getByText('Booking Summary')).toBeInTheDocument();
    await WAYS[way]();
    await answer('Leave');
    await onThePage();
  });

  it('a double click books once; nothing closes it meanwhile', async () => {
    let release!: () => void;
    const until = new Promise<void>((done) => (release = done));
    school.holdWhen = (call) => (call === 'POST /lessons' ? until : undefined);
    await start('Book a lesson');
    await find();
    await choose();
    await act(async () => {
      book().click();
      book().click();
    });
    for (const way of ['the X', 'Escape', 'Back']) {
      await WAYS[way]();
      await settle();
      expect(screen.getByText('Booking Summary')).toBeInTheDocument();
      expect(question()).toBeNull();
    }
    expect(closed).not.toHaveBeenCalled();
    await act(async () => release());
    await screen.findByRole('button', { name: /Book another/i });
    expect(sent('POST /lessons')).toHaveLength(1);
  });

  it.each(['the X', 'Escape', 'Back'])('booked: %s just closes, and nothing is left behind', async (way) => {
    await start('Book a lesson');
    await find();
    await choose();
    type(note(), 'Gate code 12');
    await act(async () => book().click());
    await screen.findByRole('button', { name: /Book another/i });
    await settle();
    expect(warned()).toBe(false);
    await WAYS[way]();
    expect(question()).toBeNull();
    await onThePage();
    expect(sent('POST /lessons')).toHaveLength(1);
  });

  it('Book another starts clean: what it kept is not typed again', async () => {
    await start('Book a lesson');
    await find();
    await choose();
    await act(async () => book().click());
    await press(/Book another/i);
    await settle();
    await phoneBack();
    expect(question()).toBeNull();
    await onThePage();
  });

  it('a booking that failed keeps the step and the note, and still asks', async () => {
    school.fail['POST /lessons'] = 500;
    await start('Book a lesson');
    await find();
    await choose();
    type(note(), 'Gate code 12');
    await act(async () => book().click());
    await settle();
    expect(note()).toHaveValue('Gate code 12');
    await WAYS.Escape();
    expect(question()).toBeInTheDocument();
  });
});

// ---- After a reload ------------------------------------------------------------------------

describe('a place left over from before a reload', () => {
  // The browser keeps the history over a reload; what was open is gone.
  const after = (left: number) => ['/before', { pathname: '/page', search: '?filter=pay' }, ...Array.from({ length: left }, (_, i) => ({ pathname: '/page', search: '?filter=pay', state: { over: i + 1 } }))];

  it.each([1, 3])('%i of them: opened again, one Back closes the form and the page stays; the next one leaves it', async (left) => {
    await show(FORMS['Edit a vehicle'].form, after(left));
    await settle();
    await phoneBack();
    expect(question()).toBeNull();
    await onThePage();
  });
});

// ---- Where the focus goes when the button is gone --------------------------------------------

it('the focus goes to the page when the button that opened the form is gone', async () => {
  const Host = () => {
    const page = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    return (
      <div ref={page} tabIndex={-1} data-testid="under">
        {!open && <button type="button" onClick={() => setOpen(true)}>Open the form</button>}
        {open && <VehicleModal vehicle={null} fallbackRef={page} onClose={() => setOpen(false)} />}
      </div>
    );
  };
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Host /></MemoryRouter></QueryClientProvider>);
  opener().focus();
  await act(async () => fireEvent.click(opener()));
  await WAYS.Escape();
  await waitFor(() => expect(screen.getByTestId('under')).toHaveFocus());
});
