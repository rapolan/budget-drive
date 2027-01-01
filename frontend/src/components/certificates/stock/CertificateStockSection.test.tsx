import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CertificateStockSection } from './CertificateStockSection';
import { stockPermissionsFor } from './stockPermissions';
import { certificateStockApi, instructorsApi } from '@/api';
import type { StockSummary, BatchSerial } from '@/api/certificateStock';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    certificateStockApi: {
      ...actual.certificateStockApi,
      summary: vi.fn(),
      batchSerials: vi.fn(),
      previewBatch: vi.fn(),
      receiveBatch: vi.fn(),
      next: vi.fn(async () => []),
      handOut: vi.fn(),
      returnToOffice: vi.fn(),
      markLostStolen: vi.fn(),
    },
    instructorsApi: { ...actual.instructorsApi, getAll: vi.fn(async () => ({ success: true, data: [] })) },
  };
});

const tenantMock = vi.hoisted(() => ({ tenantNow: { today: '2026-12-11' }, settings: { enableCertificates: true } }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => tenantMock }));

const summary: StockSummary = {
  batches: [
    {
      id: 'batch-1',
      formType: 'DL_400D',
      firstSerial: 'CS0000001',
      lastSerial: 'CS0000010',
      quantity: 10,
      receivedOn: '2026-11-03',
      receivedByName: 'Rob Owner',
      createdAt: '2026-11-03T18:00:00.000Z',
      counts: { inOffice: 5, withInstructor: 2, issued: 1, issuedBeforeBdp: 1, voided: 1, lostStolen: 0 },
      addsUp: true,
    },
  ],
  withInstructors: [
    {
      instructorId: 'maria',
      instructorName: 'Maria Lopez',
      count: 2,
      heldTooLongCount: 1,
      serials: [
        { serialNumber: 'CS0000001', expectedVersion: 1, formType: 'DL_400D', heldSince: '2026-10-25', daysHeld: 45, heldTooLong: false, pendingApproval: false },
        { serialNumber: 'CS0000002', expectedVersion: 1, formType: 'DL_400D', heldSince: '2026-10-24', daysHeld: 46, heldTooLong: true, pendingApproval: false },
      ],
    },
  ],
  heldTooLongDays: 45,
  totals: { received: 10, inOffice: 5, withInstructor: 2, issued: 1, issuedBeforeBdp: 1, voided: 1, lostStolen: 0 },
};

const serialRow = (overrides: Partial<BatchSerial>): BatchSerial => ({
  serialNumber: 'CS0000003',
  expectedVersion: 0,
  formType: 'DL_400D',
  state: 'in_office',
  stateLabel: 'In office',
  instructorName: null,
  heldSince: null,
  daysHeld: null,
  heldTooLong: false,
  stateOn: null,
  note: null,
  spoiledReturned: null,
  pendingApproval: false,
  ...overrides,
});

