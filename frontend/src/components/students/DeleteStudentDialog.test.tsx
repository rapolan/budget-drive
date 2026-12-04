import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DeleteStudentDialog, CANNOT_ARCHIVE_GUIDANCE } from './DeleteStudentDialog';
import { studentsApi } from '@/api';
import type { Student } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    studentsApi: { ...actual.studentsApi, delete: vi.fn(), archive: vi.fn() },
  };
});

const SERVER_MESSAGE =
  'This student has lesson, payment or certificate records, which must be kept. Archive the student instead.';

function conflict(code: string) {
  return { response: { status: 409, data: { success: false, error: SERVER_MESSAGE, code } } };
}

const student = {
  id: 'student-1',
  tenantId: 'tenant-1',
  fullName: 'Pat Example',
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
} as Student;

function renderDialog(options: { onCloseOut?: (s: Student) => void } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  const onOpenStudentRecord = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <DeleteStudentDialog
        student={student}
        onClose={onClose}
        onOpenStudentRecord={onOpenStudentRecord}
        onCloseOut={options.onCloseOut}
      />
    </QueryClientProvider>
  );
  return { onClose, onOpenStudentRecord };
}

const deleteMock = () => studentsApi.delete as ReturnType<typeof vi.fn>;
const archiveMock = () => studentsApi.archive as ReturnType<typeof vi.fn>;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('DeleteStudentDialog', () => {
  it('asks to confirm a permanent delete and sends nothing until confirmed', () => {
    renderDialog();
    expect(screen.getByText(/permanently delete this student\? this can't be undone\./i)).toBeInTheDocument();
    expect(screen.getByText('Pat Example')).toBeInTheDocument();
    expect(deleteMock()).not.toHaveBeenCalled();
  });

  it('deletes a student with no history and closes', async () => {
    deleteMock().mockResolvedValue({ success: true });
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));
    await waitFor(() => expect(deleteMock()).toHaveBeenCalledWith('student-1'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('409 for a completed student: shows the server message and an "Archive instead" button that archives', async () => {
    deleteMock().mockRejectedValue(conflict('STUDENT_HAS_RECORDS_CAN_ARCHIVE'));
    archiveMock().mockResolvedValue({ success: true });
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));

    expect(await screen.findByText(SERVER_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(CANNOT_ARCHIVE_GUIDANCE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete permanently/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /open student record/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /archive instead/i }));
    await waitFor(() => expect(archiveMock()).toHaveBeenCalledWith('student-1'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('409 for a dropout/duplicate: shows the Withdraw guidance and NO Archive button', async () => {
    deleteMock().mockRejectedValue(conflict('STUDENT_HAS_RECORDS_CANNOT_ARCHIVE'));
    const { onClose, onOpenStudentRecord } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));

    expect(await screen.findByText(SERVER_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText(CANNOT_ARCHIVE_GUIDANCE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /archive instead/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete permanently/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /open student record/i }));
    expect(onClose).toHaveBeenCalled();
    expect(onOpenStudentRecord).toHaveBeenCalledWith(student);
    expect(archiveMock()).not.toHaveBeenCalled();
  });

  it('shows any other server error instead of failing silently', async () => {
    deleteMock().mockRejectedValue({
      response: { status: 403, data: { success: false, error: 'Insufficient permissions' } },
    });
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Insufficient permissions');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows a fallback message for a network failure', async () => {
    deleteMock().mockRejectedValue(new Error('Network Error'));
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not delete this student/i);
  });

  it('shows the error if Archive instead itself fails, and stays open', async () => {
    deleteMock().mockRejectedValue(conflict('STUDENT_HAS_RECORDS_CAN_ARCHIVE'));
    archiveMock().mockRejectedValue({ response: { data: { error: 'Student has no completed enrollment to archive' } } });
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));
    fireEvent.click(await screen.findByRole('button', { name: /archive instead/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Student has no completed enrollment to archive');
    expect(onClose).not.toHaveBeenCalled();
  });

  describe('"Close out instead" (docs/ARCHITECTURE.md section 67)', () => {
    const blockedWithCloseOut = {
      response: {
        status: 409,
        data: {
          success: false,
          error: "This student has 2 lessons and 1 payment, which must be kept, so they can't be deleted.",
          code: 'STUDENT_HAS_RECORDS_CANNOT_ARCHIVE',
          meta: { canCloseOut: true, blockers: { lessons: 2, payments: 1 } },
        },
      },
    };

    it('lists the blockers and offers Close out instead, which hands the student over', async () => {
      deleteMock().mockRejectedValue(blockedWithCloseOut);
      const onCloseOut = vi.fn();
      const { onClose } = renderDialog({ onCloseOut });

      fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));

      expect(await screen.findByText(/2 lessons and 1 payment, which must be kept/)).toBeInTheDocument();
      expect(screen.getByText(/if this student is leaving, close them out instead/i)).toBeInTheDocument();
      expect(screen.queryByText(CANNOT_ARCHIVE_GUIDANCE)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /close out instead/i }));
      expect(onCloseOut).toHaveBeenCalledWith(student);
      expect(onClose).toHaveBeenCalled();
    });

    it('never offers Close out instead to a user who cannot close out (no handler)', async () => {
      deleteMock().mockRejectedValue(blockedWithCloseOut);
      renderDialog();
      fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));
      expect(await screen.findByText(CANNOT_ARCHIVE_GUIDANCE)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /close out instead/i })).not.toBeInTheDocument();
    });

    it('never offers it when the server says close-out is not possible', async () => {
      deleteMock().mockRejectedValue(conflict('STUDENT_HAS_RECORDS_CANNOT_ARCHIVE'));
      renderDialog({ onCloseOut: vi.fn() });
      fireEvent.click(screen.getByRole('button', { name: /delete permanently/i }));
      expect(await screen.findByText(CANNOT_ARCHIVE_GUIDANCE)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /close out instead/i })).not.toBeInTheDocument();
    });
  });
});
