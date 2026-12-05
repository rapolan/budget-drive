import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CloseOutPanel } from './CloseOutPanel';
import { studentsApi } from '@/api';
import type { StudentCloseOutSummary } from '@/types';
import type { WriteOffEntry } from '@/api/students';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return { ...actual, studentsApi: { ...actual.studentsApi, getWriteOffs: vi.fn() } };
});

const DROP: StudentCloseOutSummary = {
  id: 'co-1',
  reasonCode: 'moved_away',
  note: null,
  closedOnDate: '2026-12-03',
  closedByName: 'Devon Ashby',
  lessonsCancelled: 1,
  amountWrittenOff: 0,
  amountKeptOwed: 150,
  archived: false,
};

const WRITE_OFF: WriteOffEntry = {
  id: 'wo-1',
  enrollmentId: 'enr-1',
  programType: 'driver_training',
  entryType: 'write_off',
  amount: 150,
  reasonCode: 'uncollectable',
  note: null,
  reversesId: null,
  reversedById: null,
  closeOutId: null,
  createdByName: 'Devon Ashby',
  createdAtDateLocal: '2026-12-04',
};

function renderPanel(props: Partial<React.ComponentProps<typeof CloseOutPanel>> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <CloseOutPanel studentId="student-1" closeOut={DROP} hasMoneyHistory archived={false} canManage {...props} />
    </QueryClientProvider>
  );
}

const writeOffsMock = () => studentsApi.getWriteOffs as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  writeOffsMock().mockResolvedValue({ success: true, data: [] });
});
afterEach(cleanup);

// Drop itself starts from the record header / Students menu, and money is
// settled from the Balance box; this panel is the drop record and the
// write-off history (with Reverse) on the Enrollments tab.
describe('CloseOutPanel - drop record and write-off history', () => {
  it('renders nothing for a student never dropped and never written off (no start button here)', () => {
    const { container } = renderPanel({ closeOut: null, hasMoneyHistory: false });
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('button', { name: /drop/i })).not.toBeInTheDocument();
  });

  it('shows who/when/why as "Dropped", and no write-off button (that lives in the Balance box)', async () => {
    renderPanel();
    expect(screen.getByText(/Dropped .*Dec 3 - Moved away/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /write off/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/close/i)).not.toBeInTheDocument();
  });

  it('a completed student (no drop record) with a write-off: the write-off and Reverse show for owner/admin', async () => {
    writeOffsMock().mockResolvedValue({ success: true, data: [WRITE_OFF] });
    renderPanel({ closeOut: null });
    expect(await screen.findByText('Written off $150.00 - Uncollectable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reverse' })).toBeInTheDocument();
  });

  it('never offers Reverse to a role that cannot manage money', async () => {
    writeOffsMock().mockResolvedValue({ success: true, data: [WRITE_OFF] });
    renderPanel({ canManage: false });
    await screen.findByText(/Written off \$150\.00/);
    expect(screen.queryByRole('button', { name: 'Reverse' })).not.toBeInTheDocument();
  });
});
