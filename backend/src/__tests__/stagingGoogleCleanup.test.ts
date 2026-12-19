import { describe, it, expect, vi } from 'vitest';
import { cleanupStagingGoogleCalendars, formatCleanupReport, StagingCalendarConnection } from '../scripts/stagingGoogleCleanup';

// staging:seed --reset removes what staging put in instructors' real Google
// accounts BEFORE the data (and the stored tokens) are wiped.

const conn = (name: string, calendarId: string, events = 3): StagingCalendarConnection => ({
  instructorName: name,
  eventCount: events,
  row: { googleCalendarId: calendarId } as StagingCalendarConnection['row'],
});

describe('cleanupStagingGoogleCalendars', () => {
  it('deletes each staging calendar (and with it every event staging created)', async () => {
    const deleteCalendar = vi.fn().mockResolvedValue(undefined);
    const getClient = vi.fn().mockResolvedValue({ client: true });
    const report = await cleanupStagingGoogleCalendars([conn('Maria', 'cal-1', 4), conn('James', 'cal-2', 0)], { getClient, deleteCalendar });
    expect(deleteCalendar).toHaveBeenCalledWith({ client: true }, 'cal-1');
    expect(deleteCalendar).toHaveBeenCalledWith({ client: true }, 'cal-2');
    expect(report.map((r) => r.outcome)).toEqual(['deleted', 'deleted']);
    expect(report[0].eventCount).toBe(4);
  });

  it('skips and reports a revoked token, and carries on with the next instructor', async () => {
    const deleteCalendar = vi.fn().mockResolvedValue(undefined);
    const getClient = vi
      .fn()
      .mockRejectedValueOnce(new Error('reconnect_required'))
      .mockResolvedValueOnce({});
    const report = await cleanupStagingGoogleCalendars([conn('Maria', 'cal-1'), conn('James', 'cal-2')], { getClient, deleteCalendar });
    expect(report[0]).toMatchObject({ instructorName: 'Maria', outcome: 'revoked' });
    expect(report[1]).toMatchObject({ instructorName: 'James', outcome: 'deleted' });
    expect(deleteCalendar).toHaveBeenCalledTimes(1);
  });

  it('reports a calendar the instructor already deleted (404/410) as already gone', async () => {
    const deleteCalendar = vi.fn().mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));
    const report = await cleanupStagingGoogleCalendars([conn('Maria', 'cal-1')], { getClient: vi.fn().mockResolvedValue({}), deleteCalendar });
    expect(report[0].outcome).toBe('already_gone');
  });

  it('reports Google not configured (503) without failing the reset', async () => {
    const getClient = vi.fn().mockRejectedValue(Object.assign(new Error('Google Calendar sync is not configured for this environment'), { statusCode: 503 }));
    const report = await cleanupStagingGoogleCalendars([conn('Maria', 'cal-1')], { getClient, deleteCalendar: vi.fn() });
    expect(report[0].outcome).toBe('not_configured');
  });

  it('reports any other failure with its message and does not throw', async () => {
    const deleteCalendar = vi.fn().mockRejectedValue(new Error('socket hang up'));
    const report = await cleanupStagingGoogleCalendars([conn('Maria', 'cal-1')], { getClient: vi.fn().mockResolvedValue({}), deleteCalendar });
    expect(report[0]).toMatchObject({ outcome: 'failed', detail: 'socket hang up' });
  });

  it('formats a readable report, naming the revoked ones', () => {
    const text = formatCleanupReport([
      { instructorName: 'Maria', eventCount: 4, outcome: 'deleted', detail: null },
      { instructorName: 'James', eventCount: 2, outcome: 'revoked', detail: null },
    ]);
    expect(text).toMatch(/Maria.*deleted.*4 events/);
    expect(text).toMatch(/James.*revoked/i);
    expect(formatCleanupReport([])).toMatch(/No Google Calendar connections/);
  });
});
