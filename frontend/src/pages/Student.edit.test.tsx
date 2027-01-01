// Editing one part of a student at a time (docs/ARCHITECTURE.md §112), over a fake server.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  add, btw, change, findCard, guardian, installSchool, lesson, menuButton, menuButtons, minor, openAt, removeSchool, row, school, sent, setWidth, writes, type Row,
} from '@/test/studentsPage';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);
vi.mock('@/components/students/StudentModal', () => ({
  StudentModal: ({ student, initialTab, onClose }: Record<string, any>) => (
    <div data-testid="record" data-tab={initialTab}><p>Record of {student?.fullName}</p><button type="button" onClick={onClose}>Close record</button></div>
  ),
}));

const user = () => userEvent.setup();
const press = (el: HTMLElement) => user().click(el);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
/** The phone's own Back button. */
let navigate: ReturnType<typeof useNavigate>;
const phoneBack = () => act(async () => navigate(-1));
const PageWithBack = () => {
  navigate = useNavigate();
  return <StudentPage />;
};
const pages = { '/students': StudentsPage, '/students/:id': PageWithBack };
const PUT = 'PUT /students/s-mia-minor';
const LEAVE = 'Leave without saving?';

const address = { addressLine1: '342 Test Ave', addressLine2: 'Unit 4', city: 'National City', state: 'CA', zipCode: '91950' };
const pickup = { pickupAddressDifferentFromHome: true, pickupAddressLine1: '1 School Rd', pickupAddressLine2: 'Gate B', pickupCity: 'San Diego', pickupState: 'CA', pickupZipCode: '92101' };
const emergency = {
  emergencyContactFirstName: 'Em', emergencyContactLastName: 'One', emergencyContactPhone: '(555) 010-0100',
  emergencyContact2FirstName: 'Ed', emergencyContact2LastName: 'Two', emergencyContact2Phone: '(555) 010-0200',
};
const permit = { learnerPermitNumber: 'Y1234567', learnerPermitIssueDate: '2026-06-01T00:00:00.000Z', learnerPermitExpiration: '2027-06-01T00:00:00.000Z' };
const mia = (over: object = {}) => row('Mia Minor', { ...minor, ...btw(1, 3), ...address, ...pickup, ...emergency, ...permit, middleName: 'Rose', notes: 'Prefers mornings.', ...over });
const ada = (over: object = {}) => row('Ada Adult', { ...address, ...over });

const open = async (student: Row = mia()) => {
  school.rows = [student];
  const view = openAt(pages, `/students/${student.id}`, ['/elsewhere', '/students']);
  await screen.findByRole('heading', { level: 1, name: student.fullName });
  await waitFor(() => expect(document.querySelector('.animate-pulse')).toBeNull());
  return view;
};
const NAMES = { 'Contact and address': 'Edit contact and address', 'Permit and DMV': 'Edit permit and DMV', Notes: 'Edit notes' };
type Part = keyof typeof NAMES;
const panel = (part: Part) => screen.getByRole('dialog', { name: NAMES[part] });
const gone = () => expect(screen.queryByRole('dialog')).toBeNull();
const edit = async (part: Part, student?: Row) => {
  await open(student);
  await press(button(NAMES[part]));
  return panel(part);
};
const box = (label: string, group?: string) => within(group ? screen.getByRole('group', { name: group }) : document.querySelector<HTMLElement>('form:not([hidden])')!).getByLabelText<HTMLInputElement>(label);
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const save = () => press(button('Save'));
const refuse = (status: number, error?: string) => {
  school.fail[PUT] = status;
  school.failWith = error ? { error } : {};
};

