import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CloseOutPanel } from './CloseOutPanel';
import { studentsApi } from '@/api';
import type { StudentCloseOutSummary } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return { ...actual, studentsApi: { ...actual.studentsApi, getWriteOffs: vi.fn() } };
});

const CLOSE_OUT: StudentCloseOutSummary = {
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

function renderPanel(props: Partial<React.ComponentProps<typeof CloseOutPanel>> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <CloseOutPanel studentId="student-1" closeOut={CLOSE_OUT} outstanding={150} archived={false} canManage {...props} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  (studentsApi.getWriteOffs as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, data: [] });
});
afterEach(cleanup);

// Close out itself starts from the record header / Students menu; this panel
// is the close-out's history on the Enrollments tab.
describe('CloseOutPanel - close-out history, write-off and reversal', () => {
  it('renders nothing for a student who was never closed out (no start button here)', () => {
    const { container } = renderPanel({ closeOut: null });
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole('button', { name: /close out/i })).not.toBeInTheDocument();
  });

  it('shows who/when/why and offers the write-off to an owner/admin', () => {
    renderPanel();
    expect(screen.getByText(/Closed out .*Dec 3 - Moved away/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Write off $150.00' })).toBeInTheDocument();
  });

  it('never offers the write-off to a role that cannot write off', () => {
    renderPanel({ canManage: false });
    expect(screen.getByText(/Still owes \$150\.00/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /write off/i })).not.toBeInTheDocument();
  });
});
