import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { TimeOffManager } from './TimeOffManager';
import { schedulingApi } from '@/api';
import type { InstructorTimeOff } from '@/types';

/**
 * fix/time-off-date-display (docs/ARCHITECTURE.md section 60): time-off
 * dates are calendar days (DATE columns). They must show exactly the day
 * that was entered, in every browser time zone.
 *
 * The bug: TimeOffManager ran `new Date("2099-09-01T00:00:00.000Z")` and
 * formatted it in the browser's zone - midnight UTC, which is the previous
 * evening anywhere west of UTC, so Sep 1-2 showed as "Aug 31 - Sep 1" in
 * every US time zone.
 *
 * Each block switches the process time zone at runtime (the same technique
 * as the other *.hostileClock tests) and first proves the switch is real.
 * America/Los_Angeles is the zone where the old code fails; Pacific/Auckland
 * (UTC+12/+13, east of UTC) is the zone where it happened to look right -
 * it guards against a "fix" that shifts the date the other way.
 */

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    schedulingApi: { ...actual.schedulingApi, getInstructorTimeOff: vi.fn() },
  };
});

const INSTRUCTOR_ID = 'instructor-1';

// The API's real runtime shape for a DATE column: an ISO string at UTC
// midnight (typed as Date in InstructorTimeOff, but JSON delivers a string).
const apiDate = (day: string) => `${day}T00:00:00.000Z` as unknown as Date;

function row(id: string, start: unknown, end: unknown, overrides: Partial<InstructorTimeOff> = {}): InstructorTimeOff {
  return {
    id,
    tenantId: 'tenant-1',
    instructorId: INSTRUCTOR_ID,
    startDate: start as Date,
    endDate: end as Date,
    startTime: null,
    endTime: null,
    reason: 'vacation',
    notes: null,
    isApproved: true,
    approvedBy: null,
    approvedAt: null,
    createdAt: new Date('2099-06-01T12:00:00Z'),
    updatedAt: new Date('2099-06-01T12:00:00Z'),
    ...overrides,
  };
}

async function renderedRows(): Promise<string[][]> {
  render(<TimeOffManager instructorId={INSTRUCTOR_ID} />);
  const table = await screen.findByRole('table');
  return within(table)
    .getAllByRole('row')
    .slice(1) // header
    .map((tr) => within(tr).getAllByRole('cell').slice(0, 2).map((td) => td.textContent ?? ''));
}

for (const zone of [
  { tz: 'America/Los_Angeles', utcMidnightLocalDay: 31 }, // UTC midnight Sep 1 = Aug 31 evening here
  { tz: 'Pacific/Auckland', utcMidnightLocalDay: 1 }, // UTC midnight Sep 1 = Sep 1 afternoon here
]) {
  describe(`TimeOffManager dates - browser in ${zone.tz}`, () => {
    const ORIGINAL_TZ = process.env.TZ;

    beforeEach(() => {
      process.env.TZ = zone.tz;
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
      cleanup();
      vi.clearAllMocks();
      process.env.TZ = ORIGINAL_TZ;
    });

    it('the time-zone switch is really in effect (otherwise this file proves nothing)', () => {
      expect(new Date('2099-09-01T00:00:00.000Z').getDate()).toBe(zone.utcMidnightLocalDay);
    });

    it('time off entered as Sep 1-2 shows as "Sep 1, 2099" to "Sep 2, 2099" (API ISO shape)', async () => {
      vi.mocked(schedulingApi.getInstructorTimeOff).mockResolvedValue([row('a', apiDate('2099-09-01'), apiDate('2099-09-02'))]);

      expect(await renderedRows()).toEqual([['Sep 1, 2099', 'Sep 2, 2099']]);
      expect(screen.queryByText('Aug 31, 2099')).not.toBeInTheDocument();
    });

    it('a plain YYYY-MM-DD value also shows the exact day', async () => {
      vi.mocked(schedulingApi.getInstructorTimeOff).mockResolvedValue([row('a', '2099-09-01', '2099-09-02')]);

      expect(await renderedRows()).toEqual([['Sep 1, 2099', 'Sep 2, 2099']]);
    });

    it('month and year boundaries stay on the entered day (Jan 1 and Dec 31)', async () => {
      vi.mocked(schedulingApi.getInstructorTimeOff).mockResolvedValue([
        row('new-year', apiDate('2100-01-01'), apiDate('2100-01-01')),
        row('eve', apiDate('2099-12-31'), apiDate('2099-12-31')),
      ]);

      expect(await renderedRows()).toEqual([
        ['Jan 1, 2100', 'Jan 1, 2100'],
        ['Dec 31, 2099', 'Dec 31, 2099'],
      ]);
    });

    it('sorts newest start date first by the calendar day, including same-week neighbours', async () => {
      vi.mocked(schedulingApi.getInstructorTimeOff).mockResolvedValue([
        row('sep1', apiDate('2099-09-01'), apiDate('2099-09-01')),
        row('sep3', apiDate('2099-09-03'), apiDate('2099-09-03')),
        row('sep2', apiDate('2099-09-02'), apiDate('2099-09-02')),
      ]);

      expect((await renderedRows()).map(([start]) => start)).toEqual(['Sep 3, 2099', 'Sep 2, 2099', 'Sep 1, 2099']);
    });
  });
}
