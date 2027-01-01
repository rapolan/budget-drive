import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** When the daily job runs, and that two runs never go side by side (docs/ARCHITECTURE.md §93). */
const { calls, everywhere } = vi.hoisted(() => ({
  calls: [] as Array<{ expression: string; handler: () => Promise<void>; options: unknown; stop: () => void }>,
  everywhere: vi.fn(),
}));
vi.mock('node-cron', () => ({
  default: {
    schedule: (expression: string, handler: () => Promise<void>, options?: unknown) => {
      const task = { expression, handler, options, stop: vi.fn() };
      calls.push(task);
      return task;
    },
  },
}));
vi.mock('../services/calendarDetailsService', () => ({ takeDetailsOutEverywhere: everywhere }));

import { startCalendarDetailsCron, stopCalendarDetailsCron } from '../jobs/calendarDetailsCron';

describe('calendarDetailsCron', () => {
  beforeEach(() => {
    calls.length = 0;
    everywhere.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    stopCalendarDetailsCron();
    vi.unstubAllEnvs();
  });

  it('once a day at 10:00 server time, or as it is set', () => {
    startCalendarDetailsCron();
    vi.stubEnv('CALENDAR_DETAILS_CRON_SCHEDULE', '15 3 * * *');
    startCalendarDetailsCron();
    expect(calls.map(({ expression }) => expression)).toEqual(['0 10 * * *', '15 3 * * *']);
  });

  it('one run at a time, and a failed one does not stop the next', async () => {
    startCalendarDetailsCron();
    let finish = (_: unknown) => undefined as void;
    everywhere.mockReturnValueOnce(new Promise((_, reject) => { finish = reject; }));
    const first = calls[0].handler();
    await calls[0].handler();
    expect(everywhere).toHaveBeenCalledTimes(1);
    finish(new Error('the database is away'));
    await first;
    await calls[0].handler();
    expect(everywhere).toHaveBeenCalledTimes(2);
  });

  it('stopping also tells a busy run to stop', async () => {
    startCalendarDetailsCron();
    await calls[0].handler();
    const keepGoing = everywhere.mock.calls[0][1] as () => boolean;
    expect(keepGoing()).toBe(true);
    stopCalendarDetailsCron();
    expect(calls[0].stop).toHaveBeenCalledTimes(1);
    expect(keepGoing()).toBe(false);
  });
});
