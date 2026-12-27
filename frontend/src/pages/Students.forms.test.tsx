// The older forms over the Students page and Side by side (docs/ARCHITECTURE.md §116),
// with the real forms over a fake server.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, INSTRUCTORS, pick, setOpen } from '@/test/booking';
import { book, findCard, installSchool, menuButton, minor, money, openAt, pay, removeSchool, row, school, sent, setWidth, writes } from '@/test/studentsPage';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const LEAVE = 'Leave without saving?';
let navigate: ReturnType<typeof useNavigate>;
let path = '';
const back = () => act(async () => navigate(-1));
const withBack = (Page: React.ComponentType) => () => {
  navigate = useNavigate();
  path = useLocation().pathname;
  return <Page />;
};
const pages = { '/students': withBack(StudentsPage), '/students/:id': withBack(StudentPage) };
const press = (name: string | RegExp, area: HTMLElement = document.body) => act(async () => fireEvent.click(within(area).getAllByRole('button', { name })[0]));
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 30)); });
const form = (name: string | RegExp) => screen.findByRole('dialog', { name });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const item = async (name: string) => act(async () => fireEvent.click(menuButton(name)));

beforeEach(() => {
  installSchool();
  setWidth(1366);
  school.rows = [
    row('Samuel Ward', { ...pay(450, true) }),
    row('Layla Cook', { ...minor, ...book(), balance: money({}), addressLine1: '1 A St', zipCode: '92101' }),
    row('Tia Track'),
  ];
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  removeSchool();
});

const openSide = async () => {
  localStorage.setItem('students_view', 'side');
  openAt(pages, '/students');
  await screen.findByRole('button', { name: 'Take a payment' });
  return screen.getByTestId('side-student');
};

describe('Side by side: a form open while the window gets narrower keeps what was typed', () => {
  const FORMS: [string, RegExp, () => HTMLElement][] = [
    ['Take a payment', /^Take a payment from Samuel Ward$/, () => screen.getByLabelText('Notes (optional)')],
  ];
  it.each(FORMS)('%s', async (button, name, field) => {
    const side = await openSide();
    await press(button, side);
    await form(name);
    type(field(), 'Typed by hand');
    for (const width of [1100, 900, 375, 1366]) {
      act(() => setWidth(width));
      await settle();
      expect(await form(name)).toBeInTheDocument();
      expect(field()).toHaveValue('Typed by hand');
    }
    await back();
    expect(await form(LEAVE)).toBeInTheDocument();
    await press('Leave');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(path).toBe('/students');
    expect(writes()).toEqual([]);
  });

  it('Book a lesson: what was picked and what was typed, also with its details open', async () => {
    const side = await openSide();
    await press('Book a lesson', side);
    const name = /^Book a lesson for Samuel Ward$/;
    await form(name);
    await settle();
    if (!screen.queryByRole('dialog', { name: 'Lesson details' })) await press(/^Lesson details/);
    await act(async () => fireEvent.click(screen.getByRole('radio', { name: /^Another place/ })));
    const field = () => screen.getByRole('textbox', { name: 'Address of the other place' });
    type(field(), 'Typed by hand');
    for (const width of [1100, 900, 375, 1366]) {
      act(() => setWidth(width));
      await settle();
      expect(await form(name)).toBeInTheDocument();
      expect(field()).toHaveValue('Typed by hand');
    }
    // The first one shuts the details, the next one asks.
    await back();
    await settle();
    expect(screen.queryByRole('dialog', { name: LEAVE })).toBeNull();
    await back();
    expect(await form(LEAVE)).toBeInTheDocument();
    await press('Leave');
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(path).toBe('/students');
    expect(writes()).toEqual([]);
  });

  it('the full record', async () => {
    const side = await openSide();
    await press(/^More/, side);
    await item('Full record');
    const notes = () => document.querySelector<HTMLTextAreaElement>('[name="student_notes_input"]')!;
    await form('Full record of Samuel Ward');
    type(notes(), 'Typed by hand');
    act(() => setWidth(375));
    await settle();
    expect(notes()).toHaveValue('Typed by hand');
  });
});

