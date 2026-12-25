import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { at, book, home, installHome, lessonAt, removeHome, renderHome } from '@/test/homePage';
import { DashboardPage } from './Dashboard';

// Hostile-clock regression suite: Home shows the TENANT's today and time,
// never the browser's own, even when the two disagree on the calendar date.
// See docs/ARCHITECTURE.md §7.
//
//   - process.env.TZ and the faked Date are what the BROWSER would say if any
//     leftover new Date() decided something here.
//   - home.tenantNow is what the BACKEND resolved, and what must be shown.
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/homePage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/homePage')).tenantContext);

const realZone = process.env.TZ;
const browserSays = (zone: string, now: string) => {
  process.env.TZ = zone;
  vi.useFakeTimers({ now: new Date(now), shouldAdvanceTime: true });
};
beforeEach(() => installHome());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  removeHome();
  process.env.TZ = realZone;
});

describe.each([
  ['America/New_York', '2026-03-02T04:30:00Z'],
  ['America/Los_Angeles', '2026-02-28T09:00:00Z'],
  ['Pacific/Kiritimati', '2026-03-01T20:00:00Z'], // already March 2
  ['Pacific/Pago_Pago', '2019-07-04T03:00:00Z'],
])('Home with a browser in %s at %s', (zone, now) => {
  beforeEach(() => {
    browserSays(zone, now);
    home.tenantNow = at('2026-03-01', '12:00');
  });

  it("is the school's day: only its lessons, in the state of its time", async () => {
    book(
      lessonAt('Yesterday Yan', '10:00', '12:00', { date: '2026-02-28', status: 'completed' }),
      lessonAt('Ava Mitchell', '10:00', '12:00', { date: '2026-03-01' }),
      lessonAt('Mia Torres', '12:00', '13:00', { date: '2026-03-01' }),
      lessonAt('Tomorrow Tom', '10:00', '12:00', { date: '2026-03-02' })
    );
    renderHome(<DashboardPage />);
    // 2026-03-01 is a Sunday.
    expect(await screen.findByRole('heading', { level: 1, name: 'Sunday' })).toBeInTheDocument();
    expect(screen.getByText(/^2 lessons, 0 done/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Ava Mitchell, .*, mark this$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Mia Torres, .*, now$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Yesterday|Tomorrow)/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sunday, March 1, today, 2 lessons' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Monday, March 2, 1 lesson' })).toBeInTheDocument();
  });

  it('a lesson of the day before is not today', async () => {
    book(lessonAt('Yesterday Yan', '10:00', '12:00', { date: '2026-02-28', status: 'completed' }));
    renderHome(<DashboardPage />);
    expect(await screen.findByText('No lessons on this day')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Yesterday/ })).not.toBeInTheDocument();
  });
});

describe('the day goes on while Home stays open', () => {
  it('midnight brings the new day, its lessons, and its name', async () => {
    browserSays('Asia/Tokyo', '2026-03-01T03:00:00Z');
    home.tenantNow = at('2026-03-01', '23:59');
    book(lessonAt('Ava Mitchell', '10:00', '12:00', { date: '2026-03-01', status: 'completed' }), lessonAt('Tomorrow Tom', '00:00', '01:00', { date: '2026-03-02' }));
    renderHome(<DashboardPage />);
    await screen.findByRole('heading', { level: 1, name: 'Sunday' });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByRole('heading', { level: 1, name: 'Monday' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Tomorrow Tom, .*, now$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ava Mitchell/ })).not.toBeInTheDocument();
  });

  // Los Angeles: 2:00 AM on March 8, 2026 does not exist; 1:00 AM on
  // November 1 comes twice. Lessons are wall-clock strings, so they stay put.
  it.each([
    ['2026-03-08', '03:00'],
    ['2026-11-01', '01:59'],
  ])('on %s every lesson keeps its own hours', async (date, currentTime) => {
    browserSays('Europe/London', '2026-06-01T00:00:00Z');
    home.tenantNow = at(date, currentTime);
    book(lessonAt('Early Eve', '01:00', '02:00', { date }), lessonAt('Ava Mitchell', '10:15', '12:15', { date }));
    renderHome(<DashboardPage />);
    const block = await screen.findByRole('button', { name: 'Ava Mitchell, 10:15 AM to 12:15 PM, Marcus Webb, upcoming' });
    // The grid starts at 1 AM and ends at 5 PM: 16 hours, whatever the zone did.
    expect(parseFloat(block.closest('li')!.style.left)).toBeCloseTo((9.25 / 16) * 100, 3);
    const over = currentTime >= '02:00';
    await waitFor(() => expect(screen.getByRole('button', { name: new RegExp(`^Early Eve, .*, ${over ? 'mark this' : 'now'}$`) })).toBeInTheDocument());
  });
});
