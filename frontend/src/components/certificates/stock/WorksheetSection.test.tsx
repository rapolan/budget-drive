import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorksheetSection } from './WorksheetSection';
import { certificateStockApi } from '@/api';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    certificateStockApi: {
      ...actual.certificateStockApi,
      heldBy: vi.fn(),
      studentBtw: vi.fn(),
      recordWorksheet: vi.fn(),
      lookup: vi.fn(),
    },
    instructorsApi: {
      ...actual.instructorsApi,
      getAll: vi.fn(async () => ({ success: true, data: [{ id: 'maria', fullName: 'Maria Lopez', status: 'active' }] })),
    },
    searchApi: {
      people: vi.fn(async () => ({
        success: true,
        data: [
          { type: 'student', id: 'ava', name: 'Ava Torres', email: null, phone: null, archivedAt: null },
          { type: 'student', id: 'old', name: 'Ava Archived', email: null, phone: null, archivedAt: '2026-01-01' },
        ],
      })),
    },
  };
});

const held = [
  { serialNumber: 'CS0000001', expectedVersion: 1, formType: 'DL_400D' as const, heldSince: '2026-12-01', daysHeld: 10, heldTooLong: false, pendingApproval: false },
  { serialNumber: 'CS0000002', expectedVersion: 1, formType: 'DL_400D' as const, heldSince: '2026-12-01', daysHeld: 10, heldTooLong: false, pendingApproval: false },
  { serialNumber: 'CS0000003', expectedVersion: 3, formType: 'DL_400D' as const, heldSince: '2026-12-01', daysHeld: 10, heldTooLong: false, pendingApproval: true },
];

function renderWorksheet(issuesDirectly = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <WorksheetSection issuesDirectly={issuesDirectly} />
    </QueryClientProvider>
  );
}

async function pickMaria() {
  await screen.findByRole('option', { name: 'Maria Lopez' });
  fireEvent.change(screen.getByLabelText('Instructor'), { target: { value: 'maria' } });
  await screen.findByText('CS0000001');
}

