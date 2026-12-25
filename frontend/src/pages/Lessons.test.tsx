import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { LessonsPage } from './Lessons';
import { lessonsApi, studentsApi, instructorsApi, schedulingApi, vehiclesApi } from '@/api';
import type { Lesson } from '@/types';

// Regression: completed and no_show lessons once had NO visible way in at all
// ("No actions available"). Every row's student name is a button that opens
// LessonDetailsPanel, whatever the status (docs/ARCHITECTURE.md section 105),
// and a cancelled one offers "Book Again" there.
//
// Mock shape mirrors Lessons.hostileClock.test.tsx's proven-working
// pattern exactly (including studentsApi/instructorsApi/vehiclesApi/
// getLastCompletedNoteByStudent default resolved values, needed here
// because these tests actually open LessonDetailsPanel, which fetches
// all of them on mount).

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    lessonsApi: {
      ...actual.lessonsApi,
      search: vi.fn(),
      getLastCompletedNoteByStudent: vi.fn().mockResolvedValue({ data: null }),
    },
    studentsApi: {
      ...actual.studentsApi,
      getAll: vi.fn().mockResolvedValue({ data: [] }),
      getById: vi.fn().mockResolvedValue({ data: { id: 'student-1', fullName: 'Test Student' } }),
    },
    instructorsApi: {
      ...actual.instructorsApi,
      getAll: vi.fn().mockResolvedValue({ data: [] }),
      getById: vi.fn().mockResolvedValue({ data: { id: 'instructor-1', fullName: 'Test Instructor' } }),
    },
    vehiclesApi: { ...actual.vehiclesApi, getAll: vi.fn().mockResolvedValue({ data: [] }) },
    schedulingApi: { ...actual.schedulingApi, getAllInstructorsAvailability: vi.fn().mockResolvedValue([]) },
  };
});

const TENANT_NOW = {
  timezone: 'America/Los_Angeles',
  today: '2026-03-01',
  tomorrow: '2026-03-02',
  currentTime: '12:00',
  weekStart: '2026-02-22',
  weekEnd: '2026-02-28',
  monthBoundaries: { start: '2026-03-01', end: '2026-03-31' },
};

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ tenantNow: TENANT_NOW }),
}));

// Who may book and mark (nav.ts isOffice).
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', role: 'owner' } }) }));

afterEach(cleanup);

function lesson(overrides: Partial<Lesson>): Lesson {
  return {
    id: 'lesson-1',
    tenantId: 'tenant-1',
    studentId: 'student-1',
    enrollmentId: 'enrollment-1',
    instructorId: 'instructor-1',
    vehicleId: null,
    date: TENANT_NOW.today as unknown as Date,
    startTime: '10:00:00',
    endTime: '12:00:00',
    duration: 120,
    lessonType: 'behind_wheel',
    status: 'scheduled',
    cost: 150,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  } as Lesson;
}

function renderLessons() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <LessonsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Lessons - row/card actions for terminal statuses', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The table is the List view since docs/ARCHITECTURE.md section 105.
    sessionStorage.setItem('lessons-view-mode', 'list');
    (studentsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'student-1', fullName: 'Test Student' },
    });
    (instructorsApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (instructorsApi.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'instructor-1', fullName: 'Test Instructor' },
    });
    (vehiclesApi.getAll as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (schedulingApi.getAllInstructorsAvailability as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    (lessonsApi.getLastCompletedNoteByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null });
  });

  const openOnly = async (status: Lesson['status']) => {
    (lessonsApi.search as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [lesson({ id: `${status}-lesson`, studentName: 'Test Student', status })],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
      counts: { comingUp: 1, past: 0 },
    });
    renderLessons();
    // No filter to change first: List opens on every status.
    fireEvent.click(await screen.findByRole('button', { name: /^Test Student/ }));
    const panel = await screen.findByRole('dialog', { name: 'Lesson details' });
    expect(within(panel).getByRole('button', { name: 'Close panel' })).toBeInTheDocument();
    expect(screen.queryByText(/no actions available/i)).not.toBeInTheDocument();
    return panel;
  };

  it('opens LessonDetailsPanel for a completed lesson, never "No actions available"', async () => {
    expect(within(await openOnly('completed')).queryByRole('button', { name: /book again/i })).not.toBeInTheDocument();
  }, 15000);

  it('opens LessonDetailsPanel for a no_show lesson', async () => {
    expect(within(await openOnly('no_show')).queryByRole('button', { name: /book again/i })).not.toBeInTheDocument();
  }, 15000);

  it('offers Book Again for a cancelled lesson', async () => {
    expect(within(await openOnly('cancelled')).getByRole('button', { name: /book again/i })).toBeInTheDocument();
  }, 15000);
});
