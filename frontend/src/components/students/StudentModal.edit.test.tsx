// The full record on a student who exists (docs/ARCHITECTURE.md §113), over a fake server that answers like the real one.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Student } from '@/types';
import { btw, installSchool, minor, openAt, removeSchool, row, school, sent, writes } from '@/test/studentsPage';
import { StudentModal } from './StudentModal';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const PUT = 'PUT /students/s-mia-minor';
/** As the API sends her: null where nothing is on file, dates with a time, hours as text. */
const ON_FILE = {
  ...minor, ...btw(1, 3), middleName: 'Rose', fullName: 'Mia Rose Minor', email: 'mia@example.com', phone: '(555) 010-0001', address: null,
  addressLine1: '342 Test Ave', addressLine2: null, city: 'National City', state: 'CA', zipCode: '91950',
  pickupAddressDifferentFromHome: false, pickupAddressLine1: null, pickupAddressLine2: null, pickupCity: null, pickupState: null, pickupZipCode: null,
  emergencyContactFirstName: 'Em', emergencyContactLastName: 'One', emergencyContactPhone: '(555) 010-0100',
  emergencyContact2FirstName: 'Ed', emergencyContact2LastName: 'Two', emergencyContact2Phone: '(555) 010-0200',
  learnerPermitNumber: 'Y1234567', learnerPermitIssueDate: '2026-06-01T00:00:00.000Z', learnerPermitExpiration: '2027-06-01T00:00:00.000Z',
  notes: 'Prefers mornings.',
};
const onClose = vi.fn();
const open = (over: object = {}) => {
  const student = row('Mia Minor', { ...ON_FILE, ...over });
  school.rows = [student];
  openAt({ '/form': () => <StudentModal student={student as unknown as Student} onClose={onClose} /> }, '/form');
};
const box = (name: string) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
const saved = async () => {
  save();
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  return sent(PUT);
};

beforeEach(() => {
  installSchool();
  onClose.mockReset();
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe('the second emergency contact in the full record', () => {
  it('is shown', () => {
    open();
    expect(['guardian2_firstname_input', 'guardian2_lastname_input', 'guardian2_phone_input'].map((name) => box(name).value)).toEqual(['Ed', 'Two', '(555) 010-0200']);
  });

  it('is shown also when there is no first one', () => {
    open({ emergencyContactFirstName: null, emergencyContactLastName: null, emergencyContactPhone: null });
    expect(box('guardian2_firstname_input')).toHaveValue('Ed');
  });

  it('emptied, it is really cleared: null for all three', async () => {
    open();
    for (const name of ['guardian2_firstname_input', 'guardian2_lastname_input', 'guardian2_phone_input']) type(name, '');
    expect(await saved()).toEqual([{ emergencyContact2FirstName: null, emergencyContact2LastName: null, emergencyContact2Phone: null }]);
  });

  it('"Add secondary contact" without typing anything is no change', async () => {
    open({ emergencyContact2FirstName: null, emergencyContact2LastName: null, emergencyContact2Phone: null });
    fireEvent.click(screen.getByRole('button', { name: '+ Add secondary contact' }));
    await saved();
    expect(writes()).toEqual([]);
  });
});

describe('the full record saves what changed, and no more', () => {
  it('nothing changed: it closes, and nothing is sent', async () => {
    open();
    await saved();
    expect(writes()).toEqual([]);
  });

  it('a student with hardly anything on file, nothing changed: nothing is sent', async () => {
    open(Object.fromEntries(Object.keys(ON_FILE).filter((k) => !/^(phone|progress|activeEnrollment|fullName|pickupAddressDifferentFromHome)$/.test(k)).map((k) => [k, null])));
    await saved();
    expect(writes()).toEqual([]);
  });

  it.each<[string, string, object]>([
    ['guardian2_phone_input', '5550100277', { emergencyContact2Phone: '(555) 010-0277' }],
    ['student_notes_input', 'Prefers evenings.', { notes: 'Prefers evenings.' }],
    ['student_notes_input', '', { notes: null }],
    ['student_email_input', '', { email: null }],
    ['student_email_input', 'new@example.com', { email: 'new@example.com' }],
    ['permit_number_input', '', { learnerPermitNumber: null }],
    ['permit_expiry_input', '2027-07-01', { learnerPermitExpiration: '2027-07-01' }],
    ['student_middlename_input', '', { firstName: 'Mia', middleName: null, lastName: 'Minor', fullName: 'Mia Minor' }],
    ['student_firstname_input', 'Maya', { firstName: 'Maya', middleName: 'Rose', lastName: 'Minor', fullName: 'Maya Rose Minor' }],
  ])('%s to "%s"', async (name, value, body) => {
    open();
    type(name, value);
    expect(await saved()).toEqual([body]);
  });

  it('typed back, a space at the end, or the phone written another way: no change', async () => {
    open();
    type('student_notes_input', 'Something else');
    type('student_notes_input', 'Prefers mornings. ');
    type('student_phone_input', '555.010.0001');
    await saved();
    expect(writes()).toEqual([]);
  });

  it('training hours alone: a number', async () => {
    open();
    fireEvent.change(screen.getByTitle('Training hours required'), { target: { value: '8.5' } });
    expect(await saved()).toEqual([{ hoursRequired: 8.5 }]);
  });

  it('a pickup address typed and then not used is not sent', async () => {
    open();
    const tick = screen.getByRole('checkbox', { name: /pickup/i });
    fireEvent.click(tick);
    type('student_pickup_street_input', '1 School Rd');
    fireEvent.click(tick);
    await saved();
    expect(writes()).toEqual([]);
  });

  it('an emptied street also empties the old address in one line', async () => {
    open({ address: '342 Test Ave, National City' });
    type('student_street_input', '');
    expect(await saved()).toEqual([{ addressLine1: null, address: null }]);
  });

  it('a name of spaces is refused before sending', async () => {
    open();
    type('student_firstname_input', '  ');
    save();
    expect(await screen.findByText('Enter a first and last name.')).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it('refused: the reason is shown, and what was typed stays', async () => {
    open();
    school.fail[PUT] = 409;
    school.failWith = { error: 'Another student already has this email' };
    type('student_email_input', 'taken@example.com');
    save();
    expect(await screen.findByText('Another student already has this email')).toBeInTheDocument();
    expect(box('student_email_input')).toHaveValue('taken@example.com');
    expect(onClose).not.toHaveBeenCalled();
  });
});
