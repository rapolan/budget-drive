// "Please collect $50 for Maria Lopez" (docs/ARCHITECTURE.md §72), on Tom's Today and in his Lesson details.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { feeFlagsApi, lessonsApi } from '@/api';
import type { Lesson } from '@/types';
import { refreshFeeViews } from '@/utils/refreshFeeViews';
import { InstructorMyTodayPage } from './MyToday';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    lessonsApi: { ...actual.lessonsApi, getByInstructor: vi.fn(), getLastCompletedNoteByStudent: vi.fn().mockResolvedValue({ data: null }) },
    studentsApi: { ...actual.studentsApi, getMyStudentsAsInstructor: vi.fn().mockResolvedValue({ data: [] }) },
    feeFlagsApi: { ...actual.feeFlagsApi, getForInstructor: vi.fn(), getToCollect: vi.fn() },
  };
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'instructor', instructorId: 'i-tom', fullName: 'Tom Webb' } }) }));
// One object: the clock starts again with a new one.
const tenant = vi.hoisted(() => ({
  tenantNow: {
    timezone: 'America/Los_Angeles', today: '2026-12-24', tomorrow: '2026-12-25', currentTime: '12:00', weekStart: '2026-12-20', weekEnd: '2026-12-26',
    monthBoundaries: { start: '2026-12-01', end: '2026-12-31' },
  },
}));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => tenant }));

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
const lesson = (over: Partial<Lesson> | Record<string, unknown> = {}) => ({
  id: 'l-ava', tenantId: 't', studentId: 's-ava', studentName: 'Ava Mitchell', instructorId: 'i-tom', vehicleId: null, date: '2026-12-24', startTime: '15:00', endTime: '17:00',
  duration: 120, lessonType: 'behind_wheel', status: 'scheduled', cost: 100, pickupAddress: '342 Test Ave', ...over,
});
/** As the server sends it, and nothing more. */
const colleagues = (over: object = {}) => ({ lessonId: 'l-ava', amount: 50, kind: 'no_show', missedOn: '2026-12-21', owedToName: 'Maria Lopez', ...over });
const own = (over: object = {}) => ({
  id: 'f-own', studentId: 's-ava', studentName: 'Ava Mitchell', studentPhone: null, lessonId: 'l-old', lessonDate: '2026-12-14', reason: 'Late cancellation', amount: 40, status: 'outstanding', waivedOn: null, paidOn: null, paidMethod: null, ...over,
});
const server = ({ lessons = [lesson()], fees = [] as object[], collect = [colleagues()] as object[] } = {}) => {
  mocked(lessonsApi.getByInstructor).mockResolvedValue({ data: lessons });
  mocked(feeFlagsApi.getForInstructor).mockResolvedValue({ data: fees });
  mocked(feeFlagsApi.getToCollect).mockResolvedValue({ data: collect });
};
const open = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><InstructorMyTodayPage /></QueryClientProvider>);
  return client;
};
const LINE = 'Please collect $50 for Maria Lopez';
const openDetails = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Details/ }));
  return screen.findByRole('dialog', { name: 'Lesson details' });
};
/** Every amber box, as it reads. */
const boxes = (where: HTMLElement = document.body) => [...where.querySelectorAll('.rounded-2xl.bg-status-warning-bg')].map((box) => [...box.querySelectorAll('p')].map((p) => p.textContent));

