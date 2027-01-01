// "Edit programs" on a student's page: the Programs window (docs/ARCHITECTURE.md §135), over a fake server.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { add, btw, enrollment, hours, installSchool, minor, openAt, removeSchool, row, school, sent, setWidth, writes, type Row } from '@/test/studentsPage';
import { StudentPage } from './Student';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const ID = 's-mia-minor';
const READ = `GET /students/${ID}/enrollments`;
const CERTIFICATES = 'GET /certificates/by-enrollments';
const progress = { track: 'hours', hoursCompleted: 2, hoursRequired: 6, percentComplete: 33, displayLabel: '2 / 6 hrs', needsDateOfBirth: false };
const training = (over: object = {}) => enrollment({ enrollmentDate: '2026-12-16', progress, ...over });
const education = (over: object = {}) => enrollment({ id: 'de-1', programType: 'driver_education', deDeliveryMode: 'online', manualCompletedHours: '5.50', ...over });

const press = async (name: string | RegExp, inside: HTMLElement = window_()) => {
  await act(async () => void fireEvent.click(within(inside).getByRole('button', { name })));
};
const window_ = () => screen.getByRole('dialog', { name: 'Programs of Mia Minor' });
const card = (name: string | RegExp) => within(window_()).getByRole('group', { name });
const buttons = (of: HTMLElement) => within(of).getAllByRole('button').map((b) => b.textContent);
const typed = (label: string | RegExp, value: string) => fireEvent.change(within(window_()).getByLabelText(label), { target: { value } });

const open = async (programs: object[], over: object = {}) => {
  school.answers[READ] = programs;
  const mia: Row = row('Mia Minor', { ...minor, ...btw(1, 3), ...over });
  school.rows = [mia];
  openAt({ '/students/:id': StudentPage }, `/students/${ID}`);
  await screen.findByRole('heading', { level: 1, name: 'Mia Minor' });
  const edit = await screen.findByRole('button', { name: 'Edit programs' });
  edit.focus();
  await act(async () => void fireEvent.click(edit));
  await within(window_()).findAllByRole('button', { name: /^(Add|Mark|Withdraw|Reopen|Transcript)/ });
  return edit;
};

