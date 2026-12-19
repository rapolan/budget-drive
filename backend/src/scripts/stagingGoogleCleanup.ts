/**
 * Before `staging:seed --reset` wipes the database (and with it the stored,
 * encrypted Google tokens), it removes what staging put into instructors'
 * real Google accounts (feat/staging-env).
 *
 * Staging writes every lesson into ONE dedicated calendar per instructor,
 * which the app itself created (googleCalendarService.handleOAuthCallback).
 * Deleting that calendar removes every event staging created in it, and
 * nothing the instructor made themselves - the same thing "Disconnect" in
 * My Profile does. A revoked token, an already-deleted calendar, Google not
 * configured, or any other failure is reported and skipped: the reset goes
 * on regardless.
 */

import type { GoogleCalendarConnectionRow } from '../services/googleCalendarService';

export interface StagingCalendarConnection {
  instructorName: string;
  eventCount: number;
  row: GoogleCalendarConnectionRow;
}

export type CleanupOutcome = 'deleted' | 'revoked' | 'already_gone' | 'not_configured' | 'failed';

export interface CleanupResult {
  instructorName: string;
  eventCount: number;
  outcome: CleanupOutcome;
  detail: string | null;
}

export interface CleanupDeps<Client> {
  /** googleCalendarService.getAuthenticatedClient - throws Error('reconnect_required') on a revoked token. */
  getClient: (row: GoogleCalendarConnectionRow) => Promise<Client>;
  deleteCalendar: (client: Client, calendarId: string) => Promise<void>;
}

const statusOf = (err: unknown): number | undefined => {
  const e = err as { status?: number; statusCode?: number; code?: number } | null;
  return e?.status ?? e?.statusCode ?? (typeof e?.code === 'number' ? e.code : undefined);
};

export async function cleanupStagingGoogleCalendars<Client>(
  connections: StagingCalendarConnection[],
  deps: CleanupDeps<Client>
): Promise<CleanupResult[]> {
  const results: CleanupResult[] = [];
  for (const c of connections) {
    const base = { instructorName: c.instructorName, eventCount: c.eventCount };
    let client: Client;
    try {
      client = await deps.getClient(c.row);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message === 'reconnect_required') results.push({ ...base, outcome: 'revoked', detail: null });
      else if (statusOf(err) === 503) results.push({ ...base, outcome: 'not_configured', detail: message });
      else results.push({ ...base, outcome: 'failed', detail: message });
      continue;
    }
    try {
      await deps.deleteCalendar(client, c.row.googleCalendarId);
      results.push({ ...base, outcome: 'deleted', detail: null });
    } catch (err) {
      const status = statusOf(err);
      if (status === 404 || status === 410) results.push({ ...base, outcome: 'already_gone', detail: null });
      else results.push({ ...base, outcome: 'failed', detail: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

const WORDS: Record<CleanupOutcome, string> = {
  deleted: 'calendar deleted',
  revoked: 'SKIPPED - access was revoked (the instructor can delete the "[TEST] ..." calendar in Google themselves)',
  already_gone: 'calendar was already deleted in Google',
  not_configured: 'SKIPPED - Google Calendar is not configured in this environment',
  failed: 'FAILED',
};

export function formatCleanupReport(results: CleanupResult[]): string {
  if (results.length === 0) return 'Google Calendar: No Google Calendar connections to clean up.';
  return [
    'Google Calendar clean-up:',
    ...results.map(
      (r) => `  ${r.instructorName}: ${WORDS[r.outcome]} (${r.eventCount} events)${r.detail && r.outcome === 'failed' ? ` - ${r.detail}` : ''}`
    ),
  ].join('\n');
}