beforeEach(() => {
  installSchool();
  school.guardians['s-mia-minor'] = [
    guardian('Bert', '(555) 010-0008', { relationship: 'father' }),
    guardian('Asha', '(555) 010-0009', { isPrimary: true, email: 'asha@example.com' }),
  ];
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe('each panel has its own fields only', () => {
  it('Contact and address: name, phone, email, both addresses, both emergency contacts and the guardians', async () => {
    const it = await edit('Contact and address');
    expect(within(it).getByRole('heading', { name: 'Contact and address' })).toBeInTheDocument();
    expect(it).toHaveTextContent('Mia Minor');
    const fields = [
      ['First name', 'Student', 'Mia'], ['Middle name', 'Student', 'Rose'], ['Last name', 'Student', 'Minor'], ['Phone', 'Student', '(555) 010-0001'], ['Email', 'Student', 'mia@example.com'],
      ['Street', 'Home address', '342 Test Ave'], ['Apartment or unit', 'Home address', 'Unit 4'], ['City', 'Home address', 'National City'], ['State', 'Home address', 'CA'], ['ZIP', 'Home address', '91950'],
      ['Street', 'Pickup address', '1 School Rd'], ['ZIP', 'Pickup address', '92101'],
      ['First name', 'Emergency contact', 'Em'], ['Phone', 'Emergency contact', '(555) 010-0100'],
      ['First name', 'Second emergency contact', 'Ed'], ['Phone', 'Second emergency contact', '(555) 010-0200'],
    ];
    for (const [label, group, value] of fields) expect(box(label, group)).toHaveValue(value);
    expect(screen.getByRole('checkbox', { name: 'Pick up somewhere else' })).toBeChecked();
    const people = within(screen.getByRole('region', { name: 'Parents and guardians' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(people).toEqual(['Asha LeeMother, (555) 010-0009, called firstEdit', 'Bert LeeFather, (555) 010-0008Edit']);
    expect(within(it).queryByLabelText('Birth date')).toBeNull();
    expect(screen.queryByTestId('record')).toBeNull();
  });

  it('Permit and DMV: birth date, permit number, issue date, expiration, training hours', async () => {
    const it = await edit('Permit and DMV');
    expect(within(it).getAllByRole('textbox')).toHaveLength(2);
    expect([box('Birth date'), box('Permit number'), box('Issue date'), box('Expiration'), box('Training hours')].map((b) => b.value)).toEqual(['2010-05-05', 'Y1234567', '2026-06-01', '2027-06-01', '6']);
  });

  it('Notes: the notes', async () => {
    const it = await edit('Notes');
    expect(within(it).getAllByRole('textbox')).toEqual([box('Notes')]);
    expect(box('Notes')).toHaveValue('Prefers mornings.');
  });

  it.each(Object.keys(NAMES) as Part[])('%s is the glass window: the name under the title, fields on cards, buttons that stay', async (part) => {
    const it = await edit(part);
    expect(it).toHaveClass('window-glass');
    expect(within(it).getByRole('heading', { level: 2, name: part }).nextElementSibling).toHaveTextContent('Mia Minor');
    for (const field of it.querySelectorAll('input:not([type=checkbox]), textarea')) {
      expect(field.closest('.window-card')).not.toBeNull();
      expect(field).toHaveClass('min-h-[48px]', 'text-base');
    }
    const strip = it.querySelector<HTMLElement>('[data-buttons]')!;
    expect(within(strip).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Save']);
    expect(strip.closest('[data-scrolls]')).toBeNull();
  });

  it('on a phone the city has a row to itself, at home and at the pickup', async () => {
    await edit('Contact and address');
    for (const group of ['Home address', 'Pickup address']) expect(box('City', group).parentElement).toHaveClass('max-sm:col-span-2');
  });

  it('a guardian is a page of the same window, and what was typed before it is still there', async () => {
    const it = await edit('Contact and address');
    type(box('First name', 'Student'), 'Maya');
    await press(button('Edit Bert Lee'));
    expect(screen.getAllByRole('dialog')).toEqual([it]);
    const page = it.querySelector<HTMLElement>('form:not([hidden])')!;
    expect(within(page).getByRole('heading', { level: 2, name: 'Edit Bert Lee' })).toHaveFocus();
    await press(within(page).getByRole('button', { name: 'Back to contact and address' }));
    expect(screen.getAllByRole('dialog')).toEqual([it]);
    expect(box('First name', 'Student')).toHaveValue('Maya');
  });

  it('the keyboards of a phone, and nothing the browser remembers', async () => {
    const it = await edit('Contact and address');
    expect(box('Phone', 'Student')).toHaveAttribute('type', 'tel');
    expect(box('Email', 'Student')).toHaveAttribute('type', 'email');
    expect(box('ZIP', 'Home address')).toHaveAttribute('inputmode', 'numeric');
    for (const input of it.querySelectorAll('input:not([type=checkbox])')) expect(input).toHaveAttribute('autocomplete', 'off');
    await press(button('Close'));
    await press(button('Edit permit and DMV'));
    expect(box('Training hours')).toHaveAttribute('inputmode', 'decimal');
  });
});

describe('a save sends what changed, and no more', () => {
  it.each<[Part, string, string | undefined, string, object]>([
    ['Contact and address', 'Phone', 'Student', '5550107777', { phone: '(555) 010-7777' }],
    ['Contact and address', 'Email', 'Student', 'new@example.com', { email: 'new@example.com' }],
    ['Contact and address', 'Street', 'Home address', '9 New St ', { addressLine1: '9 New St' }],
    ['Contact and address', 'City', 'Pickup address', 'Chula Vista', { pickupCity: 'Chula Vista' }],
    ['Contact and address', 'Phone', 'Emergency contact', '5550103333', { emergencyContactPhone: '(555) 010-3333' }],
    ['Contact and address', 'Last name', 'Second emergency contact', 'Three', { emergencyContact2LastName: 'Three' }],
    ['Contact and address', 'First name', 'Student', 'Maya', { firstName: 'Maya', middleName: 'Rose', lastName: 'Minor', fullName: 'Maya Rose Minor' }],
    ['Contact and address', 'Middle name', 'Student', '', { firstName: 'Mia', middleName: null, lastName: 'Minor', fullName: 'Mia Minor' }],
    ['Permit and DMV', 'Birth date', undefined, '2010-06-06', { dateOfBirth: '2010-06-06' }],
    ['Permit and DMV', 'Permit number', undefined, 'Z7654321', { learnerPermitNumber: 'Z7654321' }],
    ['Permit and DMV', 'Expiration', undefined, '2027-07-01', { learnerPermitExpiration: '2027-07-01' }],
    ['Permit and DMV', 'Training hours', undefined, '8.5', { hoursRequired: 8.5 }],
    ['Notes', 'Notes', undefined, 'Prefers evenings.', { notes: 'Prefers evenings.' }],
  ])('%s, %s of %s', async (part, label, group, value, body) => {
    await edit(part);
    type(box(label, group), value);
    await save();
    await waitFor(gone);
    expect(sent(PUT)).toEqual([body]);
  });

  it.each<[Part, string, string | undefined, string]>([
    ['Contact and address', 'Phone', 'Student', 'phone'],
    ['Contact and address', 'Email', 'Student', 'email'],
    ['Contact and address', 'Street', 'Home address', 'addressLine1'],
    ['Contact and address', 'Apartment or unit', 'Home address', 'addressLine2'],
    ['Contact and address', 'City', 'Home address', 'city'],
    ['Contact and address', 'State', 'Home address', 'state'],
    ['Contact and address', 'ZIP', 'Home address', 'zipCode'],
    ['Contact and address', 'Street', 'Pickup address', 'pickupAddressLine1'],
    ['Contact and address', 'Apartment or unit', 'Pickup address', 'pickupAddressLine2'],
    ['Contact and address', 'City', 'Pickup address', 'pickupCity'],
    ['Contact and address', 'State', 'Pickup address', 'pickupState'],
    ['Contact and address', 'ZIP', 'Pickup address', 'pickupZipCode'],
    ['Contact and address', 'First name', 'Emergency contact', 'emergencyContactFirstName'],
    ['Contact and address', 'Last name', 'Emergency contact', 'emergencyContactLastName'],
    ['Contact and address', 'Phone', 'Emergency contact', 'emergencyContactPhone'],
    ['Contact and address', 'First name', 'Second emergency contact', 'emergencyContact2FirstName'],
    ['Contact and address', 'Last name', 'Second emergency contact', 'emergencyContact2LastName'],
    ['Contact and address', 'Phone', 'Second emergency contact', 'emergencyContact2Phone'],
    ['Permit and DMV', 'Birth date', undefined, 'dateOfBirth'],
    ['Permit and DMV', 'Permit number', undefined, 'learnerPermitNumber'],
    ['Permit and DMV', 'Issue date', undefined, 'learnerPermitIssueDate'],
    ['Permit and DMV', 'Expiration', undefined, 'learnerPermitExpiration'],
    ['Notes', 'Notes', undefined, 'notes'],
  ])('%s: emptying %s of %s empties it', async (part, label, group, key) => {
    await edit(part);
    type(box(label, group), '');
    await save();
    await waitFor(gone);
    // null, not '': two students with '' as their email would be the same one for the server.
    expect(sent(PUT)).toEqual([{ [key]: null }]);
  });

  it('several fields together', async () => {
    await edit('Contact and address');
    type(box('Street', 'Home address'), '9 New St');
    type(box('ZIP', 'Home address'), '91911');
    await press(screen.getByRole('checkbox', { name: 'Pick up somewhere else' }));
    await save();
    await waitFor(gone);
    expect(sent(PUT)).toEqual([{ addressLine1: '9 New St', zipCode: '91911', pickupAddressDifferentFromHome: false }]);
  });

  it('an old address in one line goes with the street that is emptied: it would come back in its place', async () => {
    await edit('Contact and address', mia({ address: '342 Test Ave, National City' }));
    type(box('Street', 'Home address'), '');
    await save();
    await waitFor(gone);
    expect(sent(PUT)).toEqual([{ addressLine1: null, address: null }]);
  });

  it.each<[Part, string, string | undefined, string, string]>([
    ['Contact and address', 'Phone', 'Student', '555', '(555) 010-0001'],
    ['Contact and address', 'Street', 'Home address', 'x', '342 Test Ave '],
    ['Permit and DMV', 'Training hours', undefined, '7', '6'],
    ['Notes', 'Notes', undefined, 'x', 'Prefers mornings.'],
  ])('%s: nothing changed, or put back as it was, closes without a request', async (part, label, group, first, last) => {
    await edit(part);
    await save();
    gone();
    await press(button(NAMES[part]));
    type(box(label, group), first);
    type(box(label, group), last);
    await save();
    gone();
    expect(writes()).toEqual([]);
  });

  it('a phone number that was saved without its brackets is not changed by typing it again', async () => {
    await edit('Contact and address', mia({ phone: '5550100001' }));
    type(box('Phone', 'Student'), '555010000');
    type(box('Phone', 'Student'), '5550100001');
    await save();
    gone();
    expect(writes()).toEqual([]);
  });

  it('afterwards the page has the new value, a message says so, and the focus is on Edit', async () => {
    school.after[PUT] = (body) => change('Mia Minor', body);
    await edit('Contact and address');
    type(box('Phone', 'Student'), '5550107777');
    await save();
    await waitFor(gone);
    expect(screen.getByRole('alert')).toHaveTextContent('Contact and address saved');
    await waitFor(() => expect(screen.getByRole('region', { name: 'Contact and address' })).toHaveTextContent('(555) 010-7777'));
    expect(button('Edit contact and address')).toHaveFocus();
    // Nobody's data in the address or in the browser's storage.
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href])).not.toMatch(/Mia|555/);
  });

  it('from the Students list: the card has the new name', async () => {
    school.after[PUT] = (body) => { school.rows = school.rows.map((r) => ({ ...r, ...body })); };
    school.rows = [mia()];
    openAt(pages, '/students');
    await findCard('Mia Minor');
    await press(button('More actions for Mia Minor'));
    await press(menuButton('Edit contact info'));
    type(box('First name', 'Student'), 'Maya');
    await save();
    await findCard('Maya Minor');
    gone();
    expect(screen.getByRole('alert')).toHaveTextContent('Contact and address saved');
  });
});

describe('two people at once', () => {
  it('a student who is read again overwrites nothing that is typed, and the rest follows', async () => {
    await edit('Contact and address');
    type(box('Street', 'Home address'), '9 New St');
    change('Mia Minor', { phone: '(555) 010-8888', addressLine1: '1 Other St' });
    // Any save of a guardian reads the student again.
    await press(button('Edit Bert Lee'));
    await press(button('Make primary'));
    await press(button('Back to contact and address'));
    await waitFor(() => expect(box('Phone', 'Student')).toHaveValue('(555) 010-8888'));
    expect(box('Street', 'Home address')).toHaveValue('9 New St');
    await save();
    await waitFor(gone);
    expect(sent(PUT)).toEqual([{ addressLine1: '9 New St' }]);
  });
});

describe('a save that is refused or fails', () => {
  it('an adult without an email: the reason at the field, and nothing sent', async () => {
    await edit('Contact and address', ada());
    type(box('Email', 'Student'), '');
    type(box('City', 'Home address'), 'Chula Vista');
    await save();
    expect(box('Email', 'Student')).toHaveAccessibleDescription('Email is required for adult students (18+)');
    expect(box('Email', 'Student')).toBeInvalid();
    expect(box('Email', 'Student')).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('Email is required');
    expect(box('City', 'Home address')).toHaveValue('Chula Vista');
    expect(writes()).toEqual([]);
  });

  it('a birth date that makes them an adult needs the email too', async () => {
    await edit('Permit and DMV', mia({ email: null }));
    type(box('Birth date'), '2000-01-01');
    await save();
    expect(box('Birth date')).toHaveAccessibleDescription(/Email is required for adult students/);
    expect(box('Birth date')).toHaveValue('2000-01-01');
    expect(writes()).toEqual([]);
  });

  it('nobody is stopped by what was missing before: an adult without an email can move house', async () => {
    await edit('Contact and address', ada({ email: null, phone: null }));
    type(box('City', 'Home address'), 'Chula Vista');
    await save();
    await waitFor(gone);
    expect(sent('PUT /students/s-ada-adult')).toEqual([{ city: 'Chula Vista' }]);
  });

  it('an adult has to be reachable; a minor is, through a guardian', async () => {
    await edit('Contact and address', ada());
    type(box('Phone', 'Student'), '');
    await save();
    expect(box('Phone', 'Student')).toHaveAccessibleDescription(/Somebody must be reachable/);
    expect(writes()).toEqual([]);
    cleanup();
    await edit('Contact and address', mia({ emergencyContactPhone: null }));
    type(box('Phone', 'Student'), '');
    await save();
    await waitFor(gone);
    expect(sent(PUT)).toEqual([{ phone: null }]);
  });

  it('a name needs its first and last part', async () => {
    await edit('Contact and address');
    type(box('First name', 'Student'), ' ');
    await save();
    expect(box('First name', 'Student')).toHaveAccessibleDescription('Enter a first name.');
    expect(writes()).toEqual([]);
  });

  it('permit dates in the wrong order: the server says so, at the date that was typed', async () => {
    refuse(400, 'The permit issue date must be on or before the permit expiration date');
    await edit('Permit and DMV');
    type(box('Expiration'), '2026-01-01');
    await save();
    await waitFor(() => expect(box('Expiration')).toHaveAccessibleDescription('The permit issue date must be on or before the permit expiration date'));
    expect(box('Expiration')).toHaveValue('2026-01-01');
    expect(box('Expiration')).toHaveFocus();
  });

  it('hours locked by a certificate: the server says so, at the hours', async () => {
    refuse(409, "Training hours can't change: a certificate is already on file for this program.");
    await edit('Permit and DMV');
    type(box('Training hours'), '8');
    await save();
    await waitFor(() => expect(box('Training hours')).toHaveAccessibleDescription(/a certificate is already on file/));
    expect(box('Training hours')).toHaveValue('8');
  });

  it.each([['', 'more than 0'], ['0', 'more than 0'], ['201', '200 or less'], ['six', 'must be a number']])('training hours "%s": %s', async (typed, words) => {
    await edit('Permit and DMV');
    type(box('Training hours'), typed);
    await save();
    expect(box('Training hours')).toHaveAccessibleDescription(new RegExp(words));
    expect(writes()).toEqual([]);
  });

  it('half a date is not an empty one', async () => {
    await edit('Permit and DMV');
    const born = box('Birth date');
    type(born, '');
    Object.defineProperty(born, 'validity', { value: { badInput: true } });
    await save();
    expect(born).toHaveAccessibleDescription(/Enter the whole date/);
    expect(writes()).toEqual([]);
  });

  it('something that is no email address', async () => {
    await edit('Contact and address');
    type(box('Email', 'Student'), 'mia at example');
    await save();
    expect(box('Email', 'Student')).toHaveAccessibleDescription(/whole email address/);
    expect(writes()).toEqual([]);
  });

  it('a failure keeps everything typed; trying again sends it', async () => {
    refuse(500);
    await edit('Notes');
    type(box('Notes'), 'Prefers evenings.');
    await save();
    const said = await screen.findByRole('alert');
    expect(said).toHaveTextContent("This didn't save. Try again.");
    expect(said).toHaveFocus();
    expect(box('Notes')).toHaveValue('Prefers evenings.');
    school.fail = {};
    await save();
    await waitFor(gone);
    expect(sent(PUT)).toEqual([{ notes: 'Prefers evenings.' }, { notes: 'Prefers evenings.' }]);
  });

  it('an email that another student has: the reason is at the email, and what was typed stays', async () => {
    refuse(409, 'Another student already has this email');
    await edit('Contact and address');
    type(box('Email', 'Student'), 'taken@example.com');
    await save();
    await waitFor(() => expect(box('Email', 'Student')).toHaveAccessibleDescription('Another student already has this email'));
    expect(box('Email', 'Student')).toBeInvalid();
    expect(box('Email', 'Student')).toHaveFocus();
    expect(box('Email', 'Student')).toHaveValue('taken@example.com');
    expect(screen.queryByText(/didn't save/)).toBeNull();
  });

  it('a double click sends one request, and nothing closes while it is on its way', async () => {
    let release!: () => void;
    const until = new Promise<void>((r) => (release = r));
    school.holdWhen = (called) => (called === PUT ? until : undefined);
    await edit('Notes');
    type(box('Notes'), 'Prefers evenings.');
    const it = button('Save');
    fireEvent.click(it);
    fireEvent.click(it);
    await waitFor(() => expect(sent(PUT)).toHaveLength(1));
    await press(button('Close'));
    expect(panel('Notes')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: LEAVE })).toBeNull();
    await act(async () => release());
    await waitFor(gone);
    expect(sent(PUT)).toHaveLength(1);
  });
});

describe('every way out', () => {
  const ways: [string, () => Promise<unknown>][] = [
    ['X', () => press(button('Close'))],
    ['Cancel', () => press(button('Cancel'))],
    ['Escape', () => user().keyboard('{Escape}')],
  ];
  it.each(ways)('%s: just closes when nothing changed', async (_way, go) => {
    await edit('Notes');
    await go();
    await waitFor(gone);
    expect(button('Edit notes')).toHaveFocus();
  });

  it.each(ways)('%s: asks when something did', async (_way, go) => {
    await edit('Notes');
    type(box('Notes'), 'Prefers evenings.');
    await go();
    const ask = screen.getByRole('dialog', { name: LEAVE });
    await press(within(ask).getByRole('button', { name: 'Keep editing' }));
    expect(box('Notes')).toHaveValue('Prefers evenings.');
    await go();
    await press(button('Leave'));
    await waitFor(gone);
    expect(writes()).toEqual([]);
    expect(button('Edit notes')).toHaveFocus();
    // Opened again it is what is on file.
    await press(button('Edit notes'));
    expect(box('Notes')).toHaveValue('Prefers mornings.');
  });

  it('a press beside it does nothing: it is a form', async () => {
    await edit('Notes');
    fireEvent.click(screen.getByTestId('menu-veil'));
    expect(panel('Notes')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: LEAVE })).toBeNull();
  });

  it("the phone's Back: closes the panel and nothing else, and asks when something is typed", async () => {
    setWidth(false);
    await open();
    await press(button(/^Notes/));
    await press(button('Edit notes'));
    await phoneBack();
    // The part it was opened from is still there.
    expect(screen.getAllByRole('dialog').map((d) => d.getAttribute('aria-label'))).toEqual(['Notes']);
    await press(button('Edit notes'));
    type(box('Notes'), 'Prefers evenings.');
    for (let i = 0; i < 2; i += 1) {
      await phoneBack();
      await press(within(screen.getByRole('dialog', { name: LEAVE })).getByRole('button', { name: 'Keep editing' }));
      expect(box('Notes')).toHaveValue('Prefers evenings.');
    }
    await phoneBack();
    await press(button('Leave'));
    await waitFor(() => expect(screen.getAllByRole('dialog').map((d) => d.getAttribute('aria-label'))).toEqual(['Notes']));
    await phoneBack();
    gone();
    expect(screen.getByRole('heading', { level: 1, name: 'Mia Minor' })).toBeInTheDocument();
    await phoneBack();
    expect(await screen.findByRole('heading', { level: 1, name: 'Students' })).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it("the phone's Back in a guardian goes back to the rest of the panel", async () => {
    await edit('Contact and address');
    await press(button('Edit Bert Lee'));
    await phoneBack();
    expect(within(panel('Contact and address')).getByRole('heading', { name: 'Contact and address' })).toBeInTheDocument();
    expect(button('Edit Bert Lee')).toHaveFocus();
    await phoneBack();
    await waitFor(gone);
  });

  it('Escape in the question keeps editing', async () => {
    await edit('Notes');
    type(box('Notes'), 'x');
    await user().keyboard('{Escape}');
    await user().keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: LEAVE })).toBeNull();
    expect(box('Notes')).toHaveValue('x');
  });
});

