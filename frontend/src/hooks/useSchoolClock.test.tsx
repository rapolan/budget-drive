import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { lessonState } from '@/utils/homeDay';
import { useSchoolClock } from './useSchoolClock';

const school = vi.hoisted(() => ({ tenantNow: null as { today: string; currentTime: string } | null }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => school }));

const MINUTE = 60_000;
const pass = (minutes: number) => act(() => vi.advanceTimersByTime(minutes * MINUTE));
/** A fresh tenantNow from the server. */
const say = (today: string, currentTime: string) => (school.tenantNow = { today, currentTime });

// The browser's own clock and zone are wrong in every way they can be.
describe.each([
  ['Pacific/Kiritimati', '2031-01-01T00:00:00Z'],
  ['America/New_York', '2026-03-08T06:59:00Z'], // its own spring change a minute away
  ['Pacific/Pago_Pago', '1999-12-31T23:59:00Z'],
])('useSchoolClock with a browser in %s at %s', (zone, browserNow) => {
  const realZone = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = zone;
    vi.useFakeTimers({ now: new Date(browserNow) });
    school.tenantNow = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = realZone;
  });

  it('is the school time, and ticks every minute', () => {
    say('2026-08-17', '12:58');
    const { result } = renderHook(() => useSchoolClock());
    expect(result.current).toEqual({ today: '2026-08-17', time: '12:58' });
    pass(1);
    expect(result.current.time).toBe('12:59');
    pass(1);
    expect(result.current.time).toBe('13:00');
  });

  it('has no day until the settings have loaded, then starts from them', () => {
    const { result, rerender } = renderHook(() => useSchoolClock());
    expect(result.current.today).toBeNull();
    say('2026-08-17', '09:00');
    rerender();
    expect(result.current).toEqual({ today: '2026-08-17', time: '09:00' });
  });

  it.each([
    ['2026-08-17', '2026-08-18'],
    ['2026-12-31', '2027-01-01'],
    ['2028-02-28', '2028-02-29'],
  ])('midnight turns %s into %s', (before, after) => {
    say(before, '23:59');
    const { result } = renderHook(() => useSchoolClock());
    pass(1);
    expect(result.current).toEqual({ today: after, time: '00:00' });
    pass(61);
    expect(result.current).toEqual({ today: after, time: '01:01' });
  });

  // The server says what time it is at the school; the browser never works a
  // change out. TenantContext asks again every 5 minutes.
  it('spring forward: 1:59 is followed by 3:00', () => {
    say('2026-03-08', '01:59');
    const { result, rerender } = renderHook(() => useSchoolClock());
    say('2026-03-08', '03:00');
    rerender();
    expect(result.current.time).toBe('03:00');
    expect(lessonState({ status: 'scheduled', startTime: '03:00', endTime: '04:00' }, result.current.time)).toBe('now');
    pass(60);
    expect(result.current).toEqual({ today: '2026-03-08', time: '04:00' });
    expect(lessonState({ status: 'scheduled', startTime: '03:00', endTime: '04:00' }, result.current.time)).toBe('mark');
  });

  it('fall back: 1:59 is followed by 1:00 again', () => {
    say('2026-11-01', '01:59');
    const { result, rerender } = renderHook(() => useSchoolClock());
    say('2026-11-01', '01:00');
    rerender();
    expect(result.current.time).toBe('01:00');
    pass(60);
    expect(result.current).toEqual({ today: '2026-11-01', time: '02:00' });
  });
});
