import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * instructorLicenseCron scheduling contract (chore/node-cron-4,
 * docs/TESTING.md section 2.116).
 *
 * Pins what the job hands to node-cron (expression and timezone), that the
 * scheduled handler really runs the per-tenant license check, and that
 * stop() reaches the task - so a node-cron major upgrade cannot silently
 * change when or whether the job runs.
 */

const { scheduleCalls, mockTask, mockGetTenantSettings, mockRunInstructorLicenseCheck } = vi.hoisted(() => ({
  scheduleCalls: [] as Array<{ expression: string; handler: (...args: unknown[]) => unknown; options: unknown }>,
  mockTask: { stop: vi.fn() },
  mockGetTenantSettings: vi.fn(),
  mockRunInstructorLicenseCheck: vi.fn(),
}));

vi.mock('node-cron', async () => {
  const actual = await vi.importActual<typeof import('node-cron')>('node-cron');
  const schedule = (expression: string, handler: (...args: unknown[]) => unknown, options?: unknown) => {
    scheduleCalls.push({ expression, handler, options });
    return mockTask;
  };
  return { ...actual, default: { ...actual, schedule }, schedule };
});
vi.mock('../config/database', () => ({ query: mockQuery }));
vi.mock('../services/tenantService', () => ({ getTenantSettings: mockGetTenantSettings }));
vi.mock('../services/instructorLicenseNotificationService', () => ({
  runInstructorLicenseCheck: mockRunInstructorLicenseCheck,
}));

import cron from 'node-cron';
import { startInstructorLicenseCron, stopInstructorLicenseCron } from '../jobs/instructorLicenseCron';
import { tenantToday } from '../utils/tenantTime';

describe('instructorLicenseCron', () => {
  const originalSchedule = process.env.INSTRUCTOR_LICENSE_CRON_SCHEDULE;

  beforeEach(() => {
    scheduleCalls.length = 0;
    mockTask.stop.mockReset();
    mockGetTenantSettings.mockReset();
    mockRunInstructorLicenseCheck.mockReset();
    resetMockQuery();
    delete process.env.INSTRUCTOR_LICENSE_CRON_SCHEDULE;
  });

  afterEach(() => {
    stopInstructorLicenseCron();
    if (originalSchedule === undefined) delete process.env.INSTRUCTOR_LICENSE_CRON_SCHEDULE;
    else process.env.INSTRUCTOR_LICENSE_CRON_SCHEDULE = originalSchedule;
  });

  it('schedules daily at 08:00 server time: default expression, no timezone override', () => {
    startInstructorLicenseCron();

    expect(scheduleCalls).toHaveLength(1);
    const [call] = scheduleCalls;
    expect(call.expression).toBe('0 8 * * *');
    expect(cron.validate(call.expression)).toBe(true);
    // Server-local by design (docs/ARCHITECTURE.md, instructorLicenseCron):
    // no timezone is passed, so node-cron uses the server's own clock. The
    // per-tenant day is resolved inside the handler, not by the schedule.
    const options = call.options as { timezone?: string } | undefined;
    expect(options?.timezone).toBeUndefined();
  });

  it('with no timezone, the real node-cron scheduler fires at 08:00 on the server clock', async () => {
    startInstructorLicenseCron();
    const { expression, options } = scheduleCalls[0];

    // createTask builds the same task schedule() would, without starting it
    // (getNextRun() is null until started; getNextRuns() is not).
    const actual = await vi.importActual<typeof import('node-cron')>('node-cron');
    const task = actual.createTask(expression, () => undefined, options as Parameters<typeof actual.createTask>[2]);
    try {
      const runs = task.getNextRuns(2);
      expect(runs).toHaveLength(2);
      for (const run of runs) {
        expect(run.getHours()).toBe(8); // server-local hours, whatever TZ the process runs in
        expect(run.getMinutes()).toBe(0);
        expect(run.getTime()).toBeGreaterThan(Date.now());
      }
      expect(runs[1].getDate()).not.toBe(runs[0].getDate()); // once a day, not twice
    } finally {
      await task.destroy();
    }
  });

  it('uses INSTRUCTOR_LICENSE_CRON_SCHEDULE when set', () => {
    process.env.INSTRUCTOR_LICENSE_CRON_SCHEDULE = '30 6 * * 1-5';
    startInstructorLicenseCron();

    expect(scheduleCalls[0].expression).toBe('30 6 * * 1-5');
  });

  it('runs the license check for every tenant, on that tenant\'s own calendar day', async () => {
    startInstructorLicenseCron();
    const { handler } = scheduleCalls[0];

    mockQuery.mockResolvedValueOnce(queryResult([{ id: 'tenant-la' }, { id: 'tenant-ny' }]));
    mockGetTenantSettings.mockImplementation(async (tenantId: string) => ({
      timezone: tenantId === 'tenant-la' ? 'America/Los_Angeles' : 'America/New_York',
    }));
    mockRunInstructorLicenseCheck.mockResolvedValue(undefined);

    // node-cron 4 passes a context object to the handler; 3 passed a Date.
    // The handler must ignore whatever it is given.
    await handler({ date: new Date() });

    expect(mockQuery).toHaveBeenCalledWith('SELECT id FROM tenants', []);
    expect(mockRunInstructorLicenseCheck).toHaveBeenCalledTimes(2);
    expect(mockRunInstructorLicenseCheck).toHaveBeenCalledWith('tenant-la', tenantToday('America/Los_Angeles'));
    expect(mockRunInstructorLicenseCheck).toHaveBeenCalledWith('tenant-ny', tenantToday('America/New_York'));
  });

  it('keeps going past a failing tenant and never throws out of the handler', async () => {
    startInstructorLicenseCron();
    const { handler } = scheduleCalls[0];

    mockQuery.mockResolvedValueOnce(queryResult([{ id: 'tenant-bad' }, { id: 'tenant-good' }]));
    mockGetTenantSettings.mockResolvedValue({ timezone: 'America/Los_Angeles' });
    mockRunInstructorLicenseCheck
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(undefined);

    await expect(handler({ date: new Date() })).resolves.toBeUndefined();
    expect(mockRunInstructorLicenseCheck).toHaveBeenCalledTimes(2);

    mockQuery.mockRejectedValueOnce(new Error('db down'));
    await expect(handler({ date: new Date() })).resolves.toBeUndefined();
  });

  it('stop() stops the scheduled task', () => {
    startInstructorLicenseCron();
    stopInstructorLicenseCron();

    expect(mockTask.stop).toHaveBeenCalledTimes(1);
  });
});