describe('Back closes the form, and the page stays with its filter', () => {
  it('Take a payment, from the card', async () => {
    openAt(pages, '/students');
    await findCard('Samuel Ward');
    await press(/^To pay/);
    await waitFor(() => expect(screen.queryByText('Tia Track')).toBeNull());
    await press(/^More/, await findCard('Samuel Ward'));
    await item('Full record');
    await form('Full record of Samuel Ward');
    await settle();
    await back();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(path).toBe('/students');
    expect(screen.getByRole('button', { name: /^To pay/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Tia Track')).toBeNull();
    await back();
    expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
  });

  it('Add a student: Book Lesson after it opens the booking in its place; without an address its details are first, and each has one Back', async () => {
    school.answers['POST /students'] = { ...school.rows[2], id: 's-new', fullName: 'New Person' };
    openAt(pages, '/students');
    await findCard('Samuel Ward');
    await press(/^Add (a )?student$/i);
    const dialog = await form('Add a student');
    type(within(dialog).getAllByPlaceholderText('First')[0], 'New');
    type(within(dialog).getAllByPlaceholderText('Last')[0], 'Person');
    type(within(dialog).getAllByPlaceholderText('(555) 123-4567')[0], '5550100005');
    await press('Create Student', dialog);
    await screen.findByText('Student Added!');
    await press('Book Lesson', dialog);
    expect(await form(/^Book a lesson for/)).toBeInTheDocument();
    expect(await form('Lesson details')).toHaveTextContent('Type one with a ZIP code');
    await settle();
    await back();
    await settle();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await back();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(path).toBe('/students');
  });
});

describe('a guardian opened over the full record', () => {
  it('Enroll another student asks before the form under it is left', async () => {
    school.guardians['s-layla-cook'] = [{ id: 'g1', firstName: 'Bert', lastName: 'Lee', phone: '(555) 010-0008', email: null, isPrimary: true, relationship: 'father' }];
    school.answers['GET /guardians/g1'] = { id: 'g1', firstName: 'Bert', lastName: 'Lee', phone: '(555) 010-0008', email: null };
    school.linked['g1'] = [{ ...school.rows[1], isPrimary: true }];
    openAt(pages, '/students');
    await press(/^More/, await findCard('Layla Cook'));
    await item('Full record');
    await form('Full record of Layla Cook');
    const notes = () => document.querySelector<HTMLTextAreaElement>('[name="student_notes_input"]')!;
    type(notes(), 'Typed by hand');
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: /^Bert Lee/ })));
    await form('Edit guardian');
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: /^Enroll another student/ })));
    expect(await form(LEAVE)).toBeInTheDocument();
    await press('Keep editing');
    expect(notes()).toHaveValue('Typed by hand');
    expect(screen.queryByRole('dialog', { name: 'Edit guardian' })).toBeNull();
    // Back and forth: one Back asks, and the page is still there.
    await settle();
    await back();
    await press('Leave', await form(LEAVE));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(path).toBe('/students');
  });
});

describe('booking from the full record', () => {
  it.each(['classroom', 'road_test_prep'])('booking again from an older %s lesson is behind the wheel, at the price of the school (§119)', async (lessonType) => {
    school.instructors = INSTRUCTORS;
    setOpen([at('2026-12-29', '10:00')]);
    school.answers['GET /lessons/student/s-layla-cook/most-recent'] = { id: 'l-old', instructorId: 'i-dana', duration: '60.00', lessonType, cost: '70.00', startTime: '09:00:00', pickupAddress: '9 School Rd, San Diego, CA 92102' };
    openAt(pages, '/students');
    await findCard('Layla Cook');
    await press('More actions for Layla Cook');
    await item('Full record');
    const record = await form('Full record of Layla Cook');
    await settle();
    await press(/^Book Lesson/, record);
    await form('Book a lesson for Layla Cook');
    await pick(/10:00 AM/);
    await press('Book without payment');
    await settle();
    expect(sent('POST /lessons')).toEqual([expect.objectContaining({ lessonType: 'behind_wheel', cost: 150, duration: 60, instructorId: 'i-dana', pickupAddress: '9 School Rd, San Diego, CA 92102' })]);
  });
});