beforeEach(() => {
  installSchool();
  school.answers[CERTIFICATES] = {};
  school.answers['POST /certificates/by-enrollments'] = {};
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe('what is in it', () => {
  it('a card for each program: its name, a word, the hours in words with a bar, and since when', async () => {
    await open([training()]);
    expect(within(window_()).getByRole('heading', { name: 'Programs' })).toBeInTheDocument();
    expect(window_()).toHaveTextContent('Mia Minor');
    expect(card('Behind the wheel')).toHaveTextContent('Behind the wheelActive2 of 6 hours done, since Dec 16');
    expect(card('Behind the wheel').querySelector('[style*="width: 33%"]')).not.toBeNull();
    expect(buttons(card('Behind the wheel'))).toEqual(['Mark completed', 'Transcript', 'Withdraw']);
    expect(buttons(card('Driver education, not enrolled'))).toEqual(['Add']);
    expect(screen.queryByText(/Full record of/)).toBeNull();
  });

  it.each<[string, object, string[], string]>([
    ['completed', training({ status: 'completed', completed: true, completionReason: 'Passed', wasMinorAtCompletion: true }), ['Reopen', 'Record certificate'], '. Started Dec 16Passed'],
    ['withdrawn', training({ status: 'withdrawn', withdrawnReason: 'Moved away' }), ['Transcript', 'Reopen'], 'Withdrawn: Moved away'],
    ['suspended', training({ status: 'suspended' }), ['Transcript'], 'Suspended'],
  ])('%s: what can be done is what could be done', async (_what, program, can, says) => {
    await open([program]);
    expect(buttons(card('Behind the wheel'))).toEqual(can);
    expect(card('Behind the wheel')).toHaveTextContent(says);
    expect(card('Behind the wheel, not enrolled')).toHaveTextContent('Not enrolled now');
  });

  it.each<[string, object, string, boolean]>([
    ['online', education(), '5.5 hours entered by hand', true],
    ['in class, two days', education({ deDeliveryMode: 'classroom', classroomAttendance: { attendedCurriculumDays: [1, 2], isComplete: false } }), '2 of 4 class days attended', false],
    ['in class, every day', education({ deDeliveryMode: 'classroom', classroomAttendance: { attendedCurriculumDays: [1, 2, 3, 4], isComplete: true } }), '4 of 4 class days attended', true],
  ])('driver education %s', async (_what, program, says, completes) => {
    await open([program]);
    expect(card('Driver education')).toHaveTextContent(says);
    expect(buttons(card('Driver education')).includes('Mark completed')).toBe(completes);
    expect(buttons(card('Driver education'))).not.toContain('Transcript');
  });

  it.each([['admin', true], ['staff', false]] as const)('%s: reopening and certificates: %s', async (role, may) => {
    school.role = role;
    await open([training({ status: 'completed', completed: true })]);
    expect(within(window_()).queryAllByRole('button', { name: /Reopen|Record certificate/ })).toHaveLength(may ? 2 : 0);
  });

  it('a viewer has no Edit programs', async () => {
    school.role = 'viewer';
    school.answers[READ] = [training()];
    school.rows = [row('Mia Minor', { ...minor, ...btw(1, 3) })];
    openAt({ '/students/:id': StudentPage }, `/students/${ID}`);
    await screen.findByText(/Since Dec 16/);
    expect(screen.queryByRole('button', { name: 'Edit programs' })).toBeNull();
  });

  it("the server doesn't answer: it says so, and never that there is no program", async () => {
    school.fail[READ] = 500;
    school.rows = [row('Mia Minor', { ...minor, ...btw(1, 3) })];
    openAt({ '/students/:id': StudentPage }, `/students/${ID}`);
    await screen.findByRole('heading', { level: 1, name: 'Mia Minor' });
    await act(async () => void fireEvent.click(await screen.findByRole('button', { name: 'Edit programs' })));
    expect(await within(window_()).findByRole('alert')).toHaveTextContent(/programs/i);
    expect(window_()).not.toHaveTextContent('Not enrolled');
    delete school.fail[READ];
    school.answers[READ] = [training()];
    await press(/try again/i);
    expect(await within(window_()).findByText(/2 of 6 hours done/)).toBeInTheDocument();
  });
});

describe('the steps', () => {
  it.each(['admin', 'staff'] as const)('%s, Mark completed: too few hours is said first and on the button, and one press sends nothing yet', async (role) => {
    school.role = role;
    school.after['POST /enrollments/btw-1/complete'] = () => ({});
    await open([training()], hours(2, 6, 2));
    await press('Mark completed');
    expect(writes()).toEqual([]);
    expect(screen.getByTestId('short-hours')).toHaveTextContent('Mia has 2 of 6 driving hours.');
    expect(screen.getByTestId('short-hours')).toHaveTextContent("A minor can't get the DMV certificate before 6 hours.");
    await act(async () => {
      const yes = within(window_()).getByRole('button', { name: 'Complete with 2 of 6 hours' });
      yes.click();
      yes.click();
    });
    expect(writes()).toEqual(['POST /enrollments/btw-1/complete']);
    await waitFor(() => expect(screen.queryByTestId('short-hours')).toBeNull());
  });

  it.each(['admin', 'staff'] as const)('%s, Withdraw: the warning and a reason; typed, closing asks first', async (role) => {
    school.role = role;
    school.after['POST /enrollments/btw-1/withdraw'] = () => ({});
    await open([training()]);
    await press('Withdraw');
    expect(window_()).toHaveTextContent("Withdrawing marks this program as left before completing. An owner or admin can reopen it later, but cancelled lessons don't come back by themselves.");
    expect(within(window_()).getByRole('button', { name: 'Confirm withdraw' })).toBeDisabled();
    typed('Reason for withdrawal (required)', 'Moved away');
    await press('Close', window_().querySelector<HTMLElement>('[data-buttons]')!);
    const ask = screen.getByRole('dialog', { name: 'Leave without saving?' });
    await press('Keep editing', ask);
    expect(within(window_()).getByLabelText('Reason for withdrawal (required)')).toHaveValue('Moved away');
    await press('Confirm withdraw');
    expect(sent('POST /enrollments/btw-1/withdraw')).toEqual([{ reason: 'Moved away' }]);
    expect(school.refused).toEqual([]);
  });

  it('Reopen: after it, the word about a certificate that is still there', async () => {
    school.after['POST /enrollments/btw-1/reopen'] = () => {
      school.answers[READ] = [training()];
      return { ...training(), certificateExists: true };
    };
    await open([training({ status: 'completed', completed: true })]);
    await press('Reopen');
    expect(window_()).toHaveTextContent('reopening will NOT void or unlink it');
    typed('Reason for reopening (required)', 'By mistake');
    await press('Confirm reopen');
    expect(sent('POST /enrollments/btw-1/reopen')).toEqual([{ reason: 'By mistake' }]);
    expect(await within(window_()).findByText(/Reopening did NOT void, unlink/)).toBeInTheDocument();
    await press('Close this message');
    expect(within(window_()).queryByText(/Reopening did NOT void, unlink/)).toBeNull();
  });

  it('Record certificate: the day it was completed is filled in', async () => {
    school.after['POST /certificates'] = () => ({});
    await open([training({ status: 'completed', completed: true, completionDate: '2026-12-21' })]);
    await press('Record certificate');
    expect(within(window_()).getByLabelText('Issue date')).toHaveValue('2026-12-21');
    typed('Serial number', 'CS0000009');
    await press('Record certificate', within(card('Behind the wheel')).getByRole('group', { name: 'Record certificate' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
  });

  it.each(['Mark completed', 'Transcript'])('%s without a birth date: to where it is filled in', async (what) => {
    school.failWith = { error: "Add this student's date of birth to continue", code: 'DOB_REQUIRED' };
    school.fail['POST /enrollments/btw-1/complete'] = 400;
    school.fail['GET /enrollments/btw-1/withdrawal-transcript'] = 400;
    await open([training()], { dateOfBirth: null });
    await press(what);
    if (what === 'Mark completed') await press(/^Complete with|^Confirm complete/);
    expect(await within(window_()).findByText("Add this student's date of birth to continue.")).toBeInTheDocument();
    await press('Add the date of birth');
    expect(await screen.findByRole('dialog', { name: 'Edit permit and DMV' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Programs of Mia Minor' })).toBeNull();
  });
});

describe('adding a program', () => {
  it('driver education online: its fee and hours; refused, it says why and keeps them', async () => {
    const CREATE = `POST /students/${ID}/enrollments`;
    await open([training()]);
    await press('Add driver education');
    expect(within(window_()).getByRole('button', { name: 'Add program' })).toBeDisabled();
    await press('online');
    typed('Course fee', '120');
    typed(/^Hours completed/, '4');
    school.fail[CREATE] = 409;
    await press('Add program');
    expect(await within(window_()).findByRole('alert')).toHaveTextContent('Refused 409');
    expect(within(window_()).getByLabelText('Course fee')).toHaveValue(120);
    delete school.fail[CREATE];
    school.after[CREATE] = () => ({ id: 'de-9' });
    await press('Add program');
    expect(sent(CREATE).slice(-1)).toEqual([{ programType: 'driver_education', deDeliveryMode: 'online', manualCompletedHours: 4, totalCost: 120 }]);
  });

  it('no program yet: Add beside "No program yet" opens the same window', async () => {
    school.answers[READ] = [];
    school.rows = [row('Mia Minor', { ...minor, ...add('no_program'), progress: undefined, activeEnrollment: null })];
    openAt({ '/students/:id': StudentPage }, `/students/${ID}`);
    await screen.findByRole('heading', { level: 1, name: 'Mia Minor' });
    await act(async () => void fireEvent.click(await screen.findByRole('button', { name: 'Add a program' })));
    expect(await within(window_()).findByText('Requires driver education to be completed')).toBeInTheDocument();
    await press('Add behind the wheel');
    expect(within(window_()).getByRole('button', { name: 'Add program' })).toBeDisabled();
    await act(async () => void fireEvent.click(within(window_()).getByLabelText('Record driver education completed elsewhere')));
    expect(within(window_()).getByRole('button', { name: 'Add program' })).toBeEnabled();
  });
});

it('closed: the focus is back on Edit, and the page reads the student again', async () => {
  setWidth(true);
  const edit = await open([training()]);
  const before = sent(`GET /students/${ID}/overview`).length;
  await press('Close', window_().querySelector<HTMLElement>('[data-buttons]')!);
  await waitFor(() => expect(edit).toHaveFocus());
  await waitFor(() => expect(sent(`GET /students/${ID}/overview`).length).toBeGreaterThan(before));
});

it('a written-off amount can still be reversed here, by an owner', async () => {
  school.answers[`GET /students/${ID}/write-offs`] = [{ id: 'w-1', entryType: 'write_off', amount: '40.00', reasonCode: 'goodwill', createdAtDateLocal: '2026-12-20', createdByName: 'Olive Owner', note: null, reversedById: null }];
  await open([training()], { balance: { owed: 0, credit: 0, unknown: false, hasMoneyHistory: true } });
  expect(await within(window_()).findByText(/Written off \$40\.00/)).toBeInTheDocument();
  await press('Reverse');
  expect(within(window_()).getByLabelText(/Why reverse it/)).toBeInTheDocument();
});
