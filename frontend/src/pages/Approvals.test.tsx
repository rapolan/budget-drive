import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ApprovalsPage } from './Approvals';
import { approvalsApi } from '@/api';
import type { ApprovalRequest } from '@/api/approvals';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    approvalsApi: { ...actual.approvalsApi, list: vi.fn(), approve: vi.fn(), decline: vi.fn() },
  };
});

const authRole = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: authRole.role } }),
}));
const settingsMock = vi.hoisted(() => ({ staffCanIssueCertificates: false }));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ settings: settingsMock }),
}));

function request(overrides: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    id: 'req-1',
    requestType: 'payment_refund',
    subjectType: 'payment',
    subjectId: 'payment-1',
    studentId: 'student-1',
    studentName: 'Dana Driver',
    amount: 40,
    owedToName: null,
    feeKind: null,
    reasonCode: 'duplicate_payment',
    note: null,
    details: { refundMethod: 'cash' },
    snapshot: {},
    snapshotHash: 'a'.repeat(64),
    status: 'pending',
    direct: false,
    requestedBy: 'staff-1',
    requestedByName: 'Sam Staff',
    requestedOn: '2026-12-01',
    decidedBy: null,
    decidedByName: null,
    decidedOn: null,
    decisionReason: null,
    reconfirmed: false,
    ...overrides,
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ApprovalsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  (approvalsApi.list as ReturnType<typeof vi.fn>).mockResolvedValue([request()]);
});
afterEach(() => {
  cleanup();
  authRole.role = 'owner';
  settingsMock.staffCanIssueCertificates = false;
});

describe('Approvals page (§73)', () => {
  it('owner sees what is waiting and approves it', async () => {
    (approvalsApi.approve as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true });
    renderPage();

    expect(await screen.findByText('Refund - $40.00')).toBeInTheDocument();
    expect(approvalsApi.list).toHaveBeenCalledWith('waiting');
    expect(screen.getByText(/asked by sam staff/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(approvalsApi.approve).toHaveBeenCalledWith('req-1', null));
  });

  const ofFee = (over: Partial<ApprovalRequest> = {}) => request({ requestType: 'payment_void', amount: 50, feeKind: 'no_show', details: {}, snapshot: { totalAdjusted: '0.00' }, ...over });
  it.each(['owner', 'staff'])("the void of a fee's payment says what happens to the fee, for the %s", async (role) => {
    authRole.role = role;
    (approvalsApi.list as ReturnType<typeof vi.fn>).mockResolvedValue([ofFee(), ofFee({ id: 'req-2', amount: 30, snapshot: { totalAdjusted: '20.00' } })]);
    renderPage();
    expect(await screen.findByText('The fee becomes unpaid again.')).toBeInTheDocument();
    expect(screen.getByText('The fee becomes unpaid again, for its full amount.')).toBeInTheDocument();
  });

  it('a void for lessons, and one that was decided, say nothing of a fee', async () => {
    (approvalsApi.list as ReturnType<typeof vi.fn>).mockResolvedValue([ofFee({ feeKind: null }), ofFee({ id: 'req-2', status: 'declined' })]);
    renderPage();
    expect(await screen.findAllByText('Void payment - $50.00')).toHaveLength(2);
    expect(screen.queryByText(/becomes unpaid/)).not.toBeInTheDocument();
  });

  it('decline needs a reason', async () => {
    (approvalsApi.decline as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
    const confirm = screen.getByRole('button', { name: 'Decline request' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/why are you declining/i), { target: { value: 'Not a duplicate' } });
    fireEvent.click(confirm);

    await waitFor(() => expect(approvalsApi.decline).toHaveBeenCalledWith('req-1', 'Not a duplicate'));
  });

  it('record changed since the request: shows both versions and approves only after re-confirming the current one', async () => {
    (approvalsApi.approve as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce({
        response: {
          data: {
            error: 'This record changed',
            code: 'RECORD_CHANGED',
            meta: { requested: { remaining: '100.00' }, current: { remaining: '60.00' }, currentHash: 'b'.repeat(64) },
          },
        },
      })
      .mockResolvedValueOnce({ success: true });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/changed after the request was made/i)).toBeInTheDocument();
    expect(screen.getByText('100.00')).toBeInTheDocument();
    expect(screen.getByText('60.00')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve as it is now' }));
    await waitFor(() => expect(approvalsApi.approve).toHaveBeenLastCalledWith('req-1', 'b'.repeat(64)));
  });

  it('staff see only their own requests, with status and the decline reason, and no Approve', async () => {
    authRole.role = 'staff';
    (approvalsApi.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      request({ status: 'declined', decidedByName: 'Olive Owner', decidedOn: '2026-12-02', decisionReason: 'Not a duplicate' }),
    ]);
    renderPage();

    expect(await screen.findByText('Declined')).toBeInTheDocument();
    expect(approvalsApi.list).toHaveBeenCalledWith('mine');
    expect(screen.getByText(/not a duplicate/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /waiting for approval/i })).not.toBeInTheDocument();
  });

  it('staff with "Staff can issue certificates" on get a tab of certificates to approve', async () => {
    authRole.role = 'staff';
    settingsMock.staffCanIssueCertificates = true;
    renderPage();

    fireEvent.click(await screen.findByRole('tab', { name: 'Certificates to approve' }));
    await waitFor(() => expect(approvalsApi.list).toHaveBeenCalledWith('waiting'));
  });
});
