// What the Students page opens (docs/ARCHITECTURE.md §108): the guardians, the
// search, the record, the menu and its dialogs, all with the real components,
// over the fake server of studentsPage.tsx. The cards, sections, filters and
// steps are in Students.cards.test.tsx.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { book, btw, card, fee, findCard, inSection, installSchool, minor, openStudents, removeSchool, row, school, sent, writes } from '@/test/studentsPage';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);
vi.mock('@/components/scheduling/SmartBookingForm', () => ({
  SmartBookingForm: (props: Record<string, unknown>) => (
    <div
      data-testid="smart-booking-form"
      data-prefilled={JSON.stringify([props.prefilledInstructorId, props.prefilledDuration, props.prefilledLessonType, props.prefilledTimePreference, props.prefilledPickupAddress])}
    />
  ),
}));

const user = () => userEvent.setup();
const press = (el: HTMLElement) => user().click(el);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const open = (state?: object) => openStudents(StudentsPage, state);
const search = () => screen.getByRole('textbox', { name: 'Search students and guardians' });

const JANE = { id: 'guardian-1', tenantId: 't', firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', phone: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };

beforeEach(() => {
  installSchool();
  school.rows = [row('Jessica Park')];
  school.answers['GET /guardians'] = [JANE];
  school.answers['GET /guardians/guardian-1'] = JANE;
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe('Guardians tab', () => {
  const openJane = async () => {
    open();
    await press(await screen.findByRole('button', { name: 'Guardians' }));
    await press(await screen.findByText('Jane Doe'));
  };

  it('the guardians load only once asked for, in place of the students', async () => {
    open();
    await findCard('Jessica Park');
    expect(sent('GET /guardians')).toHaveLength(0);
    await press(button('Guardians'));
    expect(await screen.findByText('Jane Doe')).toBeInTheDocument();
    expect(screen.queryByText('Jessica Park')).toBeNull();
  });

  it('the "Add" button follows the tab', async () => {
    open();
    await press(await screen.findByRole('button', { name: 'Guardians' }));
    await press(button('Add a guardian'));
    expect(await screen.findByRole('heading', { name: /guardian/i, level: 2 })).toBeInTheDocument();
  });

  it('a guardian row opens the guardian', async () => {
    await openJane();
    expect(await screen.findByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });

  // The phone-call flow: the guardian is linked and the address comes over,
  // never the birth date, the permit or anything else of the brother or sister.
  it('"Enroll another student" opens the student form filled in from the guardian\'s main student, without a birth date', async () => {
    school.answers['GET /guardians/guardian-1/students'] = [{
      id: 'student-1', fullName: 'Alice Doe', lastName: 'Doe', addressLine1: '123 Main St', city: 'Springfield', state: 'CA', zipCode: '90001',
      emergencyContactFirstName: 'Jane', emergencyContactLastName: 'Doe', emergencyContactPhone: '5550100', isPrimary: true, relationship: 'mother',
    }];
    await openJane();
    await press(await screen.findByRole('button', { name: /enroll another student/i }));
    expect(await screen.findByRole('button', { name: /create student/i })).toBeInTheDocument();
    const field = (name: string) => (document.getElementsByName(name)[0] as HTMLInputElement).value;
    expect(field('student_lastname_input')).toBe('Doe');
    expect(field('student_street_input')).toBe('123 Main St');
    expect(field('student_dob_input')).toBe('');
  });
});

describe('search', () => {
  const find = async (term: string) => {
    open();
    await findCard('Jessica Park');
    await user().type(search(), term);
    await waitFor(() => expect(school.calls.filter((c) => c.call === 'GET /search/people').map((c) => c.query.q)).toEqual([term]));
  };

  it('finds students and guardians of the whole school, in place of the list and its filters', async () => {
    school.people = [
      { type: 'student', id: 's-jessica-park', name: 'Jessica Smith', email: 'jessica@example.com', phone: null },
      { type: 'guardian', id: 'guardian-1', name: 'Jane Smith', email: null, phone: '5550100' },
    ];
    await find('Smith');
    expect(await screen.findByText('Jane Smith')).toBeInTheDocument();
    expect(screen.getByText('Student')).toBeInTheDocument();
    expect(screen.getByText('Guardian')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull();
    expect(screen.queryByText('Jessica Park')).toBeNull();
  });

  it('the list and its filters are back when the search is cleared', async () => {
    await find('xyz');
    await press(button('Clear search'));
    expect(await findCard('Jessica Park')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Show' })).toBeInTheDocument();
  });

  it('a guardian found opens the guardian', async () => {
    school.people = [{ type: 'guardian', id: 'guardian-1', name: 'Jane Smith', email: null, phone: '5550100' }];
    await find('Smith');
    await press(await screen.findByText('Jane Smith'));
    expect(await screen.findByRole('button', { name: /save changes/i })).toBeInTheDocument();
  });

  it('an archived student is found, says so, and opens', async () => {
    school.rows.push(row('Ada Chen', { lifecycleStatus: 'archived', group: null }));
    school.people = [{ type: 'student', id: 's-ada-chen', name: 'Ada Chen', email: null, phone: null, archivedAt: '2026-01-15T00:00:00.000Z' }];
    await find('Ada');
    expect(await screen.findByText('Archived')).toBeInTheDocument();
    await press(screen.getByText('Ada Chen'));
    expect(await screen.findByTestId('student-page')).toHaveTextContent('Page of Ada Chen');
  });
});

describe('the record', () => {
  // A numeric column arrives as "60.00", and the form adds with it.
  it('Book Lesson in it starts from the last lesson, its duration as a number', async () => {
    school.answers['GET /lessons/student/s-jessica-park/most-recent'] = {
      id: 'lesson-1', instructorId: 'instructor-1', duration: '60.00', lessonType: 'behind_wheel', startTime: '09:00:00', pickupAddress: '123 Main St',
    };
    open();
    await findCard('Jessica Park');
    await press(button('More actions for Jessica Park'));
    await press(screen.getByRole('menuitem', { name: 'Full form' }));
    const record = (await screen.findByLabelText('Close modal')).closest('div')!.parentElement!;
    await waitFor(() => expect(sent('GET /lessons/student/s-jessica-park/most-recent')).toHaveLength(1));
    await press(await within(record).findByRole('button', { name: /book lesson/i }));
    const [instructor, duration, type, , address] = JSON.parse((await screen.findByTestId('smart-booking-form')).dataset.prefilled!);
    expect([instructor, duration, type, address]).toEqual(['instructor-1', 60, 'behind_wheel', '123 Main St']);
  });

  it.each([
    ['active', 'Active', 'text-tx-secondary'],
    ['dropped', 'Dropped', 'text-status-warning-text'],
    ['completed', 'Completed', 'text-status-success-text'],
    ['archived', 'Archived', 'text-primary'],
  ])('Full form on a student (%s) opens the record with that status in its header', async (status, label, tone) => {
    school.rows = [row('Chip Student', { lifecycleStatus: status })];
    sessionStorage.setItem('students-filters', JSON.stringify({ status }));
    open();
    await findCard('Chip Student');
    await press(button('More actions for Chip Student'));
    await press(screen.getByRole('menuitem', { name: 'Full form' }));
    const chip = await screen.findByTestId('lifecycle-status-chip');
    expect(chip).toHaveTextContent(label);
    expect(chip.className).toContain(tone);
    expect(screen.getByRole('heading', { name: 'Chip Student' })).toBeInTheDocument();
  });
});

describe('a dropped student of driver education', () => {
  it('reads what happened and what is owed, not "12 hours"', async () => {
    school.rows = [row('Package Student', {
      ...btw(0, 0), activeEnrollment: null, progress: undefined, lifecycleStatus: 'dropped', group: null,
      deEnrollment: { id: 'de-1', status: 'withdrawn', completed: false, deDeliveryMode: 'online', manualCompletedHours: 12, cohortName: null, awaitingCertificate: false },
      balance: { owed: '150.00', credit: '0', unknown: false, hasMoneyHistory: true },
      closeOut: { id: 'co-1', reasonCode: 'moved_away', note: null, closedOnDate: '2026-12-04', closedByName: 'Sam Owner', lessonsCancelled: 0, amountWrittenOff: 0, amountKeptOwed: 150, archived: false },
    })];
    sessionStorage.setItem('students-filters', JSON.stringify({ status: 'dropped' }));
    open();
    expect(await findCard('Package Student')).toHaveTextContent('Dropped - owes $150');
    expect(card('Package Student')).not.toHaveTextContent('hours logged');
  });
});

// One "More" menu per student, the same on a card and in the list.
describe.each(['list', 'cards'] as const)('the "More" menu (%s)', (view) => {
  const trigger = (name: string) => button(`More actions for ${name}`);
  const openMenu = async (name = 'Jessica Park') => {
    localStorage.setItem('students_view', view);
    open();
    await findCard(name);
    await press(trigger(name));
    return screen.findByRole('menu', { name: `More actions for ${name}` });
  };

  it('there is exactly one per student', async () => {
    school.rows = [row('Jessica Park'), row('Sam Two')];
    localStorage.setItem('students_view', view);
    open();
    await findCard('Sam Two');
    expect(screen.getAllByRole('button', { name: /^More actions for / })).toHaveLength(2);
  });

  it('Delete asks for confirmation, and nothing is sent until then', async () => {
    const menu = await openMenu();
    await press(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByText(/permanently delete this student\? this can't be undone\./i)).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it('a refused Delete is shown', async () => {
    school.fail['DELETE /students/s-jessica-park'] = 409;
    school.failWith = { error: "This student has 2 lessons, which must be kept, so they can't be deleted.", code: 'STUDENT_HAS_RECORDS_CANNOT_ARCHIVE' };
    const menu = await openMenu();
    await press(within(menu).getByRole('menuitem', { name: 'Delete' }));
    await press(await screen.findByRole('button', { name: /delete permanently/i }));
    expect(await screen.findByText(/which must be kept/i)).toBeInTheDocument();
    expect(writes()).toEqual(['DELETE /students/s-jessica-park']);
  });

  it('Drop student opens the drop dialog for that student', async () => {
    school.holdWhen = (called) => (called.includes('close-out') ? new Promise(() => undefined) : undefined);
    const menu = await openMenu();
    await press(within(menu).getByRole('menuitem', { name: 'Drop student' }));
    expect(await screen.findByRole('heading', { name: 'Drop Jessica Park' })).toBeInTheDocument();
    expect(school.calls.map((c) => c.call).filter((c) => c.includes('close-out'))).toEqual([expect.stringContaining('/students/s-jessica-park/')]);
  });

  it('keyboard: Enter opens on the first item, the arrows move, Escape closes and gives the focus back', async () => {
    localStorage.setItem('students_view', view);
    open();
    await findCard('Jessica Park');
    const keys = user();
    trigger('Jessica Park').focus();
    await keys.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    const item = (name: string) => within(menu).getByRole('menuitem', { name });
    expect(trigger('Jessica Park')).toHaveAttribute('aria-expanded', 'true');
    expect(item('Edit')).toHaveFocus();
    await keys.keyboard('{ArrowDown}');
    expect(item('Book lesson')).toHaveFocus();
    await keys.keyboard('{End}');
    expect(item('Delete')).toHaveFocus();
    await keys.keyboard('{ArrowDown}');
    expect(item('Edit')).toHaveFocus();
    await keys.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger('Jessica Park')).toHaveFocus();
  });

  it('on a narrow screen the menu stays inside it, and each item is 44px', async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    try {
      localStorage.setItem('students_view', view);
      open();
      await findCard('Jessica Park');
      trigger('Jessica Park').getBoundingClientRect = () => ({ left: 16, right: 60, top: 200, bottom: 244, width: 44, height: 44, x: 16, y: 200, toJSON: () => ({}) });
      await press(trigger('Jessica Park'));
      const menu = await screen.findByRole('menu');
      const left = parseFloat(menu.style.left);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left + 192).toBeLessThanOrEqual(375 - 8);
      for (const item of within(menu).getAllByRole('menuitem')) expect(item.className).toMatch(/min-h-\[44px\]/);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
  });
});

describe('fees (§72)', () => {
  const flag = (payee: 'school' | 'instructor') => ({ id: `flag-${payee}`, studentId: 's-fee-student', lessonId: 'lesson-1', amount: '50.00', reason: 'Late cancellation', status: 'outstanding', payee });
  const MARK = 'POST /students/s-fee-student/fee-flags/mark-paid';
  const start = async (...flags: object[]) => {
    school.rows = [row('Fee Student', fee(50))];
    school.answers['GET /students/s-fee-student/fee-flags'] = flags;
    open();
    await findCard('Fee Student');
    await press(button('Pay Fee Student'));
  };

  it('owed to the school: asks to confirm, and sends no instructor details', async () => {
    await start(flag('school'));
    expect(await screen.findByText(/Mark \$50.00 in outstanding fees as paid for Fee Student/)).toBeInTheDocument();
    expect(screen.queryByText('How was it paid?')).toBeNull();
    await press(button('Mark paid'));
    await waitFor(() => expect(writes()).toEqual([MARK]));
    expect(sent(MARK)[0]?.instructorPayment ?? undefined).toBeUndefined();
  });

  it('owed to the instructor: needs how and when they were paid', async () => {
    await start(flag('instructor'), flag('school'));
    expect(await screen.findByText(/\$50.00 is owed to the instructor/)).toBeInTheDocument();
    expect(screen.getByText(/\$50.00 owed to the school is recorded as a payment/)).toBeInTheDocument();
    expect(button('Mark paid')).toBeDisabled();
    await press(screen.getByLabelText('Cash'));
    fireEvent.change(screen.getByLabelText('Date paid'), { target: { value: '2026-12-08' } });
    await press(button('Mark paid'));
    await waitFor(() => expect(JSON.stringify(sent(MARK))).toMatch(/cash.*2026-12-08/));
  });

  it('"Not yet" closes it, and nothing is paid', async () => {
    await start(flag('school'));
    await press(await screen.findByRole('button', { name: 'Not yet' }));
    expect(screen.queryByRole('button', { name: 'Mark paid' })).toBeNull();
    expect(writes()).toEqual([]);
  });
});

describe('what the list flags', () => {
  it('a missing guardian or birth date is said beside another step', async () => {
    localStorage.setItem('students_view', 'list');
    school.rows = [row('Gia Guard', { ...book(), ...minor, needsGuardian: true }), row('Bo Birth', { ...book(), dateOfBirth: null }), row('Al Fine', book())];
    open();
    expect(await findCard('Gia Guard')).toHaveTextContent(/No lesson booked.*Guardian missing/);
    expect(card('Bo Birth')).toHaveTextContent(/No lesson booked.*Birth date missing/);
    expect(card('Al Fine')).not.toHaveTextContent(/missing/);
  });

  it('a class that is done and waits for its certificate says so', async () => {
    school.rows = [row('Cal Cert', {
      lifecycleStatus: 'completed', group: null, activeEnrollment: null, progress: undefined,
      deEnrollment: { id: 'de-1', status: 'completed', completed: true, deDeliveryMode: 'classroom', manualCompletedHours: null, cohortName: 'May class', awaitingCertificate: true, classroomAttendance: { attendedCurriculumDays: [1, 2, 3, 4], isComplete: true } },
    })];
    sessionStorage.setItem('students-filters', JSON.stringify({ status: 'completed' }));
    open();
    expect(await findCard('Cal Cert')).toHaveTextContent('Completed, awaiting certificate');
    expect(inSection('Completed')).toEqual(['Cal Cert']);
  });
});
