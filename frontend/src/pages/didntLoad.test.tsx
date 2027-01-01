import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { apiClient } from '@/api/client';
import { GuardiansList } from '@/components/guardians/GuardiansList';
import { ApprovalsPage } from './Approvals';
import { ArchivePage } from './Archive';
import { CertificatesPage } from './Certificates';
import { ClassroomPage } from './Classroom';
import { InstructorsPage } from './Instructors';
import { ReviewQueuePage } from './ReviewQueue';
import { SchedulingPage } from './Scheduling';
import { VehiclesPage } from './Vehicles';

// A list that didn't load is not an empty one (docs/ARCHITECTURE.md §137).
// The same objects every time, as the real contexts give them.
vi.mock('@/contexts/AuthContext', () => {
  const auth = { user: { id: 'u-1', role: 'owner' } };
  return { useAuth: () => auth };
});
vi.mock('@/contexts/TenantContext', () => {
  const tenant = {
    settings: { enableCertificates: true, enableDriverEducation: true, cancellationFeeAmount: 50, cancellationFeeWindowHours: 24 },
    tenantNow: { timezone: 'America/Los_Angeles', today: '2026-12-31', tomorrow: '2027-01-01', currentTime: '12:00', weekStart: '2026-12-27', weekEnd: '2027-01-02', monthBoundaries: { start: '2026-12-01', end: '2026-12-31' } },
  };
  return { useTenant: () => tenant };
});