describe('guardians, inside Contact and address', () => {
  const G = 'GET /guardians/g-Asha/students';
  const list = () => screen.getByRole('region', { name: 'Parents and guardians' });

  it('changes one at once, sends only what changed, and says Saved beside them', async () => {
    await edit('Contact and address');
    type(box('City', 'Home address'), 'Chula Vista');
    await press(button('Edit Asha Lee'));
    expect(screen.getByRole('heading', { name: 'Edit Asha Lee' })).toHaveFocus();
    type(box('Phone'), '5550105555');
    await press(button('Save guardian'));
    await waitFor(() => expect(list()).toHaveTextContent('Saved'));
    expect(writes()).toEqual(['PUT /guardians/g-Asha']);
    expect(sent('PUT /guardians/g-Asha')).toEqual([{ phone: '(555) 010-5555' }]);
    expect(button('Edit Asha Lee')).toHaveFocus();
    // The rest of the panel waits for its own button.
    expect(box('City', 'Home address')).toHaveValue('Chula Vista');
  });

  it('emptying the email empties it, and the relationship is only this student\'s', async () => {
    await edit('Contact and address');
    await press(button('Edit Asha Lee'));
    type(box('Email'), '');
    fireEvent.change(box('Relationship'), { target: { value: 'legal_guardian' } });
    await press(button('Save guardian'));
    await waitFor(() => expect(writes()).toEqual(['PUT /guardians/g-Asha', 'PUT /students/s-mia-minor/guardians/g-Asha']));
    expect(sent('PUT /guardians/g-Asha')).toEqual([{ email: null }]);
    expect(sent('PUT /students/s-mia-minor/guardians/g-Asha')).toEqual([{ relationship: 'legal_guardian' }]);
  });

  it('says that it changes for a brother or sister too', async () => {
    school.linked['g-Asha'] = [{ id: 's-mia-minor', fullName: 'Mia Minor' }, { id: 's-sib', fullName: 'Rohan Minor' }];
    await edit('Contact and address');
    await press(button('Edit Asha Lee'));
    expect(await screen.findByText(/Also the guardian of Rohan Minor\. A new name, phone or email changes for them too\./)).toBeInTheDocument();
  });

  it('and says so in general when it could not be looked up', async () => {
    school.fail[G] = 500;
    await edit('Contact and address');
    await press(button('Edit Asha Lee'));
    expect(await screen.findByText(/If a brother or sister has the same guardian/)).toBeInTheDocument();
  });

  it('make primary is one click, and once', async () => {
    await edit('Contact and address');
    await press(button('Edit Bert Lee'));
    const it = button('Make primary');
    fireEvent.click(it);
    fireEvent.click(it);
    await waitFor(() => expect(document.querySelector('form:not([hidden])')).toHaveTextContent('Saved'));
    expect(writes()).toEqual(['PUT /students/s-mia-minor/guardians/g-Bert/primary']);
  });

  it('remove asks first', async () => {
    await edit('Contact and address');
    await press(button('Edit Bert Lee'));
    await press(button('Remove from Mia'));
    const ask = screen.getByRole('dialog', { name: 'Remove Bert Lee?' });
    await press(within(ask).getByRole('button', { name: 'Keep' }));
    expect(writes()).toEqual([]);
    await press(button('Remove from Mia'));
    school.after['DELETE /students/s-mia-minor/guardians/g-Bert'] = () => { school.guardians['s-mia-minor'] = school.guardians['s-mia-minor'].slice(1); };
    await press(button('Remove'));
    await waitFor(() => expect(list()).not.toHaveTextContent('Bert'));
    expect(writes()).toEqual(['DELETE /students/s-mia-minor/guardians/g-Bert']);
    expect(button('Add a parent or guardian')).toHaveFocus();
  });

  it('the only guardian of a minor stays, and it says why', async () => {
    school.guardians['s-mia-minor'] = [guardian('Asha', '(555) 010-0009', { isPrimary: true })];
    await edit('Contact and address');
    await press(button('Edit Asha Lee'));
    expect(button('Remove from Mia')).toBeDisabled();
    expect(screen.getByText(/A minor needs at least one guardian/)).toBeInTheDocument();
  });

  const fillIn = async () => {
    await press(button('Add a parent or guardian'));
    type(box('First name'), 'Nina');
    type(box('Last name'), 'Lee');
    type(box('Phone'), '5550104444');
    fireEvent.change(box('Relationship'), { target: { value: 'mother' } });
  };
  const typed = { firstName: 'Nina', lastName: 'Lee', phone: '(555) 010-4444' };

  it('adds a new one: checked first, then made, then linked', async () => {
    school.answers['POST /guardians'] = { id: 'g-Nina' };
    await edit('Contact and address');
    await fillIn();
    school.after['POST /students/s-mia-minor/guardians'] = () => school.guardians['s-mia-minor'].push(guardian('Nina', '(555) 010-4444'));
    await press(button('Add guardian'));
    await waitFor(() => expect(list()).toHaveTextContent('Nina'));
    expect(sent('GET /guardians/exact-match')).toHaveLength(1);
    expect(sent('POST /guardians')).toEqual([typed]);
    expect(sent('POST /students/s-mia-minor/guardians')).toEqual([{ guardianId: 'g-Nina', relationship: 'mother' }]);
    expect(within(list()).getByText('Saved')).toBeInTheDocument();
  });

  it('somebody with that number is on file: links them, only when told to', async () => {
    school.answers['GET /guardians/exact-match'] = [{ ...guardian('Nina', '(555) 010-4444'), id: 'g-old' }];
    await edit('Contact and address');
    await fillIn();
    await press(button('Add guardian'));
    expect(await screen.findByText(/with this email or phone already exists/)).toBeInTheDocument();
    expect(writes()).toEqual([]);
    await press(button('Link to this guardian'));
    await waitFor(() => expect(writes()).toEqual(['POST /students/s-mia-minor/guardians']));
    expect(sent('POST /students/s-mia-minor/guardians')).toEqual([{ guardianId: 'g-old', relationship: 'mother' }]);
  });

  it('or makes a separate one, when told to', async () => {
    school.answers['GET /guardians/exact-match'] = [{ ...guardian('Nina', '(555) 010-4444'), id: 'g-old' }];
    school.answers['POST /guardians'] = { id: 'g-new' };
    await edit('Contact and address');
    await fillIn();
    await press(button('Add guardian'));
    await press(await screen.findByRole('button', { name: 'Create separate record' }));
    await waitFor(() => expect(sent('POST /students/s-mia-minor/guardians')).toEqual([{ guardianId: 'g-new', relationship: 'mother' }]));
    expect(sent('POST /guardians')).toEqual([typed]);
  });

  it('made but not linked: trying again does not make them twice', async () => {
    school.answers['POST /guardians'] = { id: 'g-Nina' };
    school.fail['POST /students/s-mia-minor/guardians'] = 500;
    await edit('Contact and address');
    await fillIn();
    await press(button('Add guardian'));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't add this guardian");
    expect(box('First name')).toHaveValue('Nina');
    school.fail = {};
    await press(button('Add guardian'));
    await waitFor(() => expect(sent('POST /students/s-mia-minor/guardians')).toHaveLength(2));
    expect(sent('POST /guardians')).toHaveLength(1);
  });

  it('chooses one who is on file', async () => {
    school.answers['GET /guardians/candidates'] = [{ ...guardian('Olga', '(555) 010-6666'), id: 'g-olga', linkedStudentNames: ['Rohan Minor'] }];
    await edit('Contact and address');
    await press(button('Add a parent or guardian'));
    await press(button('Choose a guardian on file'));
    type(box('Search by last name, email or phone'), 'Lee');
    await press(await screen.findByRole('button', { name: /Olga Lee.*guardian of Rohan Minor/ }));
    await press(button('Add guardian'));
    await waitFor(() => expect(sent('POST /students/s-mia-minor/guardians')).toEqual([{ guardianId: 'g-olga' }]));
  });

  it('typed and not saved: every way out asks, and Leave goes one step back', async () => {
    await edit('Contact and address');
    type(box('City', 'Home address'), 'Chula Vista');
    await fillIn();
    await press(button('Cancel'));
    await press(within(screen.getByRole('dialog', { name: LEAVE })).getByRole('button', { name: 'Leave' }));
    expect(box('City', 'Home address')).toHaveValue('Chula Vista');
    expect(button('Add a parent or guardian')).toHaveFocus();
  });
});

