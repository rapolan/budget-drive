import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CloseOutPanel } from './CloseOutPanel';
import { studentsApi } from '@/api';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return { ...actual, studentsApi: { ...actual.studentsApi, getWriteOffs: vi.fn() } };
});

function renderPanel(props: Partial<React.ComponentProps<typeof CloseOutPanel>> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <CloseOutPanel
        studentId="student-1"
        closeOut={null}
        outstanding={0}
        archived={false}
        closeOutAvailable
        canManage
        onStartCloseOut={vi.fn()}
        {...props}
      />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  (studentsApi.getWriteOffs as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, data: [] });
});
afterEach(cleanup);

describe('CloseOutPanel - "Close out student" only when the server says it is available', () => {
  it('offers it to an owner/admin when close-out is available', () => {
    renderPanel();
    expect(screen.getByRole('button', { name: /close out student/i })).toBeInTheDocument();
  });

  it('never offers it when the server says unavailable (completed, already closed out)', () => {
    renderPanel({ closeOutAvailable: false });
    expect(screen.queryByRole('button', { name: /close out student/i })).not.toBeInTheDocument();
  });

  it('never offers it to a role that cannot close out', () => {
    renderPanel({ canManage: false });
    expect(screen.queryByRole('button', { name: /close out student/i })).not.toBeInTheDocument();
  });
});
