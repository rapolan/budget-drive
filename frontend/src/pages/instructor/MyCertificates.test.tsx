import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorMyCertificatesPage } from './MyCertificates';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    certificateStockApi: {
      ...actual.certificateStockApi,
      mine: vi.fn(async () => ({
        holding: [{ serialNumber: 'CS0000004', heldSince: '2026-10-20', daysHeld: 52, heldTooLong: true, pendingApproval: false }],
        recorded: [
          { serialNumber: 'CS0000001', state: 'issued', stateLabel: 'Issued', stateOn: '2026-12-10', studentName: 'Ava Torres', note: null },
          { serialNumber: 'CS0000002', state: 'voided', stateLabel: 'Voided', stateOn: '2026-12-11', studentName: null, note: 'Wrote wrong date' },
        ],
        heldTooLongDays: 45,
      })),
    },
  };
});

afterEach(() => cleanup());

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <InstructorMyCertificatesPage />
    </QueryClientProvider>
  );
}

describe('My certificates (instructor, §74)', () => {
  it('shows held and recorded forms read-only, with a disabled "Scan · coming soon" button', async () => {
    renderPage();
    expect(await screen.findByText('CS0000004')).toBeInTheDocument();
    expect(screen.getByText(/over 45 days/)).toBeInTheDocument();
    expect(screen.getByText(/Ava Torres/)).toBeInTheDocument();
    expect(screen.getByText(/Wrote wrong date/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Scan · coming soon/ })).toBeDisabled();
    // Read-only: no other actions, no DOB or permit fields.
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByText(/date of birth|permit/i)).toBeNull();
  });
});