beforeEach(() => {
  vi.mocked(certificateStockApi.heldBy).mockResolvedValue(held);
  vi.mocked(certificateStockApi.studentBtw).mockResolvedValue({
    studentId: 'ava',
    studentName: 'Ava Torres',
    archived: false,
    dateOfBirth: '2009-03-14',
    permitNumber: 'I1234567',
    permitIssueDate: null,
    permitExpiration: '2026-04-01',
    enrollments: [
      { enrollmentId: 'enr-1', completed: true, withdrawn: false, completionDate: '2026-11-20', hoursCompleted: 4, hoursTotal: 4, otherSchools: [], hoursRequired: 6, underRequired: true, lessonsCompleted: 2, hasIssuedCertificate: false },
    ],
  });
  vi.mocked(certificateStockApi.recordWorksheet).mockResolvedValue({ success: true, data: { results: [] } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Record from worksheet (§74)', () => {
  it.each([
    [[], 4, true, '4 of 6'],
    [[{ schoolName: 'Golden State Driving School', hours: 2 }], 6, false, '4 hours here, 2 at Golden State Driving School6 of 6'],
    [[{ schoolName: 'Golden State', hours: 1.75 }, { schoolName: 'Bay Drive', hours: 0.25 }], 6, false, '4 hours here, 1.75 at Golden State, 0.25 at Bay Drive6 of 6'],
    [[{ schoolName: 'Golden State', hours: 1 }], 5, true, '4 hours here, 1 at Golden State5 of 6'],
  ])('hours from other schools %j: names each, and the total of the required hours (§123)', async (otherSchools, hoursTotal, underRequired, words) => {
    const now = await vi.mocked(certificateStockApi.studentBtw)('ava');
    vi.mocked(certificateStockApi.studentBtw).mockResolvedValue({ ...now, enrollments: [{ ...now.enrollments[0], otherSchools, hoursTotal, underRequired }] });
    renderWorksheet();
    await pickMaria();
    fireEvent.click(screen.getAllByLabelText('Issued')[0]);
    fireEvent.change(screen.getByLabelText('Student'), { target: { value: 'Ava' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Ava Torres' }));
    expect((await screen.findByText('BTW hours')).nextElementSibling).toHaveTextContent(words);
    expect(screen.queryAllByText(/under the 6 required/)).toHaveLength(underRequired ? 1 : 0);
  });

  it('shows a disabled "Worksheet scan · coming soon" box with no upload', () => {
    const { container } = renderWorksheet();
    expect(screen.getByText('Worksheet scan · coming soon')).toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it("lists the forms the instructor holds; one waiting for approval can't be recorded", async () => {
    renderWorksheet();
    await pickMaria();
    expect(screen.getByText('CS0000002')).toBeInTheDocument();
    expect(screen.getByText(/Waiting for approval - nothing to record yet/)).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'What happened to CS0000003' })).toBeNull();
  });

  it('Issued: details come from the student record (filled = value + Edit, blank = input); under-hours warns; payload has every key', async () => {
    renderWorksheet();
    await pickMaria();
    fireEvent.click(screen.getAllByLabelText('Issued')[0]);
    fireEvent.change(screen.getByLabelText('Student'), { target: { value: 'Ava' } });
    // Archived students are not offered.
    expect(await screen.findByRole('button', { name: 'Ava Torres' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ava Archived' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ava Torres' }));

    const form = screen.getByRole('group', { name: 'Form CS0000001' });
    expect(await within(form).findByText('I1234567')).toBeInTheDocument();
    expect(within(form).getByText('Mar 14, 2009')).toBeInTheDocument();
    expect(within(form).getByText('Apr 1, 2026')).toBeInTheDocument();
    // Filled: the value and an Edit link, not an input.
    expect(within(form).queryByDisplayValue('I1234567')).toBeNull();
    for (const label of ['Edit date of birth', 'Edit permit number', 'Edit permit expiration']) {
      expect(within(form).getByRole('button', { name: label })).toBeInTheDocument();
    }
    // Blank: an input straight away.
    expect(within(form).getByLabelText('Permit issue date')).toHaveValue('');
    expect(within(form).queryByRole('button', { name: 'Edit permit issue date' })).toBeNull();
    expect(screen.getByText(/under the 6 required/)).toBeInTheDocument();
    expect(screen.getByText('4 of 6')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Completion date on the worksheet'), { target: { value: '2026-12-10' } });
    fireEvent.click(screen.getByLabelText(/match the student record/));
    fireEvent.click(screen.getAllByLabelText('Voided')[1]);
    fireEvent.change(screen.getByLabelText('Reason (required)'), { target: { value: 'Wrote wrong date' } });
    fireEvent.click(screen.getByLabelText('Spoiled form returned to the office'));
    fireEvent.click(screen.getByRole('button', { name: 'Record worksheet' }));

    await waitFor(() => expect(certificateStockApi.recordWorksheet).toHaveBeenCalled());
    const [instructorId, entries] = vi.mocked(certificateStockApi.recordWorksheet).mock.calls[0];
    expect(instructorId).toBe('maria');
    // The pending form is not sent; the others carry every key.
    expect(entries).toEqual([
      {
        serialNumber: 'CS0000001', expectedVersion: 1, outcome: 'issued', studentId: 'ava', enrollmentId: null,
        issueDate: '2026-12-10', recordMatchesWorksheet: true, voidReason: null, spoiledReturned: false, confirmNotAssigned: false,
        studentChanges: null,
      },
      {
        serialNumber: 'CS0000002', expectedVersion: 1, outcome: 'voided', studentId: null, enrollmentId: null,
        issueDate: null, recordMatchesWorksheet: false, voidReason: 'Wrote wrong date', spoiledReturned: true, confirmNotAssigned: false,
        studentChanges: null,
      },
    ]);
  });

  /** Issued on CS0000001 for Ava, completion date and tick filled. */
  async function issueToAva() {
    renderWorksheet();
    await pickMaria();
    fireEvent.click(screen.getAllByLabelText('Issued')[0]);
    fireEvent.change(screen.getByLabelText('Student'), { target: { value: 'Ava' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Ava Torres' }));
    const form = screen.getByRole('group', { name: 'Form CS0000001' });
    await within(form).findByText('I1234567');
    fireEvent.change(within(form).getByLabelText('Completion date on the worksheet'), { target: { value: '2026-12-10' } });
    fireEvent.click(within(form).getByLabelText(/match the student record/));
    return form;
  }

  it('fills a blank field and corrects one with Edit: only the changed values are sent, never an empty or unchanged one', async () => {
    const form = await issueToAva();
    // Blank -> typed.
    fireEvent.change(within(form).getByLabelText('Permit issue date'), { target: { value: '2025-04-01' } });
    // Filled -> Edit -> corrected.
    fireEvent.click(within(form).getByRole('button', { name: 'Edit permit number' }));
    const permit = within(form).getByLabelText('Permit number');
    expect(permit).toHaveValue('I1234567');
    fireEvent.change(permit, { target: { value: 'I7654321' } });
    // Edit opened but left as it was: not sent.
    fireEvent.click(within(form).getByRole('button', { name: 'Edit date of birth' }));
    expect(within(form).getByLabelText('Date of birth')).toHaveValue('2009-03-14');
    // Edit opened and emptied: not sent (it would clear the record).
    fireEvent.click(within(form).getByRole('button', { name: 'Edit permit expiration' }));
    fireEvent.change(within(form).getByLabelText('Permit expiration'), { target: { value: '' } });

    fireEvent.click(screen.getByRole('button', { name: 'Record worksheet' }));
    await waitFor(() => expect(certificateStockApi.recordWorksheet).toHaveBeenCalled());
    const [, entries] = vi.mocked(certificateStockApi.recordWorksheet).mock.calls[0];
    expect(entries[0].studentChanges).toEqual({ learnerPermitNumber: 'I7654321', learnerPermitIssueDate: '2025-04-01' });
    // Forms not recorded as Issued never carry student changes.
    expect(entries[1].studentChanges).toBeNull();
  });

  it('a refused save shows the error on the right form and keeps the typed values', async () => {
    vi.mocked(certificateStockApi.recordWorksheet).mockRejectedValueOnce({
      response: {
        data: {
          success: false,
          error: 'CS0000001: The permit issue date must be on or before the permit expiration date',
          meta: { serialNumber: 'CS0000001' },
        },
      },
    });
    const form = await issueToAva();
    fireEvent.change(within(form).getByLabelText('Permit issue date'), { target: { value: '2026-05-01' } });
    fireEvent.click(screen.getAllByLabelText('Voided')[1]);
    fireEvent.change(screen.getByLabelText('Reason (required)'), { target: { value: 'Torn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record worksheet' }));

    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent('The permit issue date must be on or before the permit expiration date. Nothing was saved.');
    expect(within(screen.getByRole('group', { name: 'Form CS0000002' })).queryByRole('alert')).toBeNull();
    // The typed values are still there to fix.
    expect(within(form).getByLabelText('Permit issue date')).toHaveValue('2026-05-01');
    expect(screen.getByLabelText('Reason (required)')).toHaveValue('Torn');
  });

  it('a withdrawn program: the form says why, and the student is read again', async () => {
    const why = 'This program was withdrawn, so no certificate can be issued. Reopen the program first.';
    vi.mocked(certificateStockApi.recordWorksheet).mockRejectedValueOnce({
      response: { data: { success: false, error: `CS0000001: ${why}`, meta: { serialNumber: 'CS0000001' } } },
    });
    const form = await issueToAva();
    fireEvent.click(screen.getByRole('button', { name: 'Record worksheet' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(`${why} Nothing was saved.`);
    await waitFor(() => expect(certificateStockApi.studentBtw).toHaveBeenCalledTimes(2));
  });

  it.each([
    ['only one training, withdrawn', [{ completed: false, withdrawn: true }], 'This program was withdrawn, so no certificate can be issued. Reopen the program first.'],
    ['one withdrawn and one not finished', [{ completed: false, withdrawn: true }, { completed: false, withdrawn: false }], /Mark the training complete first\./],
    ['one not finished', [{ completed: false, withdrawn: false }], /Mark the training complete first\./],
    ['none at all', [], /Mark the training complete first\./],
  ])('the hint under the student, %s', async (_what, trainings, words) => {
    const now = (await certificateStockApi.studentBtw('ava'))!;
    vi.mocked(certificateStockApi.studentBtw).mockResolvedValue({
      ...now, enrollments: trainings.map((t, i) => ({ ...now.enrollments[0], enrollmentId: `enr-${i}`, completionDate: null, ...t })),
    });
    await issueToAva();
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryAllByText(/^This (student has no completed|program was withdrawn)/)).toHaveLength(1);
  });

  it('after a save, the student details and hours are read again', async () => {
    const form = await issueToAva();
    expect(certificateStockApi.studentBtw).toHaveBeenCalledTimes(1);
    fireEvent.change(within(form).getByLabelText('Permit issue date'), { target: { value: '2025-04-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record worksheet' }));
    await waitFor(() => expect(certificateStockApi.studentBtw).toHaveBeenCalledTimes(2));
  });

  it('staff without the issue setting are told issued forms go for approval', async () => {
    renderWorksheet(false);
    await pickMaria();
    expect(screen.getByText(/sent to an owner or admin to approve/)).toBeInTheDocument();
  });

  it('"Enter another serial": a form not assigned to this instructor needs a confirm; a used one is blocked', async () => {
    vi.mocked(certificateStockApi.lookup).mockResolvedValueOnce({
      serialNumber: 'CS0000009', expectedVersion: 0, formType: 'DL_400D', state: 'in_office', stateLabel: 'In office',
      instructorId: null, instructorName: null, pendingApproval: false,
    });
    renderWorksheet();
    await pickMaria();
    fireEvent.change(screen.getByLabelText('Enter another serial'), { target: { value: 'cs0000009' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    expect(await screen.findByText(/is not assigned to this instructor/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /add it/ }));
    expect(await screen.findByText('CS0000009')).toBeInTheDocument();

    vi.mocked(certificateStockApi.lookup).mockResolvedValueOnce({
      serialNumber: 'CS0000010', expectedVersion: 2, formType: 'DL_400D', state: 'issued', stateLabel: 'Issued',
      instructorId: null, instructorName: null, pendingApproval: false,
    });
    fireEvent.change(screen.getByLabelText('Enter another serial'), { target: { value: 'CS0000010' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    expect(await screen.findByText(/already issued. It can't be recorded again/)).toBeInTheDocument();
  });
});