describe('what opens a panel', () => {
  it('Add for a missing birth date', async () => {
    await open(mia({ dateOfBirth: null }));
    await press(button('Add the birth date'));
    expect(box('Birth date')).toHaveValue('');
  });

  it('Edit contact info in the menu: contact; Full record: the form', async () => {
    await open();
    await press(button('More actions for Mia Minor'));
    await press(menuButton('Edit contact info'));
    expect(panel('Contact and address')).toBeInTheDocument();
    await press(button('Close'));
    await press(button('More actions for Mia Minor'));
    await press(menuButton('Full record'));
    expect(screen.getByTestId('record')).toHaveAttribute('data-tab', 'details');
  });

  it.each(['owner', 'admin', 'staff'] as const)('%s can edit every part', async (role) => {
    school.role = role;
    await open();
    for (const name of Object.values(NAMES)) {
      await press(button(name));
      expect(screen.getByRole('dialog', { name })).toBeInTheDocument();
      await press(button('Close'));
      await waitFor(gone);
    }
  });

  it.each(['viewer', 'instructor'] as const)('%s cannot', async (role) => {
    school.role = role as typeof school.role;
    await open(mia({ dateOfBirth: null, ...add('no_birth_date') }));
    expect(screen.queryByRole('button', { name: /^(Edit|Add)/ })).toBeNull();
    await press(button('More actions for Mia Minor'));
    expect(menuButtons()).toEqual(['Call', 'Text', 'Email']);
  });
});