function renderSection(role: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <CertificateStockSection permissions={stockPermissionsFor(role)} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(certificateStockApi.summary).mockResolvedValue(summary);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Stock section (§74)', () => {
  it('shows each batch reconciled - received = every state - and that it adds up', async () => {
    renderSection('staff');
    expect(await screen.findByText(/10 received/)).toBeInTheDocument();
    expect(screen.getByText(/5 in office/)).toBeInTheDocument();
    expect(screen.getByText(/1 issued before this app/)).toBeInTheDocument();
    expect(screen.getByText('Adds up')).toBeInTheDocument();
  });

  it('flags only forms held MORE than 45 days (46 yes, 45 no)', async () => {
    renderSection('viewer');
    expect(await screen.findByText(/1 form has been with an instructor for more than 45 days/)).toBeInTheDocument();
    expect(screen.getByText('1 over 45 days')).toBeInTheDocument();
    // (CS0000001 also starts the batch's range, so pick the held-form chip.)
    const heldChip = (serial: string) =>
      screen.getAllByText(serial).map((el) => el.closest('li')).find(Boolean) as HTMLElement;
    const day46 = heldChip('CS0000002');
    const day45 = heldChip('CS0000001');
    expect(day46.className).toMatch(/warning/);
    expect(day45.className).not.toMatch(/warning/);
  });

  it.each([
    ['owner', { receive: true, handOut: true, dl803: true }],
    ['admin', { receive: true, handOut: true, dl803: true }],
    ['staff', { receive: false, handOut: true, dl803: true }],
    ['viewer', { receive: false, handOut: false, dl803: false }],
  ] as const)('%s sees only the actions the server allows', async (role, can) => {
    renderSection(role);
    await screen.findByText(/10 received/);
    expect(!!screen.queryByRole('button', { name: /Receive forms/ }), 'receive').toBe(can.receive);
    expect(!!screen.queryByRole('button', { name: /Hand out/ }), 'hand out').toBe(can.handOut);
    expect(!!screen.queryByRole('button', { name: /Return to office/ }), 'return').toBe(can.handOut);
    expect(!!screen.queryByRole('button', { name: /DL 803/ }), 'dl803').toBe(can.dl803);
  });

  it('only the owner can select forms to mark lost or stolen; a viewer sees no student column', async () => {
    vi.mocked(certificateStockApi.batchSerials).mockResolvedValue([serialRow({})]);
    for (const role of ['owner', 'admin', 'viewer']) {
      cleanup();
      renderSection(role);
      fireEvent.click(await screen.findByRole('button', { name: 'Serials' }));
      await screen.findByText('CS0000003');
      expect(!!screen.queryByRole('checkbox', { name: 'Select CS0000003' }), role).toBe(role === 'owner');
      // The viewer's rows carry no studentName key at all.
      expect(screen.queryByRole('columnheader', { name: 'Student' }), role).toBeNull();
    }
  });

  it('the office sees the student column when the server sends names', async () => {
    vi.mocked(certificateStockApi.batchSerials).mockResolvedValue([serialRow({ state: 'issued', stateLabel: 'Issued', studentName: 'Ava Torres' })]);
    renderSection('staff');
    fireEvent.click(await screen.findByRole('button', { name: 'Serials' }));
    expect(await screen.findByText('Ava Torres')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Student' })).toBeInTheDocument();
  });

  it('Receive shows the count first, then saves the exact payload (issuedBeforeBdp null when unticked)', async () => {
    vi.mocked(certificateStockApi.previewBatch).mockResolvedValue({ formType: 'DL_400D', firstSerial: 'CS0000011', lastSerial: 'CS0000060', quantity: 50, issuedBeforeBdpQuantity: 0 });
    vi.mocked(certificateStockApi.receiveBatch).mockResolvedValue({ success: true });
    renderSection('owner');
    fireEvent.click(await screen.findByRole('button', { name: /Receive forms/ }));
    fireEvent.change(screen.getByLabelText('First serial'), { target: { value: 'CS0000011' } });
    fireEvent.change(screen.getByLabelText('Last serial'), { target: { value: 'CS0000060' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check count' }));
    expect(await screen.findByText('50 forms')).toBeInTheDocument();
    expect(certificateStockApi.receiveBatch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add 50 forms' }));
    await waitFor(() =>
      expect(certificateStockApi.receiveBatch).toHaveBeenCalledWith({
        formType: 'DL_400D',
        firstSerial: 'CS0000011',
        lastSerial: 'CS0000060',
        receivedOn: '2026-12-11',
        issuedBeforeBdp: null,
      })
    );
  });
});

// fix/number-input-display (docs/TESTING.md section 2.120): the hand-out
// "How many" box shows exactly what was typed, and that count is what the
// next-forms lookup uses (still kept between 1 and 100).
describe('Hand out dialog - "How many" box shows what is typed, uses exactly that', () => {
  async function openHandOut() {
    renderSection('staff');
    await screen.findByText(/10 received/);
    fireEvent.click(screen.getByRole('button', { name: /^Hand out/ }));
    return (await screen.findByLabelText('How many')) as HTMLInputElement;
  }
  // No Array.prototype.at: tsconfig's lib is ES2020 (at() is ES2022; @types/node 20 used to add it).
  const lastCount = () => {
    const calls = vi.mocked(certificateStockApi.next).mock.calls;
    return calls[calls.length - 1]?.[1];
  };

  it('clear, type "99": the box shows 99 and the next 99 forms are looked up', async () => {
    const user = userEvent.setup();
    const box = await openHandOut();
    expect(box.value).toBe('5');

    await user.clear(box);
    expect(box.value).toBe('');
    await user.type(box, '99');
    expect(box.value).toBe('99');
    await waitFor(() => expect(lastCount()).toBe(99));
  });

  it('a box left empty shows 1 once you leave it and looks up 1 (as before)', async () => {
    const user = userEvent.setup();
    const box = await openHandOut();

    await user.clear(box);
    await user.tab();
    expect(box.value).toBe('1');
    await waitFor(() => expect(lastCount()).toBe(1));
  });

  it('more than 100 is still capped: the lookup uses 100 and the box shows 100 once you leave it', async () => {
    const user = userEvent.setup();
    const box = await openHandOut();

    await user.clear(box);
    await user.type(box, '150');
    await user.tab();
    expect(box.value).toBe('100');
    await waitFor(() => expect(lastCount()).toBe(100));
  });
});

// These are DMV records: what is saved is what was saved before the windows became glass
// (docs/ARCHITECTURE.md §133), and a double press saves it once.
describe('the windows of the stock', () => {
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  const twice = (name: string | RegExp) => {
    const button = screen.getByRole('button', { name });
    fireEvent.click(button);
    fireEvent.click(button);
  };
  const glass = (name: string) => {
    const it = screen.getByRole('dialog', { name });
    expect(it).toHaveClass('window-glass');
    return it;
  };
  const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  const receive = async () => {
    vi.mocked(certificateStockApi.previewBatch).mockResolvedValue({ formType: 'DL_400D', firstSerial: 'CS0000011', lastSerial: 'CS0000060', quantity: 50, issuedBeforeBdpQuantity: 3 });
    vi.mocked(certificateStockApi.receiveBatch).mockResolvedValue({ success: true });
    renderSection('owner');
    fireEvent.click(await screen.findByRole('button', { name: /Receive forms/ }));
    type('First serial', 'CS0000011');
    type('Last serial', 'CS0000060');
    fireEvent.click(screen.getByRole('checkbox', { name: /already issued on paper/ }));
    type('Issued on paper: first', 'CS0000011');
    type('Issued on paper: last', 'CS0000013');
  };
  const batch = { formType: 'DL_400D', firstSerial: 'CS0000011', lastSerial: 'CS0000060', receivedOn: '2026-12-11', issuedBeforeBdp: { firstSerial: 'CS0000011', lastSerial: 'CS0000013' } };

  it('Receive: counts first, warns, and saves the serials and the count once', async () => {
    await receive();
    const it = glass('Receive certificate forms');
    for (const field of ['First serial', 'Last serial', 'Issued on paper: first', 'Issued on paper: last']) expect(screen.getByLabelText(field)).toHaveClass('font-mono');
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    press('Check count');
    await screen.findByRole('button', { name: 'Add 50 forms' });
    expect(it).toHaveTextContent('50 forms (CS0000011 to CS0000060), 3 of them already issued on paper.');
    expect(it).toHaveTextContent("A batch can't be changed or deleted once saved. Check the serials, then save.");
    expect(certificateStockApi.receiveBatch).not.toHaveBeenCalled();
    twice('Add 50 forms');
    await gone();
    expect(vi.mocked(certificateStockApi.receiveBatch).mock.calls).toEqual([[batch]]);
  });

  it('Receive: another serial after the count has to be counted again', async () => {
    await receive();
    press('Check count');
    await screen.findByRole('button', { name: 'Add 50 forms' });
    type('Last serial', 'CS0000061');
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Check count' })).toBeEnabled();
  });

  it('Receive: Escape and the X ask before typed serials are lost', async () => {
    await receive();
    for (const leave of [() => fireEvent.keyDown(glass('Receive certificate forms'), { key: 'Escape' }), () => press('Close')]) {
      leave();
      fireEvent.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Keep editing' }));
      expect(screen.getByLabelText('First serial')).toHaveValue('CS0000011');
    }
    expect(certificateStockApi.receiveBatch).not.toHaveBeenCalled();
  });

  it('Hand out: the forms that were shown go to who was chosen, once', async () => {
    const forms = [{ serialNumber: 'CS0000003', expectedVersion: 4 }, { serialNumber: 'CS0000004', expectedVersion: 0 }];
    vi.mocked(certificateStockApi.next).mockResolvedValue(forms as never);
    vi.mocked(certificateStockApi.handOut).mockResolvedValue({ success: true } as never);
    vi.mocked(instructorsApi.getAll).mockResolvedValue({ success: true, data: [{ id: 'maria', fullName: 'Maria Lopez', status: 'active' }] } as never);
    renderSection('staff');
    fireEvent.click(await screen.findByRole('button', { name: /^Hand out/ }));
    const it = glass('Hand out DL 400D forms');
    expect(await within(it).findByText('CS0000003, CS0000004')).toHaveClass('font-mono');
    await screen.findByRole('option', { name: 'Maria Lopez' });
    type('Instructor', 'maria');
    twice('Hand out 2');
    await gone();
    expect(vi.mocked(certificateStockApi.handOut).mock.calls).toEqual([['maria', forms]]);
  });

  it('Return: only the forms that were ticked, once', async () => {
    vi.mocked(certificateStockApi.returnToOffice).mockResolvedValue({ success: true } as never);
    renderSection('staff');
    fireEvent.click(await screen.findByRole('button', { name: /Return to office/ }));
    glass('Return forms from Maria Lopez');
    fireEvent.click(screen.getByRole('checkbox', { name: 'CS0000002' }));
    twice('Return 1 to office');
    await gone();
    expect(vi.mocked(certificateStockApi.returnToOffice).mock.calls).toEqual([[[summary.withInstructors[0].serials[1]]]]);
  });

  it('Lost or stolen: needs what happened and the tick, saves once, and says to report it', async () => {
    vi.mocked(certificateStockApi.batchSerials).mockResolvedValue([serialRow({})]);
    vi.mocked(certificateStockApi.markLostStolen).mockResolvedValue({ message: '1 form marked lost or stolen.' } as never);
    renderSection('owner');
    fireEvent.click(await screen.findByRole('button', { name: 'Serials' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select CS0000003' }));
    press(/^Mark/);
    const it = glass('Mark 1 form lost or stolen');
    const save = within(it).getByRole('button', { name: 'Mark lost or stolen' });
    expect(save).toBeDisabled();
    type('What happened (required)', ' Stolen from the car ');
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /this is final and must be reported to the DMV/ }));
    fireEvent.click(save);
    fireEvent.click(save);
    expect(await screen.findByRole('dialog', { name: 'Marked lost or stolen' })).toHaveTextContent('Report the serial numbers to the DMV on the DL 803');
    const [[sent, on, note], ...more] = vi.mocked(certificateStockApi.markLostStolen).mock.calls;
    expect([sent.map((s) => s.serialNumber), on, note, more]).toEqual([['CS0000003'], '2026-12-11', 'Stolen from the car', []]);
  });
});

// Nothing about the window here: these pass on the code before §133 too.
describe('what is saved in the stock is what was saved before', () => {
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const last = (name: string | RegExp) => screen.getAllByRole('button', { name }).slice(-1)[0];

  it('Receive: the serials, the count and the forms issued on paper', async () => {
    vi.mocked(certificateStockApi.previewBatch).mockResolvedValue({ formType: 'DL_400D', firstSerial: 'CS0000011', lastSerial: 'CS0000060', quantity: 50, issuedBeforeBdpQuantity: 3 });
    vi.mocked(certificateStockApi.receiveBatch).mockResolvedValue({ success: true });
    renderSection('owner');
    fireEvent.click(await screen.findByRole('button', { name: /Receive forms/ }));
    type('First serial', 'CS0000011');
    type('Last serial', 'CS0000060');
    fireEvent.click(screen.getByRole('checkbox', { name: /already issued on paper/ }));
    type('Issued on paper: first', 'CS0000011');
    type('Issued on paper: last', 'CS0000013');
    fireEvent.click(last('Check count'));
    fireEvent.click(await screen.findByRole('button', { name: 'Add 50 forms' }));
    const batch = { formType: 'DL_400D', firstSerial: 'CS0000011', lastSerial: 'CS0000060', receivedOn: '2026-12-11', issuedBeforeBdp: { firstSerial: 'CS0000011', lastSerial: 'CS0000013' } };
    await waitFor(() => expect(vi.mocked(certificateStockApi.receiveBatch).mock.calls).toEqual([[batch]]));
    expect(vi.mocked(certificateStockApi.previewBatch).mock.calls).toEqual([[batch]]);
  });

  it('Hand out and return: exactly those forms', async () => {
    const forms = [{ serialNumber: 'CS0000003', expectedVersion: 4 }, { serialNumber: 'CS0000004', expectedVersion: 0 }];
    vi.mocked(certificateStockApi.next).mockResolvedValue(forms as never);
    vi.mocked(certificateStockApi.handOut).mockResolvedValue({ success: true } as never);
    vi.mocked(certificateStockApi.returnToOffice).mockResolvedValue({ success: true } as never);
    vi.mocked(instructorsApi.getAll).mockResolvedValue({ success: true, data: [{ id: 'maria', fullName: 'Maria Lopez', status: 'active' }] } as never);
    renderSection('staff');
    fireEvent.click(await screen.findByRole('button', { name: /^Hand out/ }));
    await screen.findByRole('option', { name: 'Maria Lopez' });
    type('Instructor', 'maria');
    fireEvent.click(await screen.findByRole('button', { name: 'Hand out 2' }));
    await waitFor(() => expect(vi.mocked(certificateStockApi.handOut).mock.calls).toEqual([['maria', forms]]));
    await waitFor(() => expect(screen.queryByLabelText('Instructor')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /Return to office/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'CS0000002' }));
    fireEvent.click(last('Return 1 to office'));
    await waitFor(() => expect(vi.mocked(certificateStockApi.returnToOffice).mock.calls).toEqual([[[summary.withInstructors[0].serials[1]]]]));
  });

  it('Lost or stolen: the serial, the day and what happened', async () => {
    vi.mocked(certificateStockApi.batchSerials).mockResolvedValue([serialRow({})]);
    vi.mocked(certificateStockApi.markLostStolen).mockResolvedValue({ message: '1 form marked lost or stolen.' } as never);
    renderSection('owner');
    fireEvent.click(await screen.findByRole('button', { name: 'Serials' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select CS0000003' }));
    fireEvent.click(screen.getByRole('button', { name: /^Mark/ }));
    type('What happened (required)', ' Stolen from the car ');
    fireEvent.click(screen.getByRole('checkbox', { name: /this is final and must be reported to the DMV/ }));
    fireEvent.click(last('Mark lost or stolen'));
    await waitFor(() => expect(certificateStockApi.markLostStolen).toHaveBeenCalledTimes(1));
    const [sent, on, note] = vi.mocked(certificateStockApi.markLostStolen).mock.calls[0];
    expect([sent.map((s) => s.serialNumber), on, note]).toEqual([['CS0000003'], '2026-12-11', 'Stolen from the car']);
  });
});
