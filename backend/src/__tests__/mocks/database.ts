import { vi } from 'vitest';

/**
 * Shared mock for `query()` from `config/database`. Import and register
 * with `vi.mock('../../config/database', () => ({ query: mockQuery }))`
 * at the top of a test file (before any service import), then configure
 * return values per-test with `mockQuery.mockResolvedValueOnce(...)`.
 */
export const mockQuery = vi.fn();

export const resetMockQuery = () => {
  mockQuery.mockReset();
};

export const queryResult = (rows: any[]) => ({
  rows,
  rowCount: rows.length,
});

/**
 * requireRole's fresh membership lookup - the first `query()` a gated route
 * makes, before any validator or handler. Queue it before the handler's own
 * results: `mockRoleLookup('staff')`.
 */
export const mockRoleLookup = (role: string) =>
  mockQuery.mockResolvedValueOnce(queryResult([{ role, status: 'active' }]));

/** Matches the SQL of that lookup, to tell it apart from handler queries. */
export const ROLE_LOOKUP_SQL = /FROM user_tenant_memberships/;

/**
 * Shared mock for `getClient()` from `config/database`, used by services
 * that run a real BEGIN/COMMIT transaction (e.g. studentGuardianService's
 * primary-guardian promotion). Register alongside mockQuery:
 * `vi.mock('../../config/database', () => ({ query: mockQuery, getClient: mockGetClient }))`
 * then configure `mockClientQuery.mockResolvedValueOnce(...)` per-call in
 * BEGIN/UPDATE/UPDATE/COMMIT order.
 */
export const mockClientQuery = vi.fn();
export const mockClientRelease = vi.fn();
export const mockGetClient = vi.fn(async () => ({
  query: mockClientQuery,
  release: mockClientRelease,
}));

export const resetMockClient = () => {
  mockClientQuery.mockReset();
  mockClientRelease.mockReset();
  mockGetClient.mockClear();
};

/**
 * `getClient()` for the booking and marking transactions (services/bookingLocks.ts,
 * lessonService's markLesson), in tests that queue answers on mockQuery in call
 * order: BEGIN, savepoints, the locks and COMMIT/ROLLBACK answer themselves, the locked re-read of the lesson repeats
 * the first read, and every other query takes the next queued answer.
 */
export const mockBookingGetClient = async () => ({
  query: async (sql: string, params?: unknown[]) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$|SAVEPOINT|pg_advisory_xact_lock|FOR KEY SHARE$/.test(sql)) return queryResult([]);
    if (/FOR UPDATE OF l$/.test(sql.trim())) {
      const firstRead = mockQuery.mock.calls.findLastIndex(([text]) => String(text).includes('existing_date_text'));
      return mockQuery.mock.results[firstRead].value;
    }
    return mockQuery(sql, params);
  },
  release: () => undefined,
});