let down: RegExp | null;
let answers: Record<string, unknown>;
beforeEach(() => {
  down = null;
  answers = {};
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(apiClient, 'get').mockImplementation((async (url: string) => {
    if (down?.test(url)) throw Object.assign(new Error('down'), { response: { status: 500, data: { error: 'down' } } });
    return { data: { success: true, data: url in answers ? answers[url] : [], pagination: { page: 1, limit: 50, total: 0, totalPages: 0 } } };
  }) as typeof apiClient.get);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

const open = (page: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter><main>{page}</main></MemoryRouter>
    </QueryClientProvider>
  );

const PAGES: [name: string, page: React.ReactElement, tab: string | null, url: RegExp, what: RegExp, empty: RegExp][] = [
  ['Review Queue', <ReviewQueuePage key="p" />, null, /review-queue/, /The lessons to review didn.t load/, /Nothing to review/],
  ['Approvals', <ApprovalsPage key="p" />, null, /approval/, /The requests didn.t load/, /Nothing waiting/],
  ['Vehicles', <VehiclesPage key="p" />, null, /^\/vehicles/, /The vehicles didn.t load/, /No vehicles found/],
  ['Instructors', <InstructorsPage key="p" />, null, /^\/instructors/, /The instructors didn.t load/, /No instructors found/],
  ['Archive', <ArchivePage key="p" />, null, /archive/, /The students to archive didn.t load/, /Nothing ready to archive/],
  ['Archive, held', <ArchivePage key="p" />, 'Held', /held/, /The held students didn.t load/, /Nothing held/],
  ['Archive, sealed', <ArchivePage key="p" />, 'Sealed Archive', /archive$/, /The sealed archive didn.t load/, /Nothing archived yet/],
  ['Classroom', <ClassroomPage key="p" />, null, /cohorts/, /The classes didn.t load/, /No classes scheduled yet/],
  ['Classroom, online', <ClassroomPage key="p" />, 'Online', /online/, /The online students didn.t load/, /Nothing in progress/],
  ['Certificates', <CertificatesPage key="p" />, null, /worklist/, /The students waiting for a certificate didn.t load/, /Nothing awaiting a certificate/],
  ['Certificates, recorded', <CertificatesPage key="p" />, null, /log/, /The certificates didn.t load/, /No certificates recorded yet/],
  ['Guardians', <GuardiansList key="p" onSelect={() => {}} />, null, /guardians/, /The guardians didn.t load/, /No guardians found/],
];

describe.each(PAGES)('%s', (_name, page, tab, url, what, empty) => {
  it('says that it did not load, never that there is nothing, and tries again', async () => {
    down = url;
    open(page);
    if (tab) fireEvent.click(await screen.findByRole('tab', { name: new RegExp(`^${tab}`) }));
    const message = (await screen.findByText(what)).closest<HTMLElement>('[role="alert"]')!;
    expect(screen.queryByText(empty)).toBeNull();
    down = null;
    fireEvent.click(within(message).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(what)).toBeNull());
    expect((await screen.findAllByText(empty)).length).toBeGreaterThan(0);
  });
});

it("Instructors: no 0 for this month's lessons when they didn't load", async () => {
  down = /^\/lessons/;
  open(<InstructorsPage />);
  expect(await screen.findByText(/The lessons of this month didn.t load/)).toBeInTheDocument();
  expect(screen.queryByText('Lessons This Month')).toBeNull();
});

it('Scheduling: says it when the instructors are not there to choose from', async () => {
  down = /^\/instructors/;
  open(<SchedulingPage />);
  expect(await screen.findByText(/The instructors didn.t load/)).toBeInTheDocument();
});

describe('Review Queue asks first', () => {
  const lesson = (id: string, studentName: string, startTime: string) => ({ id, studentId: `s-${id}`, studentName, instructorId: 'i-1', instructorName: 'Dana Lee', date: '2026-12-30', startTime, endTime: '18:00' });
  const queue = { days: [{ date: '2026-12-30', overdue: true, lessons: [lesson('l-1', 'Ava Kim', '09:00'), lesson('l-2', 'Ben Ray', '11:00')] }], totalCount: 2 };
  const post = (answer: () => Promise<unknown> = async () => ({ data: { success: true, data: {} } })) => vi.spyOn(apiClient, 'post').mockImplementation(answer as typeof apiClient.post);
  beforeEach(() => {
    answers = { '/dashboard/review-queue': queue };
  });

  it.each([
    ['No-show', 'Mark as a no-show?', /adds a \$50\.00 no-show fee/, 'Not now', 'Mark no-show', '/lessons/l-1/no-show'],
    ['Cancelled', 'Cancel this lesson?', /comes off the schedule/, 'Keep lesson', 'Cancel lesson', '/lessons/l-1/cancel'],
  ])('%s: whose lesson, what follows, and nothing is sent after no', async (button, question, follows, no, yes, url) => {
    const sent = post();
    open(<ReviewQueuePage />);
    fireEvent.click((await screen.findAllByRole('button', { name: button }))[0]);
    const dialog = await screen.findByRole('dialog', { name: question });
    expect(dialog).toHaveTextContent('Ava Kim');
    expect(dialog).toHaveTextContent(follows);
    fireEvent.click(within(dialog).getByRole('button', { name: no }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: button })[0]);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: yes }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The same request as without the question.
    expect(sent.mock.calls.map(([to, body]) => [to, body])).toEqual([[url, { allowCorrection: false }]]);
  });

  it('Mark all completed: how many, who, and what follows', async () => {
    const sent = post();
    open(<ReviewQueuePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all completed' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark 2 lessons completed?' });
    for (const words of ['Ava Kim', 'Ben Ray', 'No fee is added']) expect(dialog).toHaveTextContent(words);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all completed' }));
    const yes = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Mark 2 completed' });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.mock.calls.map(([to]) => to)).toEqual(['/dashboard/review-queue/2026-12-30/complete-all']);
  });

  it('a failure stays in the question; one lesson completed that fails is said too', async () => {
    post(async () => {
      throw Object.assign(new Error('x'), { response: { status: 500, data: {} } });
    });
    open(<ReviewQueuePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all completed' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Mark 2 completed' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Not now' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Completed' })[0]);
    expect(await screen.findByText('The lesson was not marked')).toBeInTheDocument();
  });
});