describe('the small fixes on the page', () => {
  const finished = { progress: { track: 'completed', percentComplete: 100, displayLabel: 'Completed' }, activeEnrollment: null, lifecycleStatus: 'completed', group: null };

  it.each([['three lessons', 3], ['none', 0]])('a finished student with %s: a full ring with a check mark', async (_what, n) => {
    school.lessons['s-ada-adult'] = Array.from({ length: n }, (_, i) => lesson(`2026-12-0${i + 1}`, 'completed'));
    await open(ada(finished));
    const ring = screen.getByRole('img', { name: 'Program completed', hidden: true });
    expect(ring).toHaveTextContent('');
    expect(ring.querySelectorAll('circle')).toHaveLength(2);
    expect(ring.querySelector('.stroke-status-success-text')).not.toBeNull();
    if (n > 0) expect(document.body).not.toHaveTextContent('No lessons yet');
  });

  it('Book a lesson is not in the menu of an archived student, on both pages', async () => {
    const archived = ada({ lifecycleStatus: 'archived', group: null, archivedAt: '2026-01-15T00:00:00.000Z' });
    await open(archived);
    await press(button('More actions for Ada Adult'));
    expect(menuButtons()).not.toContain('Book a lesson');
    cleanup();
    sessionStorage.setItem('students-filters', JSON.stringify({ status: 'archived' }));
    openAt(pages, '/students');
    await findCard('Ada Adult');
    await press(button('More actions for Ada Adult'));
    expect(menuButtons()).not.toContain('Book a lesson');
  });

  it('on a laptop: Lessons, Notes, Payments and History on the left', async () => {
    await open();
    const columns = [...screen.getByRole('region', { name: 'Lessons' }).parentElement!.parentElement!.children];
    expect(columns.map((c) => [...c.querySelectorAll('section[aria-label]')].map((s) => s.getAttribute('aria-label')))).toEqual([
      ['Lessons', 'Notes', 'Payments', 'History'], ['Contact and address', 'Permit and DMV', 'Programs'],
    ]);
  });

  it('on a phone: the start of the note, after Lessons', async () => {
    setWidth(false);
    await open(mia({ notes: 'Prefers mornings.\nNervous on the freeway.' }));
    const rows = within(screen.getByRole('list', { name: 'More about Mia Minor' })).getAllByRole('button').map((b) => b.textContent);
    expect(rows[0]).toMatch(/^Lessons/);
    expect(rows[1]).toBe('NotesPrefers mornings. Nervous on the freeway.');
  });
});