beforeEach(() => server());
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a colleague's fee on Tom's Today", () => {
  it('on the card of the lesson and in its details, with the day of the missed lesson and no button', async () => {
    open();
    const title = await screen.findByText(LINE);
    expect(screen.getByRole('region', { name: 'Next lesson' })).toContainElement(title);
    expect(boxes()).toEqual([[LINE, 'No-show, Dec 21']]);
    expect(within(title.parentElement!.parentElement!).queryByRole('button')).toBeNull();
    expect(feeFlagsApi.getToCollect).toHaveBeenCalledWith('i-tom');
    const details = await openDetails();
    expect(boxes(details)).toEqual([[LINE, 'No-show, Dec 21']]);
    expect(within(details).queryByRole('button', { name: /paid/i })).toBeNull();
  });

  it('Tom\'s own fee and Maria\'s: "Owes you" first, both in the same box', async () => {
    server({ fees: [own()] });
    open();
    await screen.findByText(LINE);
    await waitFor(() => expect(boxes()).toEqual([['Owes you $40', 'Late cancel, Dec 14'], [LINE, 'No-show, Dec 21']]));
    const [mine, hers] = [screen.getByText('Owes you $40'), screen.getByText(LINE)];
    expect(mine.className).toBe(hers.className);
    expect(mine.parentElement!.parentElement!.className).toBe(hers.parentElement!.parentElement!.className);
    for (const wanted of ['rounded-2xl', 'bg-status-warning-bg', 'text-status-warning-text']) expect(hers.parentElement!.parentElement).toHaveClass(wanted);
    for (const wanted of ['text-[0.9375rem]', 'font-semibold']) expect(hers).toHaveClass(wanted);
    expect(screen.getByText('No-show, Dec 21')).toHaveClass('text-sm');
    expect(boxes(await openDetails())).toEqual([['Owes you $40', 'Late cancel, Dec 14'], [LINE, 'No-show, Dec 21']]);
  });

  it('two fees: one line each', async () => {
    server({ collect: [colleagues({ kind: 'late_cancellation', missedOn: '2026-12-10', amount: 37.5, owedToName: 'Dana Kim' }), colleagues()] });
    open();
    await screen.findByText(LINE);
    expect(boxes()).toEqual([['Please collect $37.50 for Dana Kim', 'Late cancel, Dec 10'], [LINE, 'No-show, Dec 21']]);
  });

  it('only with the lesson the server names: not with another lesson of the day', async () => {
    server({ lessons: [lesson(), lesson({ id: 'l-ben', studentId: 's-ben', studentName: 'Ben Ito', startTime: '18:00', endTime: '19:00' })] });
    open();
    await screen.findByText(LINE);
    expect(screen.getByText('Ben Ito').closest('li')).not.toHaveTextContent('Please collect');
    expect(boxes()).toHaveLength(1);
  });

  it('with a lesson he completed today', async () => {
    server({ lessons: [lesson({ startTime: '08:00', endTime: '10:00', status: 'completed', instructorNote: null, instructorNoteEditable: true })] });
    open();
    await waitFor(() => expect(boxes(screen.getByText('Ava Mitchell').closest('li')!)).toEqual([[LINE, 'No-show, Dec 21']]));
  });

  it('nothing to collect: no box at all, as before', async () => {
    server({ collect: [] });
    open();
    await screen.findByText('Ava Mitchell');
    await waitFor(() => expect(feeFlagsApi.getToCollect).toHaveBeenCalled());
    expect(boxes()).toEqual([]);
    expect(document.body.textContent).not.toMatch(/collect|owes/i);
  });

  it('the fee lines don\'t load: the lesson still shows, with everything on it', async () => {
    mocked(feeFlagsApi.getToCollect).mockRejectedValue(new Error('500'));
    open();
    const card = await screen.findByRole('region', { name: 'Next lesson' });
    await waitFor(() => expect(feeFlagsApi.getToCollect).toHaveBeenCalled());
    expect(card).toHaveTextContent('Ava Mitchell');
    expect(card).toHaveTextContent('342 Test Ave');
    expect(document.body.textContent).not.toMatch(/Please collect|didn't load|couldn't load/i);
  });

  it('paid, waived or undone: the line goes, and comes back, with refreshFeeViews', async () => {
    const client = open();
    await screen.findByText(LINE);
    mocked(feeFlagsApi.getToCollect).mockResolvedValue({ data: [] });
    refreshFeeViews(client);
    await waitFor(() => expect(screen.queryByText(LINE)).toBeNull());
    mocked(feeFlagsApi.getToCollect).mockResolvedValue({ data: [colleagues()] });
    refreshFeeViews(client);
    expect(await screen.findByText(LINE)).toBeInTheDocument();
  });

  it('a long name breaks inside its box', async () => {
    const name = 'Maximiliana-Alexandrina Featherstonehaugh-Cholmondeley';
    server({ collect: [colleagues({ owedToName: name })] });
    open();
    const title = await screen.findByText(`Please collect $50 for ${name}`);
    expect(title.parentElement).toHaveClass('min-w-0', 'break-words', '[overflow-wrap:anywhere]');
  });
});