// The names as the real server sends them (backend secondEmergencyContactRealDb, §113).
describe('the second emergency contact', () => {
  const second = { emergencyContact2FirstName: 'Ed', emergencyContact2LastName: 'Two', emergencyContact2Phone: '(555) 010-0200' };

  it('added in the panel, it is on the page', async () => {
    await edit('Contact and address', mia({ emergencyContact2FirstName: null, emergencyContact2LastName: null, emergencyContact2Phone: null }));
    school.after[PUT] = (body) => change('Mia Minor', body);
    await press(button('Add a second emergency contact'));
    type(box('First name', 'Second emergency contact'), 'Ed');
    type(box('Last name', 'Second emergency contact'), 'Two');
    type(box('Phone', 'Second emergency contact'), '5550100200');
    await save();
    await waitFor(gone);
    expect(sent(PUT)).toEqual([second]);
    expect(await screen.findByText('Ed Two')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Call Ed Two, (555) 010-0200' })).toBeInTheDocument();
  });

  it('emptied in the panel, it is really cleared: null for all three, and off the page', async () => {
    await edit('Contact and address');
    school.after[PUT] = (body) => change('Mia Minor', body);
    for (const label of ['First name', 'Last name', 'Phone']) type(box(label, 'Second emergency contact'), '');
    await save();
    await waitFor(gone);
    expect(sent(PUT)).toEqual([{ emergencyContact2FirstName: null, emergencyContact2LastName: null, emergencyContact2Phone: null }]);
    await waitFor(() => expect(screen.queryByText('Ed Two')).toBeNull());
    expect(screen.getByText('Em One')).toBeInTheDocument();
  });
});
